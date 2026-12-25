import type { Probe } from './collector.js'
import type { InterfaceReading, Reading } from './types.js'

/** Simulated equipment for demos and tests. The database only accepts it into networks created as demo. */
export function mockProbe(): Probe {
  const t0 = Date.now(), wave = (p: number, o = 0) => (Math.sin((Date.now() / 1000 + o) / p) + 1) / 2
  const counters = new Map<string, { rx: number; tx: number; at: number }>()
  const count = (k: string, rx: number, tx: number) => {
    const n = Date.now(), c = counters.get(k) ?? { rx: 1e12, tx: 2e11, at: n - 1000 }, s = (n - c.at) / 1000
    c.rx += Math.round((rx * s) / 8); c.tx += Math.round((tx * s) / 8); c.at = n; counters.set(k, c)
    return { rx_bytes: String(c.rx), tx_bytes: String(c.tx) }
  }
  return {
    mode: 'mock', hasLan: () => true,
    ping: async (ip) => (ip.endsWith('.17') ? { alive: false, latency_ms: null, loss_pct: 100 } : { alive: true, latency_ms: Math.round((1 + wave(40, ip.length) * (ip.startsWith('1.') || ip.startsWith('8.') ? 20 : 2)) * 10) / 10, loss_pct: 0 }),
    discover: async () => [{ ip: '192.168.88.20', mac: '3c:22:fb:00:00:20', hostname: 'demo-laptop', vendor: 'Demo vendor', category: 'laptop' }, { ip: '192.168.88.21', mac: '02:00:5e:00:00:21', hostname: 'demo-phone', category: 'smartphone', randomized: true }],
    async read(d): Promise<Reading | undefined> {
      if (d.driver === 'ping' || d.driver === 'none') return undefined
      if (d.driver === 'hikvision') {
        const live = { state: 'live' as const, source: 'simulated' }
        return { source: 'simulated', interfaces: [], facts: { uptime_s: 86400 * 9 + Math.floor((Date.now() - t0) / 1000), mem_total_bytes: 1e9, mem_used_bytes: 5e8, firmware: 'Simulated' }, metric_status: { uptime: live, memory: live, disks: live, recording: live },
          details: { simulated: true, disks: [{ name: 'hdd1', status: 'ok', ok: true, capacity_mb: 11444224, free_mb: 0 }],
            channels: ['17', '11', '12', '13', '14', '15', '16'].map((h, i) => ({ no: i + 1, name: `Demo camera ${i + 1}`, ip: `192.168.88.${h}`, online: i > 0, recording: i > 0 })) } }
      }
      if (d.driver === 'pihole') {
        const live = { state: 'live' as const, source: 'simulated' }, queries = 80000 + Math.round((Date.now() - t0) / 1000)
        return { source: 'simulated', interfaces: [], facts: { uptime_s: 86400 * 9 + Math.floor((Date.now() - t0) / 1000), mem_total_bytes: 4e9, mem_used_bytes: 5e8, cpu_pct: 3, temperature_c: 47.2 }, metric_status: { uptime: live, memory: live, cpu: live, temperature: live, pihole: live, dns: live },
          details: { simulated: true, dns_ok: true, pihole: { queries, blocked: Math.round(queries * 0.124), percent: 12.4, clients: 14, domains: 900000, lists_updated: Math.floor(t0 / 1000) - 7200, blocking: 'enabled', messages: 0 } } }
      }
      const ros = d.driver === 'routeros', gw = d.ip.endsWith('.1'), src = 'simulated', live = { state: 'live' as const, source: src }
      const ports = Array.from({ length: ros ? 12 : 24 }, (_, i): InterfaceReading => {
        const name = ros ? `ether${i + 1}` : `Gi${i + 1}`, up = i < 8
        return { name, if_type: 'ether', running: up, disabled: false, speed_bps: up ? 1e9 : undefined, full_duplex: up || undefined, rx_errors: 0, tx_errors: 0, is_wan: gw && i === 0,
          ...count(d.id + name, up ? (i === 0 ? 2e7 + wave(300) * 8e7 : wave(90, i * 50) * 1e7) : 0, up ? (i === 0 ? 5e6 + wave(200) * 2e7 : wave(70, i * 30) * 4e6) : 0),
          ...(ros ? {} : { poe_enabled: true, poe_status: up ? 'delivering' : 'searching' }) }
      })
      return {
        source: src, interfaces: ports, details: { simulated: true, ...(d.category === 'access_point' && { radios: [{ band: '2.4 GHz', channel: d.ip.endsWith('5') ? 6 : 11, width_mhz: 20, freq_mhz: 0 }, { band: '5 GHz', channel: 108, width_mhz: 80, freq_mhz: 5540 }] }) },
        facts: { cpu_pct: Math.round(5 + wave(120, d.ip.length) * 30), mem_total_bytes: 16e9, mem_used_bytes: Math.round(4e9 + wave(500) * 1e9), uptime_s: 86400 * 9 + Math.floor((Date.now() - t0) / 1000), firmware: 'Simulated', temperature_c: ros ? 41 : undefined, active_connections: gw ? Math.round(300 + wave(60) * 200) : undefined, ...(ros ? {} : { poe_budget_w: 370, poe_used_w: Math.round(45 + wave(100) * 10) }) },
        metric_status: { cpu: live, memory: live, uptime: live, interfaces: live, traffic: live, ...(ros ? { temperature: live } : { poe: live }), ...(d.category === 'access_point' && { radio: live }) },
        ...(gw ? { leases: [{ ip: '192.168.88.20', mac: '3c:22:fb:00:00:20', hostname: 'demo-laptop', status: 'bound', is_dynamic: true, expires_at: new Date(Date.now() + 6e5).toISOString() }],
          firewall: [{ table_name: 'filter' as const, position: 0, chain: 'input', action: 'drop', comment: 'Simulated rule', bytes: '1200', packets: '20' }] } : {}),
      }
    },
  }
}
