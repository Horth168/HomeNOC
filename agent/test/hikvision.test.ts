import { createHash } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { loadEnv } from '../src/env.js'
import { readHikvision } from '../src/hikvision.js'

const md5 = (s: string) => createHash('md5').update(s).digest('hex')
const xml = (s: string) => `<?xml version="1.0" encoding="UTF-8" ?>\n${s}`
const PAGES: Record<string, string> = {
  '/ISAPI/System/status': xml('<DeviceStatus version="1.0"><deviceUpTime>809044</deviceUpTime><MemoryList><Memory><memoryUsage> 530.5</memoryUsage><memoryAvailable> 469.5</memoryAvailable></Memory></MemoryList></DeviceStatus>'),
  '/ISAPI/System/deviceInfo': xml('<DeviceInfo><deviceName>Recorder</deviceName><model>DS-TEST</model><serialNumber>SECRET-SERIAL</serialNumber><firmwareVersion>V4.83</firmwareVersion><firmwareReleasedDate>build 1</firmwareReleasedDate></DeviceInfo>'),
  '/ISAPI/ContentMgmt/Storage': xml('<storage><hddList><hdd version="1.0"><id>1</id><hddName>hdd1</hddName><status>ok</status><capacity>1000000</capacity><freeSpace>0</freeSpace></hdd><hdd version="1.0"><id>2</id><hddName>hdd2</hddName><status>error</status><capacity>1000000</capacity><freeSpace>5</freeSpace></hdd></hddList><nasList></nasList></storage>'),
  '/ISAPI/ContentMgmt/InputProxy/channels': xml('<InputProxyChannelList><InputProxyChannel version="1.0"><id>1</id><name>Gate &amp; yard</name><sourceInputPortDescriptor><ipAddress>192.168.1.5</ipAddress><userName>admin</userName></sourceInputPortDescriptor></InputProxyChannel><InputProxyChannel version="1.0"><id>6</id><name>Garage</name><sourceInputPortDescriptor><ipAddress>192.168.1.6</ipAddress></sourceInputPortDescriptor></InputProxyChannel></InputProxyChannelList>'),
  '/ISAPI/System/workingstatus?format=json': JSON.stringify({ WorkingStatus: { ChanStatus: [{ chanNo: 1, online: 1, record: 1 }, { chanNo: 6, online: 0, record: 0 }, { chanNo: 9 }] } }),
}
let server: http.Server | undefined
afterEach(() => { server?.close(); server = undefined })
/** A stand-in recorder that checks the login the way the real one does. */
async function nvr(over: Record<string, string | number> = {}, opt: { stale?: boolean; offer?: string; after?: string } = {}) {
  const seen: string[] = []; let logins = 0, n = 0, stale = opt.stale
  server = http.createServer((q, s) => {
    seen.push(`${q.method} ${q.url}`)
    const h = q.headers.authorization, f = Object.fromEntries([...(h ?? '').matchAll(/(\w+)="?([^",]+)"?/g)].map((m) => [m[1], m[2]]))
    const deny = (old = false) => { s.writeHead(401, { 'www-authenticate': opt.offer ?? `Digest realm="r", qop="auth", nonce="n${++n}", opaque="o", stale="${old ? 'TRUE' : 'FALSE'}"` }); s.end() }
    if (!h) return deny()
    logins++
    if (opt.after !== undefined) { s.writeHead(401, opt.after ? { 'www-authenticate': opt.after } : {}); return s.end() }
    if (stale) { stale = false; return deny(true) }
    if (f.response !== md5(`${md5('homenoc:r:good')}:${f.nonce}:${f.nc}:${f.cnonce}:auth:${md5(`GET:${q.url}`)}`) || f.nonce !== `n${n}`) return deny()
    const p = over[q.url!] ?? PAGES[q.url!] ?? 404
    if (p === 401) return deny()
    if (typeof p === 'number') { s.writeHead(p); return s.end('<ResponseStatus/>') }
    s.end(p)
  })
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok))
  const port = (server.address() as AddressInfo).port
  return { seen, logins: () => logins, read: (password = 'good', now?: number) => readHikvision(`127.0.0.1:${port}`, { user: 'homenoc', password }, now) }
}

