import { describe, expect, it } from 'vitest'
import { inSubnet, parseSubnet } from '../src/lib/subnet'
import { bps, bytes, duration, ms } from '../src/lib/format'
import { signupsOpen } from '../src/lib/signups'
import { pushState } from '../src/lib/push-state'
import { piholeView, radiosOf, sharedChannels, diskUse, recorderView, recordingSummary, agentState, canSpeedTest, speedSince, speedView, viewStatus, withGaps } from '../src/lib/status'
import { autoLayout, buildTree, homeTree, keepMatches, samePort, type TreeNode } from '../src/lib/topology'
import { canUseTools, cleanTarget, hopNote, siteWords, toolView } from '../src/lib/tools'
import { CHALLENGES, START, trace } from '../src/learn/sim'
import { TOPICS } from '../src/learn/topics'

describe('subnet calculator', () => {
  it.each([['192.168.88.0/24', '192.168.88.0', '192.168.88.255', '255.255.255.0', '192.168.88.1', '192.168.88.254', 254], ['192.168.88.200/25', '192.168.88.128', '192.168.88.255', '255.255.255.128', '192.168.88.129', '192.168.88.254', 126], ['10.1.2.3/26', '10.1.2.0', '10.1.2.63', '255.255.255.192', '10.1.2.1', '10.1.2.62', 62], ['172.16.0.0/16', '172.16.0.0', '172.16.255.255', '255.255.0.0', '172.16.0.1', '172.16.255.254', 65534]] as const)('%s', (c, n, b, m, f, l, u) => expect(parseSubnet(c)).toMatchObject({ network: n, broadcast: b, mask: m, first: f, last: l, usable: u, isPrivate: true }))
  it('handles the edges and rejects nonsense', () => {
    expect(parseSubnet('10.0.0.1/32')).toMatchObject({ usable: 1, first: '10.0.0.1' }); expect(parseSubnet('10.0.0.0/31')).toMatchObject({ usable: 2 }); expect(parseSubnet('0.0.0.0/0')).toMatchObject({ mask: '0.0.0.0', isPrivate: false })
    for (const x of ['', '10.0.0.0', '10.0.0/24', '10.0.0.256/24', '10.0.0.0/33', 'a/24']) expect(parseSubnet(x), x).toBeNull()
    expect(parseSubnet('172.32.0.0/16')!.isPrivate).toBe(false); expect(inSubnet('10.0.1.1', parseSubnet('10.0.0.0/24')!)).toBe(false)
  })
})
describe('speed test state', () => {
  const now = Date.parse('2026-01-01T12:00:00Z'), ago = (s: number) => new Date(now - s * 1000).toISOString(), t = (o: object) => ({ status: 'requested', phase: null, requested_at: ago(5), seen_at: now - 5000, started_at: null, error: null, ...o }) as any
  it('follows a test and gives up on one that went quiet', () => {
    expect(speedView(t({}), now)).toEqual({ step: 'waiting' }); expect(speedView(t({ status: 'running', phase: 'upload', started_at: ago(9) }), now)).toEqual({ step: 'upload' }); expect(speedView(t({ status: 'done' }), now)).toEqual({})
    expect(speedView(t({ seen_at: now - 130_000 }), now).error).toMatch(/did not start/); expect(speedView(t({ status: 'running', seen_at: now - 200_000 }), now).error).toMatch(/stopped/); expect(speedView(t({ status: 'failed', error: 'x' }), now)).toEqual({ error: 'x' })
  })
  it('is not fooled by a phone clock that runs ahead, but does not wait on an old test', () => {
    expect(speedView(t({ requested_at: ago(600), seen_at: now }), now)).toEqual({ step: 'waiting' }); expect(speedView(t({ requested_at: ago(7200), seen_at: now }), now).error).toMatch(/did not start/)
  })
  it('knows which agents can run one', () => { expect(['1.1.0', '1.10.2', '2.0.0'].every((v) => canSpeedTest(v, 'international'))).toBe(true); expect(['1.0.0', '', null].some((v) => canSpeedTest(v, 'international'))).toBe(false)
    expect(['1.2.0', '2.0.0'].every((v) => canSpeedTest(v, 'local'))).toBe(true); expect(['1.1.9', '1.0.0', null].some((v) => canSpeedTest(v, 'local'))).toBe(false) })
  it('offers the local test only where its tool can run', () => { expect(canSpeedTest('1.2.1', 'local', 'linux node v22')).toBe(false); expect(canSpeedTest('1.3.0', 'local', 'linux node v22')).toBe(true); expect(speedSince('local', 'linux node v22')).toBe('1.3.0'); expect(speedSince('local', 'win32 node v22')).toBe('1.2.0'); expect(canSpeedTest('1.2.0', 'international', 'linux node v22')).toBe(true); expect(canSpeedTest('1.2.0', 'local', 'win32 node v22')).toBe(true) })
})
describe('honest status', () => {
  const now = Date.parse('2026-01-01T12:00:00Z'), s = { poll_interval_s: 60, scan_interval_min: 10 } as any, at = (m: number) => new Date(now - m * 6e4).toISOString(), d = (o: object) => ({ status: 'online', is_monitored: true, last_checked_at: at(1), ...o }) as any
  it('never shows old data as live', () => { expect(viewStatus(d({}), s, now)).toBe('online'); expect(viewStatus(d({ last_checked_at: at(10) }), s, now)).toBe('stale'); expect(viewStatus(d({ last_checked_at: null }), s, now)).toBe('stale'); expect(viewStatus(d({ status: 'unknown' }), s, now)).toBe('unknown'); expect(viewStatus(d({ is_monitored: false, last_seen_at: at(20) }), s, now)).toBe('online'); expect(viewStatus(d({ is_monitored: false, last_seen_at: at(60) }), s, now)).toBe('stale') })
  it('knows when the agent is gone', () => { expect(agentState([], s, now)).toBe('none'); expect(agentState([{ last_seen_at: at(1) } as any], s, now)).toBe('online'); expect(agentState([{ last_seen_at: at(9) } as any], s, now)).toBe('offline'); expect(agentState([{ last_seen_at: at(1), revoked_at: at(0) } as any], s, now)).toBe('none') })
  it('breaks charts across outages', () => { const r = [{ t: at(30), v: 1 }, { t: at(29), v: 1 }, { t: at(5), v: 1 }], g = withGaps(r, 1); expect(g).toHaveLength(4); expect(g[2]).not.toHaveProperty('v') })
  it('formats units', () => { expect(bps(1_500_000)).toBe('1.5 Mbps'); expect(bps(0)).toBe('0 bps'); expect(bps(null)).toBe('Not available'); expect(bytes(2.5e9)).toBe('2.5 GB'); expect(duration(781302)).toBe('9d 1h'); expect(ms(0.5)).toBe('<1 ms') })
})
describe('topology layout', () => {
  const dv = (id: string, category = 'unknown') => ({ id, category }) as any
  it('places every device once and respects saved positions', () => { const p = autoLayout([dv('i', 'isp'), dv('r', 'router'), dv('s'), dv('x')], [{ source_device_id: 'i', target_device_id: 'r' }, { source_device_id: 'r', target_device_id: 's' }] as any, { s: { x: 5, y: 6 }, gone: { x: 1, y: 1 } }); expect(Object.keys(p).sort()).toEqual(['i', 'r', 's', 'x']); expect(p.s).toEqual({ x: 5, y: 6 }); expect(p.i!.y).toBeLessThan(p.r!.y) })
  it('survives loops', () => expect(Object.keys(autoLayout([dv('a', 'router'), dv('b')], [{ source_device_id: 'a', target_device_id: 'b' }, { source_device_id: 'b', target_device_id: 'a' }] as any, {}))).toHaveLength(2))
})
describe('device tree', () => {
  const dv = (id: string, category = 'camera', ip: string | null = null) => ({ id, category, ip, name: id }) as any
  const ln = (a: string, b: string, source_port: string | null = null, target_port: string | null = null, provenance = 'confirmed') => ({ id: a + b, source_device_id: a, target_device_id: b, source_port, target_port, provenance }) as any
  const show = (n: TreeNode[]): unknown[] => n.map((x) => (x.children.length ? [x.d.id, show(x.children)] : x.d.id))
  const all = [dv('isp', 'isp'), dv('onu', 'isp'), dv('main', 'router', '10.0.0.1'), dv('l2', 'switch', '10.0.0.235'), dv('room', 'router', '10.0.0.233'), dv('poe', 'switch', '10.0.0.254'), dv('cam10', 'camera', '10.0.0.10'), dv('cam9', 'camera', '10.0.0.9'), dv('pc', 'computer', '10.0.0.30'), dv('phone', 'smartphone', '10.0.0.40')]
  const wired = [ln('isp', 'onu', null, null, 'manual'), ln('onu', 'main', null, 'wan'), ln('l2', 'main', 'ether23', 'ether2'), ln('l2', 'room', 'ether3', 'ether1'), ln('main', 'poe', 'ether3', 'Gi24'), ln('poe', 'cam10', 'Gi1'), ln('poe', 'cam9', 'Gi2'), ln('room', 'pc', 'ether2')]
  it('puts each device under the one it plugs into, ones with devices below first, then by address', () => {
    const t = buildTree(all, wired), h = homeTree(t)
    expect(show(h.roots)).toEqual([['main', [['l2', [['room', ['pc']]]], ['poe', ['cam9', 'cam10']]]]]); expect(h.internet.map((d) => d.id)).toEqual(['isp', 'onu']); expect(h.loose.map((d) => d.id)).toEqual(['phone'])
    const main = h.roots[0]!; expect(main.total).toBe(6); expect(main.children[0]).toMatchObject({ port: 'ether2', total: 2 }); expect(main.children[1]!.children[0]).toMatchObject({ port: 'Gi2', provenance: 'confirmed' })
  })
  it('trusts a checked cable over a suggested shortcut', () => { const t = homeTree(buildTree(all, [ln('main', 'room', 'ether2', null, 'inferred'), ...wired])); expect(show(t.roots)).toEqual([['main', [['l2', [['room', ['pc']]]], ['poe', ['cam9', 'cam10']]]]]) })
  it('survives loops, links to missing devices and an island without a router', () => {
    const t = buildTree([dv('a', 'switch'), dv('b'), dv('c')], [ln('a', 'b'), ln('b', 'a'), ln('a', 'gone')]); expect(show(t.roots)).toEqual([['a', ['b']]]); expect(t.loose.map((d) => d.id)).toEqual(['c']); expect(buildTree([], [])).toEqual({ roots: [], loose: [] })
  })
  it('starts at the main router even without a provider in the list', () => {
    const l = [dv('room', 'router', '10.0.0.2'), dv('gw', 'router', '10.0.0.254')], c = [ln('room', 'gw', 'ether1', 'ether2', 'inferred')]
    expect(show(buildTree(l, c, 'gw').roots)).toEqual([['gw', ['room']]]); expect(buildTree(l, c, 'gw').roots[0]!.children[0]!.port).toBe('ether2'); expect(show(buildTree(l, c).roots)).toEqual([['room', ['gw']]])
  })
  it('lists a provider without cables as the provider, and hides the modem port', () => { const h = homeTree(buildTree([dv('onu', 'isp'), dv('r', 'router')], [ln('onu', 'r', 'LAN1')])); expect(h.roots[0]!.port).toBeNull(); expect(homeTree(buildTree([dv('isp', 'isp'), dv('x')], []))).toMatchObject({ roots: [], internet: [{ id: 'isp' }], loose: [{ id: 'x' }] }) })
  it('knows short and long names of one port', () => { expect(samePort('Gi3', 'GigabitEthernet3')).toBe(true); expect(samePort('ETHER2', 'ether2')).toBe(true); expect(samePort('Gi1', 'GigabitEthernet13')).toBe(false); expect(samePort('Gi1', null)).toBe(false) })
  it('keeps the way to a match when searching', () => { const r = homeTree(buildTree(all, wired)).roots; expect(show(keepMatches(r, (d) => d.id === 'cam9'))).toEqual([['main', [['poe', ['cam9']]]]]); expect(keepMatches(r, () => false)).toEqual([]) })
  it('draws children under their parent without overlaps', () => {
    const many = Array.from({ length: 9 }, (_, i) => dv(`x${i}`, 'camera', `10.0.1.${i + 1}`)), p = autoLayout([...all, ...many], [...wired, ...many.map((d) => ln('poe', d.id))], {}), l = Object.values(p)
    for (const [i, a] of l.entries()) for (const b of l.slice(i + 1)) expect(Math.abs(a.x - b.x) >= 215 || Math.abs(a.y - b.y) >= 105).toBe(true)
    for (const k of wired) if (k.source_device_id !== 'l2' || k.target_device_id !== 'main') expect(p[k.source_device_id]!.y).toBeLessThan(p[k.target_device_id]!.y)
    expect(p.main!.y).toBeLessThan(p.l2!.y); expect(p.poe!.x).toBeGreaterThan(p.l2!.x)
  })
})
describe('packet simulator', () => {
  const ok = (s = START, a = 'pc1', b = 'cam') => trace(s, a, b).every((x) => x.ok), host = (id: string, v: object) => ({ ...START, hosts: START.hosts.map((h) => (h.id === id ? { ...h, ...v } : h)) })
  it('delivers in the starting network', () => { for (const a of START.hosts) for (const b of [...START.hosts.map((h) => h.id), 'internet']) if (a.id !== b) expect(ok(START, a.id, b), `${a.id}>${b}`).toBe(true) })
  it('fails for the right reasons', () => { expect(ok({ ...START, interVlan: false })).toBe(false); expect(ok({ ...START, routerOn: false }, 'pc1', 'pc2')).toBe(true); expect(ok({ ...START, routerOn: false })).toBe(false); expect(trace(host('cam', { gateway: '10.0.20.9' }), 'pc1', 'cam').at(-1)!.text).toMatch(/cannot answer/); expect(trace(host('pc2', { ip: '10.0.10.11' }), 'pc1', 'cam').at(-1)!.text).toMatch(/both use/); expect(ok(host('pc1', { ip: 'junk' }))).toBe(false) })
  it('every challenge starts broken', () => { for (const c of CHALLENGES) expect(ok(c.setup(START), c.from, c.to), c.title).toBe(false) })
})
it('all 19 lessons are complete', () => { expect(TOPICS).toHaveLength(19); expect(new Set(TOPICS.map((t) => t.id)).size).toBe(19); for (const t of TOPICS) { expect(t.quiz.length).toBeGreaterThan(1); expect(t.trouble.length).toBeGreaterThan(1); for (const q of t.quiz) expect(q.options[q.right], q.q).toBeTruthy(); if (t.diagram.kind === 'path') expect(t.diagram.notes).toHaveLength(t.diagram.nodes.length - 1) } })

