import { describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isPrivateIp, isRandomizedMac, normalizeMac, scanHosts } from '../src/net.js'
import { parsePing } from '../src/ping.js'
import { RateTracker } from '../src/rates.js'
import { parseDuration, parseRate, RouterOs } from '../src/routeros.js'
import { classify, parseArp, parseNeigh, vendorOf } from '../src/discovery.js'
import { loadEnv } from '../src/env.js'
import { Queue } from '../src/queue.js'
import { ScanSchedule } from '../src/schedule.js'
import { Cloud, CloudError } from '../src/cloud.js'
import { Collector, NotConfigured, type Probe } from '../src/collector.js'
import { log, redactSecret, redact } from '../src/log.js'
import { OID, readSnmp, type SlowTables, type Walker } from '../src/snmp.js'
import type { AgentConfig, Batch } from '../src/types.js'

describe('scan safety', () => {
  it('expands private ranges and refuses anything else', () => {
    expect(scanHosts('192.168.88.0/24')).toHaveLength(254)
    expect(scanHosts('192.168.1.77/30')).toEqual(['192.168.1.77', '192.168.1.78'])
    for (const c of ['8.8.8.0/24', '10.0.0.0/8', '172.32.0.0/24', '0.0.0.0/0', '1.2.3.4', 'x/24', '192.168.88.0/']) expect(() => scanHosts(c), c).toThrow()
  })
  it('knows private addresses', () => {
    expect(['10.1.1.1', '172.16.0.1', '172.31.255.255', '192.168.0.1'].every(isPrivateIp)).toBe(true)
    expect(['172.32.0.1', '11.0.0.1', '192.169.0.1', 'x', '1.2.3', '10.0.0.999'].some(isPrivateIp)).toBe(false)
  })
})
describe('speed test requests', () => {
  it('ask only for international tests where the local tool has no setup, so another agent can take the local one', async () => {
    const asked: string[] = [], real = globalThis.fetch, id = { agent_id: 'a', token: 't' } as never
    globalThis.fetch = (async (u: string) => { asked.push(u.split('/').pop()!); return new Response(asked.length === 1 ? '"test-1"' : 'null') }) as never
    try {
      const c = new Cloud('https://x', 'k')
      expect(await c.nextSpeedTest(id, false)).toEqual({ id: 'test-1', kind: 'international' }); expect(await c.nextSpeedTest(id, false)).toBeNull(); await c.nextSpeedTest(id, true)
      expect(asked).toEqual(['agent_next_speed_test', 'agent_next_speed_test', 'agent_next_speed_job'])
    } finally { globalThis.fetch = real }
  })
})
describe('ping parsing', () => {
  it('reads English, Chinese-style and sub-millisecond replies', () => {
    expect(parsePing('Reply from 1.1.1.1: bytes=32 time=12ms TTL=55\r\nReply from 1.1.1.1: bytes=32 time=14ms TTL=55\r\nRequest timed out.', 3)).toEqual({ alive: true, latency_ms: 13, loss_pct: 33 })
    expect(parsePing('?? 1.1.1.1 ???: ??=32 ??<1ms TTL=64', 1)).toEqual({ alive: true, latency_ms: 0.5, loss_pct: 0 })
  })
  it('reads systems that translate "ms", and never invents a zero latency', () => {
    expect(parsePing('Ответ от 1.1.1.1: число байт=32 время=12мс TTL=55', 1)).toEqual({ alive: true, latency_ms: 12, loss_pct: 0 })
    expect(parsePing('64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=8.4 ms', 1).latency_ms).toBe(8.4)
    expect(parsePing('??? TTL=55', 1)).toEqual({ alive: true, latency_ms: null, loss_pct: 0 })
  })
  it('does not count "unreachable" as a reply', () => {
    expect(parsePing('Reply from 192.168.88.30: Destination host unreachable.', 1)).toEqual({ alive: false, latency_ms: null, loss_pct: 100 })
  })
})
describe('traffic rates', () => {
  const i = (rx: string, tx = '0', speed_bps?: number) => ({ name: 'e1', rx_bytes: rx, tx_bytes: tx, speed_bps })
  it('uses counter difference over elapsed time', () => {
    const r = new RateTracker(); expect(r.update('d', i('1000'), 0, 300)).toBeUndefined()
    expect(r.update('d', i('7501000', '100'), 60000, 300)).toEqual({ seconds: 60, rx_delta: 7500000, tx_delta: 100 })
  })
  it('handles counters beyond 2^53 exactly', () => {
    const r = new RateTracker(); r.update('d', i('18446744073709550000'), 0, 300)
    expect(r.update('d', i('18446744073709551000'), 10000, 300)?.rx_delta).toBe(1000)
  })
  it('never subtracts a 32-bit counter from a 64-bit one', () => {
    const r = new RateTracker(); r.update('d', { ...i('1000'), counter_bits: 32 }, 0, 300)
    expect(r.update('d', { ...i('9000'), counter_bits: 64 }, 60000, 300)).toBeUndefined()
    expect(r.update('d', { ...i('9500'), counter_bits: 64 }, 120000, 300)?.rx_delta).toBe(500)
  })
  it('reports nothing after a reset, a long gap or an impossible jump', () => {
    const r = new RateTracker(); r.update('d', i('5000'), 0, 300)
    expect(r.update('d', i('10'), 60000, 300)).toBeUndefined()
    expect(r.update('d', i('20'), 60000 + 301000, 300)).toBeUndefined()
    expect(r.update('d', i('99999999999', '0', 1e8), 421000, 300)).toBeUndefined()
  })
})
describe('parsers', () => {
  it('durations, rates, MACs and ARP', () => {
    expect(parseDuration('9d1h1m42s')).toBe(781302); expect(parseDuration('1w2d03:04:05')).toBe(788645); expect(parseDuration('never')).toBeUndefined(); expect(parseDuration('500ms')).toBe(0)
    expect(parseRate('1Gbps')).toBe(1e9); expect(parseRate('2.5Gbps')).toBe(2.5e9); expect(parseRate('100Mbps')).toBe(1e8); expect(parseRate('')).toBeUndefined()
    expect(normalizeMac('02-00-5E-00-00-01')).toBe('02:00:5e:00:00:01'); expect(normalizeMac('00:00:00:00:00:00')).toBeUndefined()
    expect(isRandomizedMac('02:00:00:00:00:01')).toBe(true); expect(isRandomizedMac('dc:a6:32:00:00:01')).toBe(false)
    expect(parseArp('  192.168.88.1    00-00-5e-00-53-01   dynamic\r\n  224.0.0.22  01-00-5e-00-00-16 static\r\n 192.168.88.255 ff-ff-ff-ff-ff-ff static')).toEqual([{ ip: '192.168.88.1', mac: '00:00:5e:00:53:01' }])
  })
  it('reads the neighbour table of Linux, where only a confirmed entry proves a device is there', () => {
    const out = '192.168.88.1 dev eth0 lladdr 00:00:5e:00:53:01 REACHABLE \n192.168.88.7 dev eth0 lladdr 00:00:5e:00:53:07 STALE\n192.168.88.8 dev eth0 lladdr 00:00:5e:00:53:08 router PERMANENT \n192.168.88.9 dev eth0 FAILED\n192.168.88.10 dev eth0 INCOMPLETE\n8.8.8.8 dev eth0 lladdr 00:00:5e:00:53:09 REACHABLE\n'
    expect(parseNeigh(out)).toEqual([{ ip: '192.168.88.1', mac: '00:00:5e:00:53:01', seen: true }, { ip: '192.168.88.7', mac: '00:00:5e:00:53:07', seen: false }, { ip: '192.168.88.8', mac: '00:00:5e:00:53:08', seen: false }])
  })
  it('names vendors but not randomised MACs', () => {
    expect(vendorOf('dc:a6:32:00:00:01')).toMatch(/Raspberry/i); expect(vendorOf('02:00:00:00:00:01')).toBeUndefined()
    expect(classify('Hangzhou Hikvision Digital Technology', '')).toBe('camera'); expect(classify('Acme', 'thing')).toBeUndefined()
  })
})
describe('credentials', () => {
  const base = { ROUTEROS_HOSTS: '192.168.88.1,192.168.88.35', ROUTEROS_USERNAME: 'u', ROUTEROS_PASSWORD: 'default-pw', ROUTEROS_PASSWORD__192_168_88_35: 'special-pw', SNMP_HOSTS: '192.168.88.54', SNMP_COMMUNITY: 'comm-x' }
  it('are given only to hosts listed locally', () => {
    const e = loadEnv(tmpdir(), base)
    expect(e.routeros('192.168.88.1')).toMatchObject({ password: 'default-pw', scheme: 'https', port: 443 })
    expect(e.routeros('192.168.88.35')?.password).toBe('special-pw')
    expect(e.routeros('192.168.88.66')).toBeUndefined(); expect(e.snmp('192.168.88.1')).toBeUndefined(); expect(e.snmp('192.168.88.54')?.community).toBe('comm-x')
  })
  it('are masked in logs, and unsafe settings are refused', () => {
    redactSecret('hunter2x'); expect(redact('login hunter2x failed')).toBe('login *** failed')
    expect(() => loadEnv(tmpdir(), { SUPABASE_URL: 'http://evil.example' })).toThrow(/https/)
    expect(() => loadEnv(tmpdir(), { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abc' })).toThrow(/secret key/)
    expect(() => loadEnv(tmpdir(), { ROUTEROS_HOSTS: '8.8.8.8' })).toThrow(/private/)
    expect(loadEnv(tmpdir(), { LOCAL_SPEED_SERVER: '10574' }).speedServer).toBe('10574'); expect(loadEnv(tmpdir(), { LOCAL_SPEED_SERVER: '' }).speedServer).toBeUndefined()
    expect(() => loadEnv(tmpdir(), { LOCAL_SPEED_SERVER: '1 --host=x' })).toThrow(/LOCAL_SPEED_SERVER/)
  })
  it('RouterOS client refuses paths outside the read-only list', async () => {
    const r = new RouterOs('127.0.0.1', { user: 'a', password: 'b', scheme: 'http', port: 1 })
    await expect(r.read('system/reboot' as never)).rejects.toThrow(/read-only list/)
  })
})
describe('offline queue', () => {
  const b = (n: string): Batch => ({ batch_id: n, collected_at: '', mode: 'real', version: '1' })
  it('keeps order and data while offline, then drains', async () => {
    const q = new Queue(mkdtempSync(join(tmpdir(), 'nocq-'))), got: string[] = []
    q.push(b('1')); q.push(b('2')); q.push(b('3'))
    const r = await q.flush(async () => { throw new CloudError('down', true) })
    expect(r.sent).toBe(0); expect(q.depth).toBe(3)
    await q.flush(async (x) => { got.push(x.batch_id) }); expect(got).toEqual(['1', '2', '3']); expect(q.depth).toBe(0)
  })
  it('pauses a long backlog when told to, without losing any of it', async () => {
    const q = new Queue(mkdtempSync(join(tmpdir(), 'nocq-'))); let n = 0; for (const x of ['1', '2', '3']) q.push(b(x))
    expect((await q.flush(async () => { n++ }, () => n >= 2)).sent).toBe(2); expect(q.depth).toBe(1)
  })
  it('sets rejected or corrupt batches aside instead of blocking', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nocq-')), q = new Queue(dir), got: string[] = []
    writeFileSync(join(dir, 'queue', '000000000000000-000000.json'), '{broken'); q.push(b('bad')); q.push(b('good'))
    await q.flush(async (x) => { if (x.batch_id === 'bad') throw new CloudError('22023', false); got.push(x.batch_id) })
    expect(got).toEqual(['good']); expect(readdirSync(join(dir, 'rejected'))).toHaveLength(2)
  })
  it('reports a second upload as busy, and survives losing the file being sent', async () => {
    const q = new Queue(mkdtempSync(join(tmpdir(), 'nocq-')), 1); q.push(b('1'))
    let go = () => {}; const got: string[] = []
    const first = q.flush((x) => { got.push(x.batch_id); return x.batch_id === '1' ? new Promise<void>((ok) => { go = ok }) : Promise.resolve() })
    expect(await q.flush(async () => {})).toEqual({ sent: 0, busy: true })
    q.push(b('2')); go() // the queue holds one file, so this drops batch 1 while it is being sent
    expect((await first).error).toBeUndefined(); expect(got).toEqual(['1', '2']); expect(q.depth).toBe(0)
  })
  it('is bounded', () => { const q = new Queue(mkdtempSync(join(tmpdir(), 'nocq-')), 2); ['1', '2', '3'].forEach((n) => q.push(b(n))); expect(q.depth).toBe(2) })
})
describe('scan schedule', () => {
  const cfg = (req: string | null, on = true) => ({ scan_enabled: on, scan_cidrs: ['10.0.0.0/24'], scan_interval_min: 10, scan_requested_at: req }) as unknown as AgentConfig
  const MIN = 60_000
  it('keeps to the interval when nobody has ever pressed Scan now', () => {
    const s = new ScanSchedule(); expect(s.due(cfg(null), false, 0)).toBe(true)
    for (const m of [1, 5, 10]) expect(s.due(cfg(null), false, m * MIN)).toBe(false)
    expect(s.due(cfg(null), false, 11 * MIN)).toBe(true)
  })
  it('runs once for each request, also for one made during a scan', () => {
    const s = new ScanSchedule(cfg(null)); s.due(cfg(null), false, 0)
    expect(s.due(cfg('a'), true, MIN)).toBe(false); expect(s.due(cfg('a'), false, 2 * MIN)).toBe(true); expect(s.due(cfg('a'), false, 3 * MIN)).toBe(false)
  })
  it('does nothing while scanning is switched off', () => { expect(new ScanSchedule().due(cfg('a', false), false, 0)).toBe(false) })
})
describe('status decisions', () => {
  const cfg = (driver = 'ping') => ({ poll_interval_s: 60, internet_targets: ['1.1.1.1', '8.8.8.8'], scan_cidrs: [], devices: [{ id: 'd', name: 'D', ip: '10.0.0.1', driver, category: 'router' }] }) as unknown as AgentConfig
  const probe = (o: Partial<Probe>): Probe => ({ mode: 'real', hasLan: () => true, ping: async () => ({ alive: true, latency_ms: 1, loss_pct: 0 }), read: async () => undefined, discover: async () => [], ...o })
  const dead = async () => ({ alive: false, latency_ms: null, loss_pct: 100 })
  const st = async (c: Collector, x = cfg()) => ((await c.collect(x, { queue_depth: 0 })).devices as any[])[0]
  it('confirms before declaring offline', async () => {
    const c = new Collector(probe({ ping: dead })); expect((await st(c)).status).toBe('warning'); expect((await st(c)).status).toBe('offline')
  })
  it('does not blame devices when the PC itself is offline', async () => {
    const b = await new Collector(probe({ ping: dead, hasLan: () => false })).collect(cfg(), { queue_depth: 0 })
    expect((b.devices as any[])[0].status).toBe('unavailable'); expect((b.internet as any).status).toBe('unknown')
  })
  it('explains missing credentials and never invents values', async () => {
    const d = await st(new Collector(probe({ read: async () => { throw new NotConfigured('set it up') } })), cfg('routeros'))
    expect(d.status).toBe('online'); expect(d.cpu_pct).toBeUndefined(); expect(d.metric_status.cpu).toMatchObject({ state: 'unavailable', reason: 'set it up' })
  })
})
void log
describe('SNMP devices that answer slowly', () => {
  const RAM = '1.3.6.1.2.1.25.2.1.2'
  /** A switch like the NBS1000: listed tables have rows, `dead` ones time out and everything else is empty. */
  const fake = (dead: string[], over: Record<string, Record<string, number | string>> = {}) => {
    const asked: string[] = [], tables: Record<string, Record<string, number | string>> = {
      [OID.ifDescr]: { 1: 'Gi1' }, [OID.ifName]: { 1: 'Gi1' }, [OID.ifType]: { 1: 6 }, [OID.ifOper]: { 1: 1 }, [OID.ifHCIn]: { 1: 10 }, [OID.ifHCOut]: { 1: 20 },
      [OID.cpu]: { 9: 12 }, [OID.stType]: { 1: RAM }, [OID.stUnit]: { 1: 1024 }, [OID.stSize]: { 1: 200 }, [OID.stUsed]: { 1: 50 },
      [OID.poeAdmin]: { '1.1': 1 }, [OID.poeBudget]: { 1: 370 }, [OID.poeUsed]: { 1: 26 }, [OID.ifAlias]: { 1: 'uplink' }, ...over,
    }
    const w: Walker = {
      get: async () => new Map([[OID.sysUpTime, 100000]]), close: () => {},
      walk: async (base) => { asked.push(base); if (dead.includes(base)) throw new Error('RequestTimedOutError: Request timed out'); return new Map(Object.entries(tables[base] ?? {})) },
    }
    return { w, asked }
  }
  it('keeps every other reading when port descriptions time out, and pauses them after two misses in a row', async () => {
    const slow: SlowTables = new Map(), t = Date.now(), a = fake([OID.ifAlias]), r = await readSnmp(a.w, t, slow)
    expect(a.asked.at(-1)).toBe(OID.ifAlias)
    expect(r.facts).toMatchObject({ cpu_pct: 12, mem_used_bytes: 51200, mem_total_bytes: 204800, poe_budget_w: 370, poe_used_w: 26 })
    expect(r.metric_status.interfaces!.state).toBe('live')
    const asks = async (dead: string[], at: number) => { const f = fake(dead); await readSnmp(f.w, at, slow); return f.asked.includes(OID.ifAlias) }
    expect(await asks([OID.ifAlias], t)).toBe(true); expect(await asks([], t)).toBe(false)
    expect(await asks([], t + 25 * 3600e3)).toBe(true); expect(slow.size).toBe(0)
  })
  it('forgets one missed answer, and never pauses the readings that matter', async () => {
    const slow: SlowTables = new Map()
    for (const dead of [[OID.ifAlias], [], [OID.ifAlias]]) await readSnmp(fake(dead).w, Date.now(), slow)
    const f = fake([]); await readSnmp(f.w, Date.now(), slow); expect(f.asked).toContain(OID.ifAlias)
    for (let i = 0; i < 3; i++) await readSnmp(fake([OID.cpu, OID.ifHCIn, OID.ifAlias]).w, Date.now(), slow)
    expect(slow.size).toBe(0)
  })
  it('still reads port descriptions from devices that answer', async () => {
    expect((await readSnmp(fake([]).w)).interfaces[0]!.comment).toBe('uplink')
  })
  describe('Ruijie access point radios', () => {
    const B = '1.3.6.1.4.1.4881.1.1.10.2.196.1.', at = (o: Record<number, number>, descr = 'RAP1000(G)') => {
      const f = fake([]), asked: string[] = []
      f.w.get = async (oids) => { asked.push(...oids); return new Map<string, string | number>([[OID.sysUpTime, 100000], [OID.sysDescr, descr], ...Object.entries(o).map(([k, v]) => [`${B}${k}.0`, v] as [string, number])]) }
      return { w: f.w, asked }
    }
    const real = { 1: 6, 2: 108, 9: 20, 10: 80, 13: 2437, 14: 5540 }
    it('reads the channel and width of each band', async () => {
      const r = await readSnmp(at(real).w); expect(r.metric_status.radio!.state).toBe('live')
      expect(r.details.radios).toEqual([{ band: '2.4 GHz', channel: 6, width_mhz: 20, freq_mhz: 2437 }, { band: '5 GHz', channel: 108, width_mhz: 80, freq_mhz: 5540 }])
    })
    it('drops a band whose channel and frequency disagree, rather than guess', async () => {
      const r = await readSnmp(at({ ...real, 14: 5180, 9: 7 }).w); expect(r.details.radios).toEqual([{ band: '2.4 GHz', channel: 6, freq_mhz: 2437 }])
      const none = await readSnmp(at({}).w); expect(none.details.radios).toBeUndefined(); expect(none.metric_status.radio!.state).toBe('unavailable')
    })
    it('never asks other devices for Ruijie values', async () => { const f = at(real, 'NBS1000'), r = await readSnmp(f.w); expect(f.asked.some((x) => x.startsWith(B))).toBe(false); expect(r.metric_status.radio!.state).toBe('unavailable') })
  })
  it('does not ask a device without PoE for PoE details', async () => {
    const a = fake([OID.poeUsed, OID.poeDetect], { [OID.poeAdmin]: {}, [OID.poeBudget]: {} }), r = await readSnmp(a.w)
    expect(a.asked).not.toContain(OID.poeUsed); expect(a.asked).not.toContain(OID.poeDetect)
    expect(r.metric_status.interfaces!.state).toBe('live'); expect(r.metric_status.poe!.reason).toMatch(/does not expose/)
  })
  it('says a reading timed out instead of claiming the device lacks it', async () => {
    const r = await readSnmp(fake([OID.cpu, OID.ifHCIn]).w)
    expect(r.metric_status.interfaces).toMatchObject({ state: 'unavailable', reason: expect.stringMatching(/part-way/) })
    expect(r.metric_status.cpu!.reason).toMatch(/did not answer in time/)
    expect((await readSnmp(fake([OID.ifOper, OID.ifLast]).w)).metric_status.traffic!.reason).toMatch(/did not answer in time/)
  })
  it('does not call PoE live when part of it timed out', async () => {
    for (const k of [OID.poeUsed, OID.poeBudget, OID.poeDetect]) expect((await readSnmp(fake([k]).w)).metric_status.poe, k).toMatchObject({ state: 'unavailable', reason: expect.stringMatching(/did not answer in time/) })
  })
})
