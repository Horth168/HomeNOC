import { createSocket, type Socket } from 'node:dgram'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Collector } from '../src/collector.js'
import { loadEnv } from '../src/env.js'
import { forgetPihole, readPihole } from '../src/pihole.js'

const PAGES: Record<string, unknown> = {
  '/api/stats/summary': { queries: { total: 1000, blocked: 125, percent_blocked: 12.5, types: { A: 1 } }, clients: { active: 9, total: 12 }, gravity: { domains_being_blocked: 963170, last_update: 1766637076 } },
  '/api/dns/blocking': { blocking: 'enabled', timer: null },
  '/api/info/messages/count': { count: 2 },
  '/api/info/system': { system: { uptime: 5000, memory: { ram: { total: 4000000, available: 3000000, used: 900000 } }, cpu: { nprocs: 4, '%cpu': 3.26 } } },
  '/api/info/sensors': { sensors: { cpu_temp: 48.69, unit: 'C', hot_limit: 60 } },
}
let server: http.Server | undefined, dns: Socket | undefined
afterEach(() => { server?.closeAllConnections(); server?.close(); dns?.close(); server = dns = undefined; forgetPihole() })
async function pihole(over: Record<string, unknown> = {}, opt: { open?: boolean; login?: number } = {}) {
  const seen: string[] = []; let logins = 0, sid = ''
  server = http.createServer((q, s) => {
    seen.push(`${q.method} ${q.url}`)
    const send = (code: number, body: unknown) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(typeof body === 'string' ? body : JSON.stringify(body)) }
    let text = ''; q.on('data', (d) => { text += d }); q.on('end', () => {
      if (q.url === '/api/auth' && q.method === 'POST') {
        logins++
        if (opt.login) return send(opt.login, { error: { key: 'x' } })
        if (opt.open) return send(200, { session: { valid: true, sid: null, validity: -1 } })
        if (JSON.parse(text).password !== 'good') return send(401, { session: { valid: false, sid: null, message: 'password incorrect' } })
        sid = `sid${logins}`; return send(200, { session: { valid: true, sid, validity: 1800 } })
      }
      if (!opt.open && (!sid || q.headers['x-ftl-sid'] !== sid)) return send(401, { error: { key: 'unauthorized' } })
      const p = over[q.url!] ?? PAGES[q.url!]
      if (typeof p === 'number') return send(p, {})
      send(p === undefined ? 404 : 200, p ?? {})
    })
  })
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok))
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  return { seen, host, logins: () => logins, expire: () => { sid = 'gone' }, read: (password = 'good', now?: number, lookup: () => Promise<boolean> = async () => true) => readPihole(host, { password }, now, lookup) }
}