describe('wifi and notifications', () => {
  const now = Date.parse('2026-12-25T00:10:00Z'), ap = (name: string, radios?: unknown, at = '2026-12-25T00:09:30Z') => ({ id: name, name, category: 'access_point', last_checked_at: at, metric_status: { radio: { state: radios ? 'live' : 'unavailable', source: 'snmp' } }, details: { radios } }) as never
  const r = (band: string, channel: number) => ({ band, channel, width_mhz: 80 })
  it('shows radios only while the reading is current', () => { expect(radiosOf(ap('a', [r('5 GHz', 108)]), null, now)).toHaveLength(1); expect(radiosOf(ap('a', [r('5 GHz', 108)], '2026-12-24T00:00:00Z'), null, now)).toBeUndefined(); expect(radiosOf(ap('a'), null, now)).toBeUndefined() })
  it('points out access points that share a channel', () => {
    expect(sharedChannels([ap('a', [r('2.4 GHz', 6), r('5 GHz', 108)]), ap('b', [r('2.4 GHz', 11), r('5 GHz', 108)])], null, now)).toEqual([{ band: '5 GHz', channel: 108, names: ['a', 'b'] }])
    expect(sharedChannels([ap('a', [r('5 GHz', 36)]), ap('b')], null, now)).toEqual([])
  })
  it('explains what this phone needs for notifications', () => {
    const base = { supported: true, apple: true, installed: true, permission: 'default' as const }
    expect(pushState(base)).toBe('ready'); expect(pushState({ ...base, supported: false, installed: false })).toBe('install'); expect(pushState({ ...base, supported: false })).toBe('unsupported'); expect(pushState({ ...base, permission: 'denied' })).toBe('blocked')
    expect(pushState({ ...base, apple: false, installed: false })).toBe('ready')
  })
})
describe('recorder', () => {
  const now = Date.parse('2026-12-25T00:10:00Z'), live = { state: 'live', source: 'x' }
  const nvr = (o = {}) => ({ last_checked_at: '2026-12-25T00:09:30Z', metric_status: { disks: live, recording: live }, details: { disks: [{ name: 'hdd1', status: 'ok', ok: true }], channels: [] }, ...o }) as never
  it('works out used disk space only from two sensible numbers', () => {
    const k = (capacity_mb?: number, free_mb?: number) => diskUse({ name: 'h', status: 'ok', capacity_mb, free_mb })
    expect(k(1000, 0)).toEqual({ used: 1000, free: 0, total: 1000, pct: 100 }); expect(k(1000, 250)!.pct).toBe(75); expect(k(1000, 1)!.pct).toBe(99)
    for (const x of [k(1000), k(undefined, 5), k(0, 0), k(10, 20)]) expect(x).toBeUndefined()
    expect(diskUse({ name: 'h', status: 'error', ok: false, capacity_mb: 1000, free_mb: 0 })).toBeUndefined()
  })
  it('never counts an unknown as fine', () => {
    const why = { disks: 'd', recording: 'r' }, d = { name: 'h', status: 'ok', ok: true }, c = (recording?: boolean) => ({ no: 1, name: 'c', recording }), S = recordingSummary
    expect(S([{ disks: [d], channels: [c(true), c(false)], why }])).toEqual({ value: '1 of 2', note: 'Disk healthy' })
    expect(S([{ disks: [d], channels: [c(true), c()], why }])).toEqual({ value: '1 of 1', note: '1 not reported. Disk healthy' })
    expect(S([{ disks: [], channels: [c(true)], why }]).note).toBe('No disk found'); expect(S([{ disks: [{ name: 'h', status: 'unknown' }], channels: [c(true)], why }]).note).toBe('Disk status not reported')
    expect(S([{ disks: [d], channels: [c(true)], why }, { why }]).note).toBe('1 of 2 recorders not fully read'); expect(S([{ why }])).toEqual({ note: 'r' }); expect(S([{ disks: [d], channels: [c()], why }]).value).toBeUndefined()
    expect(recorderView(nvr({ details: { disks: [null, {}, d], channels: 'x' } }), null, now)).toMatchObject({ disks: [d], channels: undefined })
  })
  it('shows current readings, and says why when there are none', () => {
    expect(recorderView(nvr(), null, now)).toMatchObject({ disks: [{ name: 'hdd1' }], channels: [] })
    const old = recorderView(nvr({ last_checked_at: '2026-12-24T00:00:00Z' }), null, now); expect(old.disks).toBeUndefined(); expect(old.why.disks).toMatch(/too old/)
    const gone = recorderView(nvr({ metric_status: { disks: { state: 'unavailable', source: 'x', reason: 'refused' }, recording: live } }), null, now); expect(gone.disks).toBeUndefined(); expect(gone.why.disks).toBe('refused'); expect(gone.channels).toEqual([])
    expect(recorderView(nvr({ metric_status: {}, last_checked_at: null }), null, now).why.recording).toMatch(/No reading/)
  })
})
describe('Pi-hole', () => {
  const now = Date.parse('2026-01-01T12:00:00Z'), live = { state: 'live', source: 'pihole-api' }, ph = { queries: 1000, blocked: 125, percent: 12.5, blocking: 'enabled' }
  const d = (o: object = {}) => ({ last_checked_at: '2026-01-01T11:59:30Z', metric_status: { pihole: live, dns: live }, details: { dns_ok: true, pihole: ph }, ...o }) as any
  it('shows a current reading', () => { expect(piholeView(d(), null, now)).toMatchObject({ data: ph, dns: true }) })
  it('never shows an old or failed reading as current', () => {
    const old = piholeView(d({ last_checked_at: '2026-01-01T11:00:00Z' }), null, now); expect(old.data).toBeUndefined(); expect(old.dns).toBeUndefined(); expect(old.why).toMatch(/too old/)
    const bad = piholeView(d({ metric_status: { dns: live, pihole: { state: 'unavailable', source: 'x', reason: 'refused' } } }), null, now); expect(bad).toEqual({ data: undefined, dns: true, why: 'refused' })
    expect(piholeView(d({ last_checked_at: null, metric_status: {}, details: {} }), null, now)).toEqual({ data: undefined, dns: undefined, why: 'No reading received yet.' })
  })
})

