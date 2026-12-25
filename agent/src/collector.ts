import { randomUUID } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import type { AgentConfig, AgentEvent, Batch, DeviceTarget, Discovered, Lease, MetricState, PingResult, Reading, Status } from './types.js'
import { VERSION, type Env } from './env.js'
import { ping } from './ping.js'
import { pool } from './net.js'
import { RateTracker } from './rates.js'
import { readRouterOs, RouterOsError } from './routeros.js'
import { openSnmp, readSnmp, type SlowTables } from './snmp.js'
import { HikvisionError, readHikvision } from './hikvision.js'
import { readPihole } from './pihole.js'
import { discover, type Hints } from './discovery.js'
import { errText, log } from './log.js'

/** Everything that touches the network, so mock mode can replace it as a whole. */
export interface Probe {
  mode: 'real' | 'mock'
  ping(ip: string): Promise<PingResult>
  read(d: DeviceTarget): Promise<Reading | undefined>
  discover(cidrs: string[], hints: Hints): Promise<Discovered[]>
  hasLan(): boolean
}
export class NotConfigured extends Error {}

const slowSnmp = new Map<string, SlowTables>()
const slowTables = (ip: string) => { const s: SlowTables = slowSnmp.get(ip) ?? new Map(); slowSnmp.set(ip, s); return s }