describe('Pi-hole', () => {
  it('reads totals and the health of the computer it runs on', async () => {
    const r = await (await pihole()).read()
    expect(r.details).toEqual({ dns_ok: true, pihole: { queries: 1000, blocked: 125, percent: 12.5, clients: 9, domains: 963170, lists_updated: 1766637076, blocking: 'enabled', messages: 2 } })
    expect(r.facts).toEqual({ uptime_s: 5000, mem_total_bytes: 4000000 * 1024, mem_used_bytes: 1000000 * 1024, cpu_pct: 3.3, temperature_c: 48.7 })
    for (const k of ['pihole', 'dns', 'cpu', 'memory', 'uptime', 'temperature']) expect(r.metric_status[k]!.state, k).toBe('live')
  })
  it('only signs in and reads, and signs in once for many readings', async () => {
    const p = await pihole(); await p.read(); await p.read(); await p.read()
    expect(p.logins()).toBe(1); expect(p.seen.filter((s) => !s.startsWith('GET '))).toEqual(['POST /api/auth'])
    expect(p.seen.some((s) => /queries|top_|clients|history/.test(s))).toBe(false)
  })
  it('signs in again when the session has ended', async () => { const p = await pihole(); await p.read(); p.expire(); expect((await p.read()).metric_status.pihole!.state).toBe('live'); expect(p.logins()).toBe(2) })
  it('waits after a refused password, and still checks that names are answered', async () => {
    const p = await pihole(), a = await p.read('bad', 1000), b = await p.read('bad', 2000)
    expect(p.logins()).toBe(1)
    for (const r of [a, b]) { expect(r.metric_status.pihole).toMatchObject({ state: 'unavailable', reason: expect.stringMatching(/refused/) }); expect(r.details).toEqual({ dns_ok: true }) }
    expect((await p.read('good', 1000 + 600_001)).metric_status.pihole!.state).toBe('live')
  })
  it('notices that the computer went silent while waiting after a refused password', async () => {
    const p = await pihole(); await p.read('bad', 1000); expect((await p.read('bad', 2000, async () => false)).silent).toBe(true)
  })
  it('tries a password only once when it is changed in the middle of a reading', async () => {
    const p = await pihole({ '/api/dns/blocking': 401 }), first = await p.read('good', 1000)
    expect(first.metric_status.pihole!.state).toBe('unavailable')
    server!.close(); server!.closeAllConnections(); forgetPihole()
    let logins = 0; server = http.createServer((q, r) => { const send = (c: number, b: unknown) => { r.writeHead(c); r.end(JSON.stringify(b)) }; q.resume()
      if (q.url === '/api/auth') return ++logins === 1 ? send(200, { session: { valid: true, sid: 'a' } }) : send(401, {})
      return q.url === '/api/stats/summary' ? send(200, PAGES[q.url]) : send(401, {}) })
    await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok))
    const r = await readPihole(`127.0.0.1:${(server.address() as AddressInfo).port}`, { password: 'good' }, 1000, async () => true)
    expect(logins).toBe(2); expect(r.metric_status.pihole!.reason).toMatch(/refused/); expect(r.silent).toBeUndefined()
  })
  it('does not take "too many sign-ins" for a wrong password', async () => { expect((await (await pihole({}, { login: 429 })).read()).metric_status.pihole!.reason).toMatch(/too many/i) })
  it('works without a password on the Pi-hole', async () => { expect((await (await pihole({}, { open: true })).read()).metric_status.pihole!.state).toBe('live') })
  it('reports a pause with the time left', async () => { expect((await (await pihole({ '/api/dns/blocking': { blocking: 'disabled', timer: 88.4 } })).read()).details.pihole).toMatchObject({ blocking: 'disabled', resumes_in_s: 88 }) })
  it('leaves out what is missing or absurd instead of guessing', async () => {
    const r = await (await pihole({ '/api/stats/summary': { queries: { total: -1, blocked: 'x', percent_blocked: 900 }, gravity: { last_update: 0 } }, '/api/dns/blocking': { blocking: 'surprise' }, '/api/info/messages/count': 500, '/api/info/system': { system: { cpu: { '%cpu': -1 }, memory: { ram: { total: 5, available: 9 } } } }, '/api/info/sensors': { sensors: { cpu_temp: null } } })).read()
    expect(r.details.pihole).toEqual({}); expect(r.facts).toEqual({}); expect(r.metric_status.temperature!.state).toBe('unavailable'); expect(r.metric_status.cpu!.state).toBe('unavailable')
  })
  it('converts Fahrenheit and Kelvin', async () => {
    for (const [cpu_temp, unit] of [[122, 'F'], [323.15, 'K']]) { expect((await (await pihole({ '/api/info/sensors': { sensors: { cpu_temp, unit } } })).read()).facts.temperature_c).toBe(50); server!.close(); forgetPihole() }
  })
  it('says so when the page is unreadable', async () => { expect((await (await pihole({ '/api/stats/summary': '<html>' })).read()).metric_status.pihole!.state).toBe('unavailable') })
  it('reports silence when neither the API nor DNS answers', async () => {
    const r = await readPihole('127.0.0.1:9', { password: 'good' }, undefined, async () => false)
    expect(r.silent).toBe(true); expect(r.details).toEqual({ dns_ok: false }); expect(r.metric_status.dns!.state).toBe('live')
  })
  it('asks the Pi-hole itself whether names are answered', async () => {
    dns = createSocket('udp4'); const asked: Buffer[] = []
    dns.on('message', (m, from) => { asked.push(m); const a = Buffer.from(m); a[2] = 0x81; a[3] = 0x80; a[7] = 1; dns!.send(Buffer.concat([a, Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, 127, 0, 0, 1])]), from.port, from.address) })
    await new Promise<void>((ok) => dns!.bind(0, '127.0.0.1', ok))
    const { answersNames } = await import('../src/pihole.js')
    expect(await answersNames(`127.0.0.1:${dns.address().port}`)).toBe(true); expect(asked[0]!.toString('latin1')).toContain('pi\x04hole')
    expect(await answersNames('127.0.0.1:9')).toBe(false)
  })
})
describe('Pi-hole settings and status', () => {
  const env = (e: Record<string, string>) => loadEnv('.', e)
  it('sends the password only to the listed address', () => {
    const e = env({ PIHOLE_HOST: '192.168.88.43', PIHOLE_PASSWORD: 'abcd=/+x' })
    expect(e.pihole('192.168.88.43')).toEqual({ password: 'abcd=/+x' }); expect(e.pihole('192.168.88.1')).toBeUndefined(); expect(env({ PIHOLE_HOST: '192.168.88.43' }).pihole('192.168.88.43')).toBeUndefined()
    expect(() => env({ PIHOLE_HOST: '8.8.8.8', PIHOLE_PASSWORD: 'x' })).toThrow(/private/)
  })
  it('does not call a dead computer online because of a silent reading', async () => {
    const cfg = { network_id: 'n', poll_interval_s: 60, scan_interval_min: 10, scan_enabled: false, scan_cidrs: [], internet_targets: [], scan_requested_at: null, devices: [{ id: 'd', name: 'Pi', ip: '10.0.0.2', driver: 'pihole' as const, category: 'server' }] }
    const c = new Collector({ mode: 'real', hasLan: () => true, discover: async () => [], ping: async () => ({ alive: false, latency_ms: null, loss_pct: 100 }), read: async () => ({ source: 'pihole-api', silent: true, facts: {}, interfaces: [], metric_status: {}, details: { dns_ok: false } }) })
    await c.collect(cfg, { queue_depth: 0 }); const b = await c.collect(cfg, { queue_depth: 0 })
    expect((b.devices as { status: string }[])[0]!.status).toBe('offline')
  })
  it('says in the device status and the agent state that the totals cannot be read', async () => {
    const cfg = { network_id: 'n', poll_interval_s: 60, scan_interval_min: 10, scan_enabled: false, scan_cidrs: [], internet_targets: [], scan_requested_at: null, devices: [{ id: 'd', name: 'Pi', ip: '10.0.0.2', driver: 'pihole' as const, category: 'server' }] }
    const c = new Collector({ mode: 'real', hasLan: () => true, discover: async () => [], ping: async () => ({ alive: true, latency_ms: 1, loss_pct: 0 }), read: async () => ({ source: 'pihole-api', facts: {}, interfaces: [], metric_status: { pihole: { state: 'unavailable', source: 'pihole-api', reason: 'password refused' }, dns: { state: 'live', source: 'pihole-api' } }, details: { dns_ok: true } }) })
    const d = (await c.collect(cfg, { queue_depth: 0 })).devices as { status: string; status_reason: string; metric_status: Record<string, { state: string }> }[]
    expect(d[0]).toMatchObject({ status: 'warning', status_reason: expect.stringMatching(/password refused/) }); expect(d[0]!.metric_status.dns!.state).toBe('live'); expect(c.capabilities['10.0.0.2']).not.toBe('ok')
  })
})
