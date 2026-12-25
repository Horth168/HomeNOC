import http from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { parseHop, parsePing, replyTimes } from '../src/ping.js'
import { addressOf, checkSite, isHomeName, isTarget, publicIp, refuse, ToolJobs, trace, verdict, type ToolUpdate } from '../src/tools.js'

const linuxHop = 'PING 8.8.8.8 (8.8.8.8) 56(84) bytes of data.\nFrom 192.168.100.1 icmp_seq=1 Time to live exceeded\n\n--- 8.8.8.8 ping statistics ---\n1 packets transmitted, 0 received, +1 errors, 100% packet loss, time 0ms\n'
const linuxEnd = 'PING 8.8.8.8 (8.8.8.8) 56(84) bytes of data.\n64 bytes from 8.8.8.8: icmp_seq=1 ttl=117 time=23.4 ms\n64 bytes from 8.8.8.8: icmp_seq=2 ttl=117 time=25.6 ms\n'
const winHop = '\r\nPinging 8.8.8.8 with 32 bytes of data:\r\nReply from 192.168.88.1: TTL expired in transit.\r\n\r\nPing statistics for 8.8.8.8:\r\n'
const winEnd = '\r\nPinging 8.8.8.8 with 32 bytes of data:\r\nReply from 8.8.8.8: bytes=32 time=33ms TTL=117\r\nReply from 8.8.8.8: bytes=32 time<1ms TTL=117\r\n'

describe('reading ping', () => {
  it('tells a hop, the target, a refusal and silence apart', () => {
    expect(parseHop(linuxHop)).toEqual({ ip: '192.168.100.1', kind: 'hop' }); expect(parseHop(winHop)).toEqual({ ip: '192.168.88.1', kind: 'hop' })
    expect(parseHop(linuxEnd)).toEqual({ ip: '8.8.8.8', kind: 'target' }); expect(parseHop(winEnd)).toEqual({ ip: '8.8.8.8', kind: 'target' })
    expect(parseHop('From 192.168.88.1 icmp_seq=1 Destination Host Unreachable')).toEqual({ ip: '192.168.88.1', kind: 'refused' }); expect(parseHop('Reply from 192.168.88.1: Destination host unreachable.')).toEqual({ ip: '192.168.88.1', kind: 'refused' })
    expect(parseHop('PING 8.8.8.8 (8.8.8.8) 56(84) bytes of data.\n')).toBeNull(); expect(parseHop('Request timed out.')).toBeNull()
  })
  it('does not count an expired packet as an answer', () => { expect(parsePing(winHop, 1).alive).toBe(false); expect(parsePing(linuxHop, 1).alive).toBe(false) })
  it('lists each reply', () => { expect(replyTimes(linuxEnd)).toEqual([23.4, 25.6]); expect(replyTimes(winEnd)).toEqual([33, 0.5]) })
})

describe('targets', () => {
  it.each(['-f', '8.8.8.8 -t', '$(id)', 'http://x.test', 'localhost', '1.2.3', '256.1.1.1', '', 'x.test\n', null, 5])('refuses %j', (t) => expect(isTarget(t)).toBe(false))
  it.each(['8.8.8.8', 'google.com', 'my-site.co.uk'])('accepts %s', (t) => expect(isTarget(t)).toBe(true))
  it('will not contact this computer, link-local or multicast addresses, even through a name', () => {
    for (const ip of ['127.0.0.1', '169.254.1.1', '224.0.0.1', '255.255.255.255', 'nonsense']) expect(refuse(ip)).toMatch(/cannot/i)
    expect(refuse('0.0.0.0')).toMatch(/block/i); expect(refuse('8.8.8.8')).toBeUndefined(); expect(refuse('192.168.100.1')).toBeUndefined()
  })
})

describe('names', () => {
  const fail = async (): Promise<string> => { throw new Error('getaddrinfo') }
  it('says that a name is blocked, unknown or unanswered', async () => {
    expect(await addressOf('8.8.8.8', fail)).toBe('8.8.8.8'); expect(await addressOf('a.test', async () => '1.2.3.4')).toBe('1.2.3.4')
    await expect(addressOf('a.test', fail, async () => ({ addresses: ['0.0.0.0'], ms: 1 }))).rejects.toThrow(/blocks this name/); await expect(addressOf('a.test', async () => '127.0.0.1')).rejects.toThrow(/cannot be tested/)
    await expect(addressOf('a.test', fail, async () => ({ addresses: [], ms: 1, code: 'ENOTFOUND' }))).rejects.toThrow(/No address was found/); await expect(addressOf('a.test', fail, async () => ({ addresses: [], ms: 1, code: 'ETIMEOUT' }))).rejects.toThrow(/did not answer/)
  })
})

