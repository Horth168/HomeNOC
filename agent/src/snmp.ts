import snmp from 'net-snmp'
import type { SnmpCreds } from './env.js'
import type { InterfaceReading, MetricState, Reading } from './types.js'
import { normalizeMac } from './net.js'

type Val = number | bigint | Buffer | string
type Table = Map<string, Val>
/** Standard MIB objects only (RFC 1213, 2863, 2790, 3621, IEEE 802.1AB). Nothing vendor-specific is assumed. */
export const OID = {
  sysDescr: '1.3.6.1.2.1.1.1.0', sysUpTime: '1.3.6.1.2.1.1.3.0', sysName: '1.3.6.1.2.1.1.5.0',
  ifDescr: '1.3.6.1.2.1.2.2.1.2', ifType: '1.3.6.1.2.1.2.2.1.3', ifSpeed: '1.3.6.1.2.1.2.2.1.5', ifPhys: '1.3.6.1.2.1.2.2.1.6', ifAdmin: '1.3.6.1.2.1.2.2.1.7', ifOper: '1.3.6.1.2.1.2.2.1.8',
  ifLast: '1.3.6.1.2.1.2.2.1.9', ifIn: '1.3.6.1.2.1.2.2.1.10', ifInErr: '1.3.6.1.2.1.2.2.1.14', ifOut: '1.3.6.1.2.1.2.2.1.16', ifOutErr: '1.3.6.1.2.1.2.2.1.20',
  ifName: '1.3.6.1.2.1.31.1.1.1.1', ifHCIn: '1.3.6.1.2.1.31.1.1.1.6', ifHCOut: '1.3.6.1.2.1.31.1.1.1.10', ifHigh: '1.3.6.1.2.1.31.1.1.1.15',
  duplex: '1.3.6.1.2.1.10.7.2.1.19', cpu: '1.3.6.1.2.1.25.3.3.1.2', stType: '1.3.6.1.2.1.25.2.3.1.2', stUnit: '1.3.6.1.2.1.25.2.3.1.4', stSize: '1.3.6.1.2.1.25.2.3.1.5', stUsed: '1.3.6.1.2.1.25.2.3.1.6',
  poeAdmin: '1.3.6.1.2.1.105.1.1.1.3', poeDetect: '1.3.6.1.2.1.105.1.1.1.6', poeBudget: '1.3.6.1.2.1.105.1.3.1.1.2', poeUsed: '1.3.6.1.2.1.105.1.3.1.1.4',
  lldpName: '1.0.8802.1.1.2.1.4.1.1.9',
  // Last on purpose: port descriptions are optional, and a Ruijie PoE switch can need about 18 seconds for them.
  ifAlias: '1.3.6.1.2.1.31.1.1.1.18',
} as const
/** Ruijie RAP access points only. Each channel matches the frequency next to it, which is also checked on every reading. */
const RAP = '1.3.6.1.4.1.4881.1.1.10.2.196.1.'
export interface Radio { band: string; channel: number; width_mhz?: number; freq_mhz: number }
async function readRadios(w: Walker): Promise<Radio[]> {
  const bands = [{ band: '2.4 GHz', ch: 1, width: 9, freq: 13 }, { band: '5 GHz', ch: 2, width: 10, freq: 14 }], t = await w.get(bands.flatMap((b) => [b.ch, b.width, b.freq].map((n) => `${RAP}${n}.0`)))
  return bands.flatMap((b) => {
    const [channel, width, freq_mhz] = [b.ch, b.width, b.freq].map((n) => N(t.get(`${RAP}${n}.0`)))
    if (!channel || !freq_mhz || freq_mhz !== (b.ch === 1 ? (channel === 14 ? 2484 : 2407 + 5 * channel) : 5000 + 5 * channel)) return []
    return [{ band: b.band, channel, ...(width && [20, 40, 80, 160].includes(width) && { width_mhz: width }), freq_mhz }]
  })
}
const RAM = '1.3.6.1.2.1.25.2.1.2'
const POE_STATE = ['', 'disabled', 'searching', 'delivering', 'fault', 'test', 'other fault']
export interface Walker { get(oids: string[]): Promise<Table>; walk(base: string): Promise<Table>; close(): void }