export const realProbe = (env: Env): Probe => ({
  mode: 'real', ping: (ip) => ping(ip), discover,
  hasLan: () => Object.values(networkInterfaces()).flat().some((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')),
  async read(d) {
    if (d.driver === 'routeros') {
      const c = env.routeros(d.ip)
      if (!c) throw new NotConfigured(`Add ${d.ip} to ROUTEROS_HOSTS and set ROUTEROS_USERNAME / ROUTEROS_PASSWORD in the agent's .env`)
      return readRouterOs(d.ip, c)
    }
    if (d.driver === 'snmp') {
      const c = env.snmp(d.ip)
      if (!c) throw new NotConfigured(`Enable SNMP on the device, then add ${d.ip} to SNMP_HOSTS in the agent's .env`)
      return readSnmp(openSnmp(d.ip, c), Date.now(), slowTables(d.ip))
    }
    if (d.driver === 'hikvision') {
      const c = env.hikvision(d.ip)
      if (!c) throw new NotConfigured(`Add ${d.ip} as NVR_HOST and set NVR_USERNAME / NVR_PASSWORD in the agent's .env`)
      return readHikvision(d.ip, c)
    }
    if (d.driver === 'pihole') {
      const c = env.pihole(d.ip)
      if (!c) throw new NotConfigured(`Add ${d.ip} as PIHOLE_HOST and set PIHOLE_PASSWORD in the agent's .env`)
      return readPihole(d.ip, c)
    }
    return undefined
  },
})

export class Collector {
  private rates = new RateTracker(); private misses = new Map<string, number>(); private said = new Map<string, string>()
  readonly hints: Hints = { leases: [], arp: [] }
  capabilities: Record<string, unknown> = {}
  constructor(private probe: Probe) {}

  async collect(cfg: AgentConfig, extra: { queue_depth: number; last_error?: string }): Promise<Batch> {
    const collected_at = new Date().toISOString(), lan = this.probe.hasLan()
    const out = { devices: [] as object[], interfaces: [] as object[], leases: [] as object[], lease_devices: [] as string[], firewall: [] as object[], firewall_devices: [] as string[], neighbors: [] as object[], events: [] as object[] }
    const arp: Hints['arp'] = [], leases: Lease[] = []
    const [internet] = await Promise.all([this.internet(cfg.internet_targets, lan), pool(cfg.devices, 12, async (d) => {
      const p = await this.probe.ping(d.ip).catch((e): PingResult => { log.error(`Ping ${d.ip}: ${errText(e)}`); return { alive: false, latency_ms: null, loss_pct: 100 } })
      let r: Reading | undefined, problem: { reason: string; state: string } | undefined
      if (d.driver !== 'ping' && d.driver !== 'none') {
        try { r = await this.probe.read(d) } catch (e) {
          const state = e instanceof NotConfigured ? 'not_configured' : e instanceof RouterOsError || e instanceof HikvisionError ? e.kind : 'unreachable'
          problem = { state, reason: errText(e) }
        }
        // This reader never throws: its DNS check still counts when the totals cannot be read.
        const totals = d.driver === 'pihole' ? r?.metric_status.pihole : undefined
        if (totals?.state === 'unavailable') problem = { state: 'unreachable', reason: totals.reason ?? 'The totals could not be read' }
        this.note(d, problem?.reason)
        this.capabilities[d.ip] = problem ? problem.state : 'ok'
      }
      const at = performance.now()
      const { status, reason } = this.judge(d.id, p, !!r && !r.silent, lan, problem)
      const failed: Record<string, MetricState> = {}
      if (problem) for (const k of ['cpu', 'memory', 'uptime', 'temperature', ...(d.driver === 'hikvision' ? ['disks', 'recording'] : d.driver === 'pihole' ? ['pihole', 'dns'] : ['voltage', 'interfaces', 'traffic', ...(d.driver === 'routeros' ? ['dhcp', 'firewall', 'connections'] : ['poe'])])]) failed[k] = { state: 'unavailable', source: d.driver, reason: problem.reason }
      if (d.driver === 'ping') failed.cpu = failed.memory = failed.uptime = failed.interfaces = { state: 'unavailable', source: 'icmp', reason: 'Only availability is monitored for this device' }
      out.devices.push({ device_id: d.id, status, status_reason: reason, source: r?.source ?? 'icmp', latency_ms: p.latency_ms, loss_pct: lan ? p.loss_pct : null, ...r?.facts,
        metric_status: { latency: lan ? { state: 'live', source: 'icmp' } : { state: 'unavailable', source: 'icmp', reason: 'The monitoring PC has no network' }, ...(r?.metric_status ?? failed) }, details: r?.details ?? {} })
      if (!r) return
      for (const i of r.interfaces) out.interfaces.push({ device_id: d.id, source: r.source, ...i, ...this.rates.update(d.id, i, at, cfg.poll_interval_s * 5) })
      if (r.leases) { out.lease_devices.push(d.id); for (const l of r.leases) { out.leases.push({ device_id: d.id, ...l }); leases.push(l) } }
      if (r.firewall) { out.firewall_devices.push(d.id); for (const f of r.firewall) out.firewall.push({ device_id: d.id, ...f }) }
      for (const n of r.neighbors ?? []) out.neighbors.push({ device_id: d.id, ...n })
      for (const e of r.events ?? [] as AgentEvent[]) out.events.push({ device_id: d.id, ...e })
      arp.push(...(r.arp ?? []))
    })])
    this.hints.arp = arp; this.hints.leases = leases
    return { batch_id: randomUUID(), collected_at, mode: this.probe.mode, version: VERSION, ...extra, capabilities: this.capabilities, internet, ...out }
  }

  /** One missed check is "warning"; two in a row is "offline". A PC without a network proves nothing. */
  judge(id: string, p: PingResult, answered: boolean, lan: boolean, problem?: { reason: string; state: string }): { status: Status; reason?: string } {
    if (!lan) return { status: 'unavailable', reason: 'The monitoring PC has no network connection' }
    if (!p.alive && !answered) {
      const n = (this.misses.get(id) ?? 0) + 1; this.misses.set(id, n)
      return n < 2 ? { status: 'warning', reason: 'No reply to the last check; confirming' } : { status: 'offline', reason: `No reply to ${n} checks in a row` }
    }
    this.misses.delete(id)
    if (!p.alive) return { status: 'online', reason: 'Answers management requests but not ping' }
    if (p.loss_pct > 0) return { status: 'warning', reason: `${p.loss_pct}% packet loss` }
    if (problem?.state === 'not_configured') return { status: 'online', reason: `Ping only. ${problem.reason}` }
    if (problem) return { status: 'warning', reason: `Answers ping, but details are unavailable: ${problem.reason}` }
    return { status: 'online' }
  }
  private async internet(targets: string[], lan: boolean) {
    if (!lan) return { status: 'unknown', latency_ms: null, loss_pct: null }
    const r = await Promise.all(targets.map((t) => this.probe.ping(t).catch((): PingResult => ({ alive: false, latency_ms: null, loss_pct: 100 }))))
    const ok = r.filter((x) => x.alive)
    if (!ok.length) return { status: 'offline', latency_ms: null, loss_pct: 100 }
    const avg = (a: number[]) => Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10
    // One dead test server is that server's problem, so loss is averaged over the ones that answered.
    return { status: ok.some((x) => x.loss_pct === 0) ? 'online' : 'warning', latency_ms: avg(ok.map((x) => x.latency_ms ?? 0)), loss_pct: avg(ok.map((x) => x.loss_pct)) }
  }
  async scan(cfg: AgentConfig): Promise<Batch> {
    const discovered = await this.probe.discover(cfg.scan_cidrs, this.hints)
    return { batch_id: randomUUID(), collected_at: new Date().toISOString(), mode: this.probe.mode, version: VERSION, discovered, scan_complete: true }
  }
  /** Log a device problem when it changes, not on every cycle. */
  private note(d: DeviceTarget, reason?: string) {
    if (this.said.get(d.id) === (reason ?? '')) return
    if (reason) log.warn(`${d.name} (${d.ip}): ${reason}`); else if (this.said.has(d.id)) log.info(`${d.name} (${d.ip}): details available again`)
    this.said.set(d.id, reason ?? '')
  }
}