describe('trace route', () => {
  const path = ['192.168.88.1', '192.168.100.1', null, '100.64.0.1', '203.0.113.9', '8.8.8.8']
  const probe = async (_: string, ttl: number) => { const ip = path[Math.min(ttl, path.length) - 1]; return ip ? { ip, kind: ip === '8.8.8.8' ? 'target' as const : 'hop' as const } : null }
  const io = { probe, time: async (ip: string) => (ip === '100.64.0.1' ? null : 12.5), name: async (ip: string) => (ip === '8.8.8.8' ? 'dns.google' : undefined) }
  it('lists the way to the target, keeps silent hops and stops at the end', async () => {
    const seen: number[] = [], r = await trace('8.8.8.8', (h) => { seen.push(h.length) }, io)
    expect(r.reached).toBe(true); expect(r.hops.map((h) => h.ip)).toEqual(path); expect(r.hops[2]).toEqual({ n: 3, ip: null, ms: null }); expect(r.hops[3]!.ms).toBeNull(); expect(r.hops[5]).toEqual({ n: 6, ip: '8.8.8.8', ms: 12.5, name: 'dns.google' })
    expect(seen).toEqual([5, 6])
  })
  it('ends at a hop that refuses, and drops the silence after the last answer', async () => {
    const no = await trace('10.9.9.9', () => {}, { ...io, probe: async (_, ttl) => (ttl === 1 ? { ip: '192.168.88.1', kind: 'refused' } : null) }); expect(no).toMatchObject({ reached: false, refused: true }); expect(no.hops).toHaveLength(1)
    const quiet = await trace('9.9.9.9', () => {}, { ...io, probe: async (_, ttl) => (ttl < 3 ? { ip: `10.0.0.${ttl}`, kind: 'hop' } : null) }); expect(quiet.reached).toBe(false); expect(quiet.hops).toHaveLength(2)
  })
})