export function openSnmp(host: string, c: SnmpCreds): Walker {
  const o = { port: c.port ?? 161, timeout: 2000, retries: 1, version: c.version === '1' ? snmp.Version1 : snmp.Version2c }
  const s: any = c.version === '3'
    ? (snmp as any).createV3Session(host, { name: c.user, level: c.privKey ? snmp.SecurityLevel.authPriv : c.authKey ? snmp.SecurityLevel.authNoPriv : snmp.SecurityLevel.noAuthNoPriv,
        authProtocol: (snmp as any).AuthProtocols.sha, authKey: c.authKey, privProtocol: (snmp as any).PrivProtocols.aes, privKey: c.privKey }, { port: c.port ?? 161, timeout: 2000, retries: 1 })
    : snmp.createSession(host, c.community!, o)
  s.on('error', () => { /* reported through each request's callback */ })
  const conv = (v: any): Val => (v.type === snmp.ObjectType.Counter64 && Buffer.isBuffer(v.value) ? BigInt('0x' + (v.value.toString('hex') || '0')) : v.type === snmp.ObjectType.OID ? String(v.value) : v.value)
  return {
    get: (oids) => new Promise((ok, no) => s.get(oids, (e: Error | null, vs: any[]) => (e ? no(e) : ok(new Map(vs.filter((v) => !snmp.isVarbindError(v)).map((v) => [v.oid, conv(v)])))))),
    walk: (base) => new Promise((ok, no) => {
      const t: Table = new Map()
      s.subtree(base, 20, (vs: any[]) => {
        const before = t.size
        for (const v of vs) if (!snmp.isVarbindError(v)) t.set(v.oid.slice(base.length + 1), conv(v))
        // Some firmware repeats itself instead of signalling the end; returning true stops the walk.
        return t.size === before || t.size > 5000
      }, (e?: Error) => (e ? no(e) : ok(t)))
    }),
    close: () => s.close(),
  }
}
const N = (v?: Val) => (v === undefined || Buffer.isBuffer(v) ? undefined : Number(v))
const S = (v?: Val) => (v === undefined ? undefined : Buffer.isBuffer(v) ? v.toString('utf8').replace(/\0/g, '').trim() || undefined : String(v))