describe('Hikvision recorder', () => {
  it('reads disks, cameras and recording, and only with GET requests', async () => {
    const n = await nvr(), r = await n.read()
    expect(r.facts).toMatchObject({ uptime_s: 809044, mem_used_bytes: Math.round(530.5 * 1048576), mem_total_bytes: 1000 * 1048576, model: 'DS-TEST', firmware: 'V4.83 build 1', identity: 'Recorder' })
    expect(r.details.disks).toEqual([{ name: 'hdd1', status: 'ok', ok: true, capacity_mb: 1000000, free_mb: 0 }, { name: 'hdd2', status: 'error', ok: false, capacity_mb: 1000000, free_mb: 5 }])
    expect(r.details.channels).toEqual([{ no: 1, name: 'Gate & yard', ip: '192.168.1.5', online: true, recording: true }, { no: 6, name: 'Garage', ip: '192.168.1.6', online: false, recording: false }, { no: 9, name: 'Channel 9' }])
    expect(r.metric_status.disks!.state).toBe('live'); expect(r.metric_status.recording!.state).toBe('live'); expect(r.metric_status.cpu!.state).toBe('unavailable')
    expect(n.seen.every((s) => s.startsWith('GET /ISAPI/'))).toBe(true); expect(JSON.stringify(r)).not.toMatch(/SECRET-SERIAL|admin/)
  })
  it('stops after one refused login, so that the recorder does not lock it out', async () => {
    const n = await nvr()
    await expect(n.read('bad', 1000)).rejects.toThrow(/refused/); expect(n.logins()).toBe(1)
    const before = n.seen.length
    await expect(n.read('bad', 2000)).rejects.toThrow(/refused/); expect(n.seen.length).toBe(before)
    await n.read('good', 1000 + 3_600_001); expect(n.logins()).toBeGreaterThan(1)
  })
  it('signs in again when the recorder says the old sign-in expired', async () => { const r = await (await nvr({}, { stale: true })).read(); expect(r.metric_status.disks!.state).toBe('live') })
  it('also stops when the refusal offers no usable sign-in, and shares one attempt', async () => {
    for (const after of ['', 'Basic realm="r"']) {
      const n = await nvr({}, { after }); await expect(n.read()).rejects.toThrow(/refused/); await expect(n.read()).rejects.toThrow(/refused/); expect(n.logins()).toBe(1); server!.close()
    }
    const n = await nvr(); const r = await Promise.allSettled([n.read('bad'), n.read('bad'), n.read('bad')]); expect(r.every((x) => x.status === 'rejected')).toBe(true); expect(n.logins()).toBe(1)
  })
  it('keeps the rest when only one page is refused after signing in', async () => {
    const n = await nvr({ '/ISAPI/ContentMgmt/Storage': 401 })
    for (let i = 0; i < 2; i++) { const r = await n.read(); expect(r.metric_status.disks).toMatchObject({ state: 'unavailable', reason: expect.stringMatching(/permission/) }); expect(r.metric_status.recording!.state).toBe('live') }
  })
  it('survives absurd values that the database would refuse', async () => {
    const t0 = performance.now(), r = await (await nvr({ '/ISAPI/System/status': '<a><deviceUpTime>1e30</deviceUpTime><memoryUsage>1e30</memoryUsage><memoryAvailable>-5</memoryAvailable></a>', '/ISAPI/System/deviceInfo': `<deviceName>${'x'.repeat(79)}😀${'y'.repeat(9999)}</deviceName>`, '/ISAPI/ContentMgmt/Storage': '<hddList>' + '<hdd>'.repeat(300000), '/ISAPI/ContentMgmt/InputProxy/channels': '<InputProxyChannel><id>1</id><name>a\u0000b</name></InputProxyChannel>'.repeat(5000) })).read()
    expect(r.facts.uptime_s).toBeUndefined(); expect(r.facts.mem_used_bytes).toBeUndefined(); expect(r.facts.identity!.length).toBe(80); expect(r.facts.identity!.isWellFormed()).toBe(true)
    expect((r.details.channels as { name: string }[])[0]!.name).toBe('ab'); expect(JSON.stringify(r).length).toBeLessThan(5000); expect(performance.now() - t0).toBeLessThan(2000)
  })
  it('never sends the password in a readable form', async () => { const n = await nvr({}, { offer: 'Basic realm="r"' }); await expect(n.read()).rejects.toThrow(/Digest/); expect(n.logins()).toBe(0) })
  it('says what is missing instead of guessing', async () => {
    const r = await (await nvr({ '/ISAPI/ContentMgmt/Storage': 403, '/ISAPI/System/workingstatus?format=json': 'not json', '/ISAPI/ContentMgmt/InputProxy/channels': 404 })).read()
    expect(r.metric_status.disks).toMatchObject({ state: 'unavailable', reason: expect.stringMatching(/permission/) }); expect(r.metric_status.recording!.state).toBe('unavailable')
    expect(r.details).not.toHaveProperty('disks'); expect(r.details).not.toHaveProperty('channels')
  })
  it('sends an empty camera list, so that removed cameras do not stay behind', async () => {
    const r = await (await nvr({ '/ISAPI/ContentMgmt/InputProxy/channels': '<InputProxyChannelList></InputProxyChannelList>', '/ISAPI/System/workingstatus?format=json': '{"WorkingStatus":{"ChanStatus":[]}}' })).read(); expect(r.details.channels).toEqual([])
  })
  it('does not call a disk bad when its status is missing', async () => { const r = await (await nvr({ '/ISAPI/ContentMgmt/Storage': '<storage><hddList><hdd><id>1</id></hdd></hddList></storage>' })).read(); expect(r.details.disks).toEqual([{ name: 'hdd1', status: 'unknown' }]) })
  it('reports a recorder without a disk', async () => { const r = await (await nvr({ '/ISAPI/ContentMgmt/Storage': '<storage><hddList></hddList></storage>' })).read(); expect(r.details.disks).toEqual([]); expect(r.metric_status.disks!.state).toBe('live') })
  it('sends the login only to the addresses in the settings', () => {
    const e = (o = {}) => loadEnv('.', { NVR_HOST: '192.168.88.100', NVR_USERNAME: 'homenoc', NVR_PASSWORD: 'x', ...o })
    expect(e().hikvision('192.168.88.100')).toEqual({ user: 'homenoc', password: 'x' }); expect(e().hikvision('192.168.88.101')).toBeUndefined(); expect(e({ NVR_PASSWORD: '' }).hikvision('192.168.88.100')).toBeUndefined()
    expect(() => e({ NVR_HOST: '8.8.8.8' })).toThrow(/private/)
  })
})
