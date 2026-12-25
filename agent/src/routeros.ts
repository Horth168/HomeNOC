import http from 'node:http'
import https from 'node:https'
import type { RouterOsCreds } from './env.js'
import type { AgentEvent, FirewallRule, InterfaceReading, Lease, MetricState, Neighbor, Reading } from './types.js'
import { normalizeMac } from './net.js'
import { createHash } from 'node:crypto'

type Row = Record<string, string>
/** The complete set of calls this client can make. All of them only read. */
const READS = {
  'system/resource': 'GET', 'system/identity': 'GET', 'system/health': 'GET', 'system/routerboard': 'GET',
  interface: 'GET', 'interface/ethernet': 'GET', 'interface/ethernet/poe': 'GET', 'interface/ethernet/poe/monitor': 'POST', 'interface/ethernet/monitor': 'POST',
  'ip/dhcp-server/lease': 'GET', 'ip/dhcp-client': 'GET', 'ip/route': 'GET', 'ip/arp': 'GET', 'ip/neighbor': 'GET',
  'ip/firewall/filter': 'GET', 'ip/firewall/nat': 'GET', 'ip/firewall/connection/tracking': 'GET', log: 'GET',
} as const
export type ReadPath = keyof typeof READS

export class RouterOsError extends Error { constructor(message: string, readonly kind: 'auth' | 'unreachable' | 'unsupported' | 'forbidden' | 'other') { super(message) } }

export class RouterOs {
  constructor(private host: string, private c: RouterOsCreds, private timeoutMs = 8000) {}
  read(path: ReadPath, body?: object): Promise<unknown> {
    const method = READS[path]
    if (!method) return Promise.reject(new RouterOsError(`${path} is not on the read-only list`, 'forbidden'))
    const tls = this.c.scheme === 'https'
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : undefined
      const req = (tls ? https : http).request({
        host: this.host, port: this.c.port, path: `/rest/${path}`, method, timeout: this.timeoutMs, auth: `${this.c.user}:${this.c.password}`,
        headers: { accept: 'application/json', ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) },
        ...(tls && this.c.ca ? { ca: this.c.ca } : {}),
      }, (res) => {
        const chunks: Buffer[] = []; let size = 0
        // A router rebooting mid-reply must fail this read, not leave the agent waiting for ever.
        const cut = () => { if (!res.complete) reject(new RouterOsError('The router closed the connection before finishing its reply', 'unreachable')) }
        res.on('error', cut); res.on('close', cut)
        res.on('data', (d: Buffer) => { size += d.length; if (size > 20e6) req.destroy(new Error('response too large')); else chunks.push(d) })
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8'), s = res.statusCode ?? 0
          if (s === 401) return reject(new RouterOsError('RouterOS rejected the username or password', 'auth'))
          if (s === 403) return reject(new RouterOsError('The RouterOS user lacks permission', 'forbidden'))
          let j: any
          try { j = JSON.parse(text) } catch { return reject(new RouterOsError(`Unexpected reply (HTTP ${s}); is the REST service enabled?`, 'other')) }
          if (s === 400 || s === 404) return reject(new RouterOsError(j.detail || j.message || 'Not supported', /no such command|unknown/i.test(text) || s === 404 ? 'unsupported' : 'other'))
          if (s >= 300) return reject(new RouterOsError(`HTTP ${s} ${j.detail ?? j.message ?? ''}`, 'other'))
          resolve(j)
        })
      })
      req.on('timeout', () => req.destroy(new Error('timed out')))
      req.on('error', (e: NodeJS.ErrnoException) => reject(new RouterOsError(
        /CERT|SELF_SIGNED|UNABLE_TO/.test(e.code ?? '') ? `TLS certificate is not trusted (${e.code}); set ROUTEROS_CA_FILE` : `Cannot connect: ${e.code ?? e.message}`, 'unreachable')))
      req.end(payload)
    })
  }
}

const UNITS: Record<string, number> = { w: 604800, d: 86400, h: 3600, m: 60, s: 1 }
/** "9d1h1m42s", "1w2d03:04:05" -> seconds */
export function parseDuration(s?: string): number | undefined {
  if (!s || s === 'never') return undefined
  let t = 0, hit = false
  for (const m of s.matchAll(/(\d+)(w|d|h|ms|m|s)/g)) { hit = true; if (m[2] !== 'ms') t += Number(m[1]) * UNITS[m[2]!]! }
  const c = /(\d+):(\d+):(\d+)/.exec(s)
  if (c) { hit = true; t += +c[1]! * 3600 + +c[2]! * 60 + +c[3]! }
  return hit ? t : undefined
}
/** "1Gbps", "2.5Gbps", "10M-full" -> bit/s */
export function parseRate(s?: string): number | undefined {
  const m = /^([\d.]+)\s*([GMk])/.exec(s ?? '')
  return m ? Number(m[1]) * { G: 1e9, M: 1e6, k: 1e3 }[m[2] as 'G' | 'M' | 'k'] : undefined
}
const num = (v?: string) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v))
const bool = (v?: string) => (v === undefined ? undefined : v === 'true' || v === 'yes')
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []) as Row[]