/** Optional tables that stalled one device, kept between readings: two misses in a row pause a table for a day. */
export type SlowTables = Map<string, { misses: number; until: number }>
const PAUSE_MS = 24 * 3600e3
export async function readSnmp(w: Walker, now = Date.now(), slow: SlowTables = new Map()): Promise<Reading> {
  const st: Record<string, MetricState> = {}, src = 'snmp'
  const mark = (k: string, ok: boolean, reason = 'This device does not expose it over SNMP') => { st[k] = ok ? { state: 'live', source: src } : { state: 'unavailable', source: src, reason } }
  try {
    const sys = await w.get([OID.sysDescr, OID.sysUpTime, OID.sysName])
    const missed = new Set<keyof typeof OID>()
    // An absent table is normal. Repeated timeouts mean the device is struggling, so stop asking.
    const walk = async (k: keyof typeof OID): Promise<Table> => {
      const past = slow.get(k)
      if (past && past.until > now) return new Map()
      if (missed.size >= 2) { missed.add(k); return new Map() }
      try { const rows = await w.walk(OID[k]); slow.delete(k); return rows } catch (e) {
        if (/timed out/i.test(String(e))) {
          if (k !== 'ifAlias') missed.add(k)
          else { const misses = past?.until ? 1 : (past?.misses ?? 0) + 1; slow.set(k, { misses, until: misses >= 2 ? now + PAUSE_MS : 0 }) }
        }
        return new Map()
      }
    }
    const t = {} as Record<keyof typeof OID, Table>
    // Sequential on purpose: small devices drop parallel SNMP requests.
    for (const k of Object.keys(OID).slice(3) as (keyof typeof OID)[]) {
      // Without PoE these follow-up tables are empty, and some access points take seconds to say so.
      const pointless = (k === 'poeDetect' && !t.poeAdmin.size) || (k === 'poeUsed' && !t.poeBudget.size)
      t[k] = pointless ? new Map() : await walk(k)
    }
    const up = N(sys.get(OID.sysUpTime)), uptime_s = up === undefined ? undefined : Math.floor(up / 100)
    const cpus = [...t.cpu.values()].map(N).filter((v): v is number => v !== undefined), cpu_pct = cpus.length ? Math.round(cpus.reduce((a, b) => a + b, 0) / cpus.length) : undefined
    const ram = [...t.stType].find(([, v]) => String(v) === RAM)?.[0]
    const [unit, size, used] = ram === undefined ? [] : [t.stUnit, t.stSize, t.stUsed].map((x) => N(x.get(ram)))
    const mem_total_bytes = unit && size ? unit * size : undefined, mem_used_bytes = unit && used !== undefined ? unit * used : undefined
    // PoE rows are "group.port"; they are matched to interfaces only when the port number is also an ifIndex.
    const poe = new Map([...t.poeAdmin.keys()].map((k) => [k.split('.')[1]!, k]))
    const lldp = new Map<string, string>()
    for (const [k, v] of t.lldpName) { const port = k.split('.')[1], name = S(v); if (port && name) lldp.set(port, name) }
    const interfaces: InterfaceReading[] = [...t.ifDescr.keys()].filter((i) => N(t.ifType.get(i)) !== 24).map((i) => {
      const up2 = N(t.ifOper.get(i)) === 1, high = N(t.ifHigh.get(i)), last = N(t.ifLast.get(i)), pk = poe.get(i), dup = N(t.duplex.get(i))
      const changed = last !== undefined && up !== undefined && last > 0 && last <= up ? new Date(now - (up - last) * 10).toISOString() : undefined
      const hc = t.ifHCIn.has(i) && t.ifHCOut.has(i), rx = (hc ? t.ifHCIn : t.ifIn).get(i), tx = (hc ? t.ifHCOut : t.ifOut).get(i), mac = t.ifPhys.get(i)
      return {
        name: S(t.ifName.get(i)) ?? S(t.ifDescr.get(i)) ?? `if${i}`, if_type: { 6: 'ether', 53: 'vlan', 71: 'wlan', 161: 'lag', 209: 'bridge' }[N(t.ifType.get(i)) ?? 0] ?? 'other', comment: S(t.ifAlias.get(i)),
        mac: Buffer.isBuffer(mac) ? normalizeMac(mac.toString('hex')) : undefined, running: up2, disabled: N(t.ifAdmin.get(i)) === 2,
        speed_bps: up2 ? (high ? high * 1e6 : N(t.ifSpeed.get(i)) || undefined) : undefined, full_duplex: up2 && dup && dup > 1 ? dup === 3 : undefined,
        counter_bits: hc ? 64 : 32, rx_bytes: rx === undefined ? undefined : String(rx), tx_bytes: tx === undefined ? undefined : String(tx), rx_errors: N(t.ifInErr.get(i)), tx_errors: N(t.ifOutErr.get(i)), last_change_at: changed,
        poe_enabled: pk ? N(t.poeAdmin.get(pk)) === 1 : undefined, poe_status: pk ? POE_STATE[N(t.poeDetect.get(pk)) ?? 0] || undefined : undefined, neighbor: lldp.get(i),
      }
    })
    const sum = (x: Table) => (x.size ? [...x.values()].reduce<number>((a, v) => a + (N(v) ?? 0), 0) : undefined)
    const poe_budget_w = sum(t.poeBudget), poe_used_w = sum(t.poeUsed)
    const late = (...ks: (keyof typeof OID)[]) => (ks.some((k) => missed.has(k)) ? 'The device did not answer in time' : undefined)
    mark('cpu', cpu_pct !== undefined, late('cpu')); mark('memory', mem_used_bytes !== undefined, late('stType', 'stUnit', 'stSize', 'stUsed')); mark('uptime', uptime_s !== undefined)
    mark('interfaces', interfaces.length > 0); mark('traffic', interfaces.some((i) => i.rx_bytes !== undefined), late('ifDescr', 'ifIn', 'ifOut', 'ifHCIn', 'ifHCOut')); 
    const poeLate = late('poeAdmin', 'poeDetect', 'poeBudget', 'poeUsed')
    mark('poe', !poeLate && (poe_budget_w !== undefined || poe.size > 0), poeLate)
    mark('neighbors', lldp.size > 0, late('lldpName'))
    if ([...missed].some((k) => k.startsWith('if') || k === 'duplex')) mark('interfaces', false, 'The device stopped answering SNMP part-way; values are incomplete')
    const rap = /^RAP\d/i.test(S(sys.get(OID.sysDescr)) ?? ''), radios = rap && missed.size < 2 ? await readRadios(w).catch(() => undefined) : undefined
    mark('radio', !!radios?.length, rap ? (radios ? 'The access point did not report its channels' : 'The device did not answer in time') : 'Not part of the standard SNMP MIBs; needs a vendor MIB or API')
    for (const k of ['temperature', 'voltage', 'clients']) mark(k, false, 'Not part of the standard SNMP MIBs; needs a vendor MIB or API')
    return { source: src, facts: { cpu_pct, mem_used_bytes, mem_total_bytes, uptime_s, poe_budget_w, poe_used_w, identity: S(sys.get(OID.sysName)) }, metric_status: st, interfaces, details: { ...(radios?.length && { radios }), sys_descr: S(sys.get(OID.sysDescr))?.slice(0, 300), sys_name: S(sys.get(OID.sysName)) } }
  } finally { w.close() }
}