describe('network tools', () => {
  it.each([['8.8.8.8', '8.8.8.8'], [' Google.com ', 'google.com'], ['https://www.example.com/a/b?c=1', 'www.example.com'], ['http://192.168.88.1:8080/', '192.168.88.1'], ['my-site.co.uk/', 'my-site.co.uk']])('reads %j', (a, b) => expect(cleanTarget(a)).toBe(b))
  it.each(['', '-f', 'two words', 'localhost', '256.1.1.1', '192.168.001.001', '1.2.3', '127.0.0.1', '0.0.0.0', '224.0.0.1', '169.254.1.1', 'a..b.com', '$(id)', '::1'])('refuses %j', (a) => expect(cleanTarget(a)).toBeNull())
  it('needs agent 1.7', () => { expect(canUseTools('1.6.9')).toBe(false); expect(canUseTools(null)).toBe(false); expect(canUseTools('1.7.0')).toBe(true); expect(canUseTools('2.0.0')).toBe(true) })
  it('notices a run that died', () => {
    const r = (status: string, more = {}) => ({ id: 'a', tool: 'ping', target: '8.8.8.8', status, requested_at: new Date(1000).toISOString(), result: null, error: null, seen_at: 1000, ...more }) as Parameters<typeof toolView>[0]
    expect(toolView(r('requested'), 5000)).toEqual({ step: 'waiting' }); expect(toolView(r('running'), 5000)).toEqual({ step: 'running' }); expect(toolView(r('done'), 5000)).toEqual({})
    expect(toolView(r('requested'), 80_000).error).toMatch(/did not start/); expect(toolView(r('running'), 200_000).error).toMatch(/stopped/); expect(toolView(r('failed', { error: 'no route' }), 5000)).toEqual({ error: 'no route' })
  })
  it('explains hops and website answers', () => {
    expect(hopNote({ n: 1, ip: '192.168.88.1', ms: 1 })).toBe('Your home network'); expect(hopNote({ n: 3, ip: '100.70.1.1', ms: 1 })).toBe('Your provider'); expect(hopNote({ n: 4, ip: null, ms: null })).toBe('No answer'); expect(hopNote({ n: 5, ip: '8.8.8.8', ms: 9, name: 'dns.google' })).toBe('dns.google')
    expect(siteWords({ up: true, ip: '1.2.3.4', status: 200 })).toEqual(['Working', 'ok']); expect(siteWords({ up: true, ip: '1.2.3.4', status: 503 })[1]).toBe('crit'); expect(siteWords({ up: true, ip: '1.2.3.4', status: 404 })[1]).toBe('warn'); expect(siteWords({ up: false, ip: '1.2.3.4', why: 'x' })).toEqual(['Not answering', 'crit'])
  })
})

describe('sign-ups', () => {
  const get = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch
  it('offers an account only when the server says it accepts new ones', async () => {
    expect(await signupsOpen('http://x', 'k', get({ disable_signup: false }))).toBe(true)
    for (const g of [get({ disable_signup: true }), get({}), get(null), get({ disable_signup: false }, 500), (async () => { throw new Error('offline') }) as typeof fetch]) expect(await signupsOpen('http://x', 'k', g)).toBe(false)
  })
})