describe('other tools', () => {
  it('reads the public address and rejects anything else', async () => {
    const page = (body: string, ok = true) => (async () => new Response(body, { status: ok ? 200 : 500 })) as typeof fetch, name = async () => 'host.example'
    expect(await publicIp(page('fl=1\nip=203.0.113.7\ncolo=PNH\nloc=KH\n'), name)).toEqual({ ip: '203.0.113.7', country: 'KH', near: 'PNH', name: 'host.example' })
    await expect(publicIp(page('<html>login</html>'), name)).rejects.toThrow(/public address/); await expect(publicIp(page('', false), name)).rejects.toThrow(/public address/)
  })
  it('says when the home DNS blocks a name that exists elsewhere', () => {
    const ok = (...addresses: string[]) => ({ addresses, ms: 1 }), err = (code: string) => ({ addresses: [], ms: 1, code })
    expect(verdict(ok('0.0.0.0'), ok('1.2.3.4'))).toBe('blocked'); expect(verdict(err('ENOTFOUND'), ok('1.2.3.4'))).toBe('blocked'); expect(verdict(ok('1.2.3.4'), ok('5.6.7.8'))).toBe('ok')
    expect(verdict(err('ENOTFOUND'), err('ENOTFOUND'))).toBe('missing'); expect(verdict(err('ETIMEOUT'), ok('1.2.3.4'))).toBe('home_down'); expect(verdict(ok('192.168.88.100'), err('ENOTFOUND'))).toBe('ok'); expect(verdict(err('ETIMEOUT'), err('ETIMEOUT'))).toBe('no_answer')
  })
  it('does not wait forever for a website that switches to another protocol', async () => {
    const srv = http.createServer(); srv.on('connection', (s) => { s.on('error', () => {}); s.once('data', () => s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n')) }); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const r = await checkSite('site.test', '127.0.0.1', { http: (srv.address() as any).port, https: 1 }); srv.close(); expect(r).toMatchObject({ up: true, status: 101 })
  }, 3000)
  it('does not tell anyone outside about names that belong to the home', () => { for (const n of ['nvr.home.arpa', 'printer.lan', 'x.local', 'y.internal']) expect(isHomeName(n)).toBe(true); for (const n of ['google.com', 'lan.example', 'mylan.com']) expect(isHomeName(n)).toBe(false); expect(verdict({ addresses: [], ms: 1, code: 'ETIMEOUT' })).toBe('home_down'); expect(verdict({ addresses: [], ms: 1, code: 'ENOTFOUND' })).toBe('missing'); expect(verdict({ addresses: ['192.168.88.2'], ms: 1 })).toBe('ok') })
  it('reports how a website answers, without following it elsewhere', async () => {
    const hits: string[] = [], srv = http.createServer((q, s) => { hits.push(q.url!); s.writeHead(302, { location: 'http://other.test/' }).end() }); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok)); const port = (srv.address() as any).port
    const r = await checkSite('site.test', '127.0.0.1', { http: port, https: 1 }); srv.close()
    expect(r).toMatchObject({ up: true, status: 302, secure: false, ip: '127.0.0.1' }); expect(hits).toEqual(['/'])
    expect(await checkSite('site.test', '127.0.0.1', { http: 1, https: 1 })).toMatchObject({ up: false, why: expect.stringMatching(/refused/) })
  })
})

describe('tool requests', () => {
  const cloud = (...jobs: any[]) => ({ next: vi.fn(async () => jobs.shift() ?? null), update: vi.fn(async (_: string, _u: ToolUpdate) => true as unknown) })
  it('runs what was asked, reports progress and the result', async () => {
    const c = cloud({ id: 'a', tool: 'ping', target: '8.8.8.8' }), run = vi.fn(async (_t: string | null, report: (r: object) => unknown) => { await report({ got: 1 }); return { got: 4 } })
    await new ToolJobs(c, { ping: run } as any).poll(0); expect(run.mock.calls[0]![0]).toBe('8.8.8.8')
    expect(c.update.mock.calls).toEqual([['a', { status: 'running', result: { got: 1 } }], ['a', { status: 'done', result: { got: 4 } }]])
  })
  it('refuses an unknown tool or a bad target, whatever the cloud asks', async () => {
    const run = vi.fn(async () => ({})), c = cloud({ id: 'a', tool: 'toString', target: '8.8.8.8' }, { id: 'b', tool: 'ping', target: '-f' }, { id: 'c', tool: 'ping', target: null }), j = new ToolJobs(c, { ping: run } as any)
    for (let i = 0; i < 3; i++) await j.poll(i); expect(run).not.toHaveBeenCalled(); expect(c.update.mock.calls.map((x) => x[1].status)).toEqual(['failed', 'failed', 'failed'])
  })
  it('reports a failure in words and keeps its own hourly limit', async () => {
    const run = vi.fn(async () => { throw new Error('no route') }), c = { next: async () => ({ id: 'x', tool: 'ping' as const, target: '8.8.8.8' }), update: vi.fn(async (_: string, _u: ToolUpdate) => true as unknown) }, j = new ToolJobs(c, { ping: run } as any)
    await j.poll(0); expect(c.update.mock.calls.at(-1)![1]).toEqual({ status: 'failed', error: 'no route' })
    for (let i = 1; i < 80; i++) await j.poll(i); expect(run).toHaveBeenCalledTimes(60); expect(c.update.mock.calls.at(-1)![1]).toMatchObject({ status: 'failed', error: expect.stringMatching(/hour/) }); await j.poll(3_700_000); expect(run).toHaveBeenCalledTimes(61)
  })
  it('gives up on a tool that never ends, and does not wait for progress messages', async () => {
    const c = cloud({ id: 'a', tool: 'ping', target: '8.8.8.8' }, { id: 'b', tool: 'ping', target: '8.8.8.8' }), hang = () => new Promise<never>(() => {}); let n = 0
    const j = new ToolJobs(c, { ping: async (_: string, report: (r: object) => unknown) => { if (n++) return hang(); await report({}); return { ok: 1 } } } as any, 1, 30); c.update.mockImplementationOnce(hang)
    await j.poll(0); expect(c.update.mock.calls.at(-1)).toEqual(['a', { status: 'done', result: { ok: 1 } }]); await j.poll(1); expect(c.update.mock.calls.at(-1)).toEqual(['b', { status: 'failed', error: expect.stringMatching(/too long/) }])
  }, 3000)
  it('does not take a second request while one is running, and retries the final result', async () => {
    let go!: () => void; const wait = new Promise<void>((ok) => { go = ok }), c = cloud({ id: 'a', tool: 'ping', target: '8.8.8.8' }); c.update.mockRejectedValueOnce(new Error('offline'))
    const j = new ToolJobs(c, { ping: async () => { await wait; return {} } } as any, 1), first = j.poll(0); await j.poll(1); expect(c.next).toHaveBeenCalledTimes(1); go(); await first; expect(c.update).toHaveBeenCalledTimes(2)
  })
})