function ruleSummary(r: Row): string {
  const keys = ['protocol', 'src-address', 'dst-address', 'src-address-list', 'dst-address-list', 'src-port', 'dst-port', 'in-interface', 'out-interface', 'in-interface-list', 'out-interface-list', 'connection-state', 'connection-nat-state', 'to-addresses', 'to-ports']
  return keys.filter((k) => r[k]).map((k) => `${k}=${r[k]}`).join(' ')
}

export async function readRouterOs(host: string, creds: RouterOsCreds, now = Date.now()): Promise<Reading> {
  const ros = new RouterOs(host, creds), src = 'routeros-rest'
  const status: Record<string, MetricState> = {}
  const live = (k: string) => { status[k] = { state: 'live', source: src } }
  const none = (k: string, reason: string) => { status[k] = { state: 'unavailable', source: src, reason } }
  // First call decides reachability and credentials; its failure is the caller's to report.
  const res = rows(await ros.read('system/resource'))[0] ?? {}
  const opt = async (path: ReadPath, metric: string, body?: object): Promise<Row[] | undefined> => {
    try { const r = rows(await ros.read(path, body)); live(metric); return r } catch (e) { none(metric, (e as Error).message); return undefined }
  }
  const [ident, health, ifs, eth, poe, leases, dhcpc, routes, arp, neigh, filter, nat, track, logs] = await Promise.all([
    opt('system/identity', 'identity'), opt('system/health', 'health'), opt('interface', 'interfaces'), opt('interface/ethernet', 'ethernet'),
    opt('interface/ethernet/poe', 'poe'), opt('ip/dhcp-server/lease', 'dhcp'), opt('ip/dhcp-client', 'dhcp_client'), opt('ip/route', 'routes'),
    opt('ip/arp', 'arp'), opt('ip/neighbor', 'neighbors'), opt('ip/firewall/filter', 'firewall'), opt('ip/firewall/nat', 'nat'),
    opt('ip/firewall/connection/tracking', 'connections'), opt('log', 'log'),
  ])

  const total = num(res['total-memory']), free = num(res['free-memory'])
  // RouterOS 7 returns [{name,value}], older builds one object.
  const h = new Map<string, number>()
  for (const r of health ?? []) if (r.name) { const v = num(r.value); if (v !== undefined) h.set(r.name, v) } else for (const [k, v] of Object.entries(r)) { const x = num(v); if (x !== undefined) h.set(k, x) }
  const pick = (...k: string[]) => k.map((x) => h.get(x)).find((x) => x !== undefined)
  const temperature = pick('temperature', 'cpu-temperature', 'board-temperature1', 'board-temperature'), voltage = pick('voltage', 'psu1-voltage')
  const conns = num(track?.[0]?.['total-entries'])
  const facts = {
    cpu_pct: num(res['cpu-load']), mem_total_bytes: total, mem_used_bytes: total !== undefined && free !== undefined ? total - free : undefined,
    uptime_s: parseDuration(res.uptime), firmware: res.version ? `RouterOS ${res.version}` : undefined, model: res['board-name'],
    identity: ident?.[0]?.name, temperature_c: temperature, voltage_v: voltage, active_connections: conns,
  }
  for (const [k, v] of [['cpu', facts.cpu_pct], ['memory', facts.mem_used_bytes], ['uptime', facts.uptime_s]] as const) if (v !== undefined) live(k); else none(k, 'Not reported by this device')
  for (const [k, v] of [['temperature', temperature], ['voltage', voltage]] as const) if (v !== undefined) live(k); else none(k, status.health?.state === 'live' ? 'This board has no such sensor' : status.health?.reason ?? 'Not reported')
  if (conns === undefined && status.connections?.state === 'live') none('connections', 'Connection tracking reports no total')

  // WAN: the port the active default route leaves through, else a bound DHCP client.
  const wan = new Set<string>()
  for (const r of routes ?? []) if (r['dst-address'] === '0.0.0.0/0' && bool(r.active)) { const via = (r['immediate-gw'] ?? r.gateway ?? '').split('%')[1] ?? (/^[a-z]/i.test(r.gateway ?? '') ? r.gateway : undefined); if (via) wan.add(via) }
  if (!wan.size) for (const c of dhcpc ?? []) if (c.status === 'bound' && c.interface && c['add-default-route'] !== 'no') wan.add(c.interface)

  const monitor = new Map<string, Row>()
  const ports = (eth ?? []).map((e) => e.name).filter((n): n is string => !!n)
  if (ports.length) for (const m of await opt('interface/ethernet/monitor', 'link_speed', { numbers: ports.join(','), once: '' }) ?? []) if (m.name) monitor.set(m.name, m)
  const powered = (poe ?? []).filter((p) => p.name && p['poe-out'] && p['poe-out'] !== 'off').map((p) => p.name!)
  const poeNow = new Map((powered.length ? await opt('interface/ethernet/poe/monitor', 'poe_power', { numbers: powered.join(','), once: '' }) ?? [] : []).map((p) => [p.name, p]))
  const ethBy = new Map((eth ?? []).map((e) => [e.name, e])), poeBy = new Map((poe ?? []).map((p) => [p.name, p]))
  const seenOn = new Map<string, string[]>()
  const neighbors: Neighbor[] = (neigh ?? []).map((n) => ({ interface: (n.interface ?? '').split(',')[0]!, mac: normalizeMac(n['mac-address']), ip: n.address4 || (n.address?.includes('.') ? n.address : undefined), identity: n.identity }))
  for (const n of neighbors) seenOn.set(n.interface, [...(seenOn.get(n.interface) ?? []), n.identity || n.ip || n.mac || '?'])
  const interfaces: InterfaceReading[] = (ifs ?? []).filter((i) => i.name && i.type !== 'loopback').map((i) => {
    const m = monitor.get(i.name!), e = ethBy.get(i.name), p = poeBy.get(i.name), pw = { ...p, ...poeNow.get(i.name) }, up = bool(i.running)
    return {
      name: i.name!, if_type: i.type, comment: i.comment, mac: normalizeMac(i['mac-address']), running: up, disabled: bool(i.disabled),
      speed_bps: up ? parseRate(m?.rate ?? e?.speed) : undefined, full_duplex: up ? bool(m?.['full-duplex']) : undefined,
      rx_bytes: i['rx-byte'], tx_bytes: i['tx-byte'], rx_errors: num(i['rx-error']), tx_errors: num(i['tx-error']),
      poe_enabled: p?.['poe-out'] ? p['poe-out'] !== 'off' : undefined, poe_status: pw['poe-out-status'], poe_power_w: num(pw['poe-out-power']?.replace(/\s*W$/i, '')),
      neighbor: seenOn.get(i.name!)?.slice(0, 3).join(', '), is_wan: wan.has(i.name!),
    }
  })
  if (ifs && !ifs.some((i) => i['rx-byte'] !== undefined)) none('traffic', 'Interface byte counters are not exposed'); else if (ifs) live('traffic')

  const iso = (ms: number) => new Date(ms).toISOString()
  const mapLease = (l: Row): Lease => {
    const exp = parseDuration(l['expires-after']), seen = parseDuration(l['last-seen'])
    return {
      ip: l['active-address'] || l.address!, mac: normalizeMac(l['active-mac-address'] || l['mac-address']), hostname: l['host-name'], comment: l.comment, server: l.server, status: l.status,
      is_dynamic: bool(l.dynamic), expires_at: exp === undefined ? undefined : iso(now + exp * 1000), last_seen_at: seen === undefined ? undefined : iso(now - seen * 1000),
    }
  }
  const mapRules = (list: Row[] | undefined, table: 'filter' | 'nat'): FirewallRule[] => (list ?? []).map((r, position) => ({
    table_name: table, position, chain: r.chain, action: r.action, comment: r.comment, summary: ruleSummary(r), disabled: bool(r.disabled), is_dynamic: bool(r.dynamic), bytes: r.bytes, packets: r.packets,
  }))
  // Only messages the router itself classed as account/critical are forwarded; no interpretation is added.
  // This agent's own sign-ins would flood the list. Failed sign-ins, and anyone else's, are kept.
  const own = (m: string) => m.startsWith(`user ${creds.user} logged `) && /via (api|rest-api)/i.test(m)
  const events: AgentEvent[] = (logs ?? []).filter((l) => /critical|account/.test(l.topics ?? '') && !own(l.message ?? '')).slice(-50).map((l) => ({
    kind: 'router_log', severity: /critical/.test(l.topics!) ? 'warning' : 'info', source: src, message: `${facts.identity ?? host} (router time ${l.time ?? '?'}): ${l.message}`,
    dedupe_key: `log:${host}:${createHash('sha1').update(`${l['.id']}|${l.message}`).digest('hex')}`,
  }))
  return {
    source: src, facts, metric_status: status, interfaces, neighbors, events,
    leases: leases?.filter((l) => l.address || l['active-address']).map(mapLease),
    // A delivered list replaces the stored one, so half a list would delete the other half.
    firewall: filter && nat ? [...mapRules(filter, 'filter'), ...mapRules(nat, 'nat')] : undefined,
    arp: (arp ?? []).filter((a) => bool(a.complete) !== false && normalizeMac(a['mac-address']) && a.address).map((a) => ({ ip: a.address!, mac: normalizeMac(a['mac-address'])! })),
    details: { architecture: res['architecture-name'], cpu: res.cpu, cpu_count: num(res['cpu-count']), sensors: Object.fromEntries(h) , connection_limit: num(track?.[0]?.['max-entries']) },
  }
}
