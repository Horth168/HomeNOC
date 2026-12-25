import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ooklaSpeed } from '../src/ookla.js'
import type { SpeedUpdate } from '../src/speedtest.js'

/** Stand-ins that print what Ookla's tool prints, so no test touches the network or its licence. */
let dir = '', ready = ''
const line = (o: object) => `console.log(${JSON.stringify(JSON.stringify(o))});`
const server = { id: 1, host: 'x.example', name: 'Example Telecom', location: 'Example City', country: 'Exampleland', ip: '203.0.113.9' }
const progress = line({ type: 'testStart', isp: 'My ISP', interface: { macAddr: 'AA:BB:CC:DD:EE:FF', externalIp: '203.0.113.5' }, server }) + line({ type: 'ping', ping: { jitter: 0.4, latency: 4.21, progress: 1 } })
  + line({ type: 'download', download: { bandwidth: 1_000_000, bytes: 5, elapsed: 100, progress: 0.1 } }) + line({ type: 'download', download: { bandwidth: 31_000_000, bytes: 400e6, elapsed: 100, progress: 1 } })
  + line({ type: 'upload', upload: { bandwidth: 2_000_000, bytes: 5, elapsed: 100, progress: 0.1 } })
const result = line({ type: 'result', ping: { jitter: 0.42, latency: 4.26 }, download: { bandwidth: 31_596_250, bytes: 400e6, elapsed: 1 }, upload: { bandwidth: 23_090_000, bytes: 300e6, elapsed: 1 }, isp: 'My ISP', interface: { macAddr: 'AA:BB:CC:DD:EE:FF', externalIp: '203.0.113.5' }, server, result: { url: 'https://www.speedtest.net/result/c/secret' } })
const tool = (name: string, js: string, timeoutMs = 10_000) => { const f = join(dir, `${name}.cjs`); writeFileSync(f, js); return ooklaSpeed({ exe: process.execPath, ready, args: [f], timeoutMs }) }
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'homenoc-ookla-')); ready = join(dir, 'ready'); writeFileSync(ready, '') }); afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('local speed test', () => {
  it('turns the tool output into a result and reports each phase in order', async () => {
    const seen: SpeedUpdate[] = [], r = await tool('ok', progress + result)(async (u) => { seen.push(u) })
    expect(r).toEqual({ download_bps: 252_770_000, upload_bps: 184_720_000, latency_ms: 4.3, jitter_ms: 0.4, bytes_used: 700e6, server: 'Example Telecom, Example City' })
    expect(seen.map((s) => s.phase)).toEqual(['latency', 'download', 'upload']); expect(seen[1]!.latency_ms).toBe(4.2); expect(seen[2]!.download_bps).toBe(248_000_000)
  })
  it('never passes on the public address, MAC address or result link', async () => {
    const seen: SpeedUpdate[] = [], r = await tool('private', progress + result)((u) => { seen.push(u) })
    expect(JSON.stringify([r, seen])).not.toMatch(/203\.0\.113|AA:BB|speedtest\.net|My ISP/)
  })
  it('does not start the tool before its owner has set it up', async () => {
    const m = ooklaSpeed({ exe: process.execPath, ready: join(dir, 'missing') }); await expect(m(() => {})).rejects.toThrow(/setup-local-speedtest\.bat/)
    await expect(ooklaSpeed({ exe: join(dir, 'none.exe'), ready })(() => {})).rejects.toThrow(/setup-local-speedtest\.bat/)
  })
  it('is refused where the tool has no setup', async () => { await expect(ooklaSpeed({ exe: process.execPath, ready, supported: false })(() => {})).rejects.toThrow(/Raspberry Pi/) })
  it('names the setup of the computer it runs on', async () => { await expect(ooklaSpeed({ exe: process.execPath, ready: join(dir, 'missing'), setup: 'Run the Pi setup.' })(() => {})).rejects.toThrow(/not set up\. Run the Pi setup\.$/) })
  it('says so when the licence is not accepted', async () => { await expect(tool('licence', `console.error('Do you accept the license? [type YES to accept]: License not accepted. Exiting.');process.exit(1)`)(() => {})).rejects.toThrow(/licence.*setup-local-speedtest\.bat/) })
  it('fails in words when the tool fails, without addresses', async () => {
    const e = await tool('err', line({ type: 'log', level: 'error', message: 'Cannot open socket to 203.0.113.9: No route to host' }) + 'process.exit(2)')(() => {}).catch((x: Error) => x)
    expect((e as Error).message).toMatch(/No route to host/); expect((e as Error).message).not.toMatch(/203\.0/)
  })
  it('reads errors that the tool writes as JSON to the error stream', async () => {
    const js = ['first', 'No servers found'].map((message) => line({ type: 'log', level: 'error', message }).replace('console.log', 'console.error')).join('')
    await expect(tool('stderr', js + 'process.exitCode=2')(() => {})).rejects.toThrow(/^The local speed test failed: No servers found$/)
  })
  it('keeps every identifier out of the error, also when the output is cut short', async () => {
    const say = async (js: string) => ((await tool('leak', js)(() => {}).catch((x: Error) => x)) as Error).message
    expect(await say(`console.error('Failed AA:BB:CC:DD:EE:FF 2001:db8::1f https://www.speedtest.net/result/c/1');process.exit(1)`)).not.toMatch(/AA:BB|2001:db8|speedtest\.net/)
    expect(await say(`process.stdout.write('{"type":"testStart","isp":"My ISP","interface":{"macAddr":"AA:BB:CC');process.exit(1)`)).toMatch(/without a result/)
  })
  it('does not name the folder when the tool cannot start', async () => {
    const f = join(dir, 'broken.exe'); writeFileSync(f, 'not a program'); const e = (await ooklaSpeed({ exe: f, ready })(() => {}).catch((x: Error) => x)) as Error
    expect(e.message).toMatch(/could not start/); expect(e.message).not.toMatch(/broken|homenoc/)
  })
  it('fails when the output ends without a usable result', async () => {
    await expect(tool('half', progress)(() => {})).rejects.toThrow(/without a result/)
    await expect(tool('zero', line({ type: 'result', ping: { latency: 4, jitter: 1 }, download: { bandwidth: 0, bytes: 0 }, upload: { bandwidth: 5, bytes: 5 }, server }))(() => {})).rejects.toThrow(/without a result/)
  })
  it('asks for the chosen server, so results can be compared', async () => {
    const f = join(dir, 'args.cjs'); writeFileSync(f, `console.error(process.argv.slice(2).join(' '));process.exit(1)`); const run = (server?: string) => ooklaSpeed({ exe: process.execPath, ready, args: [f], server })(() => {})
    await expect(run('10574')).rejects.toThrow(/--server-id=10574/); await expect(run()).rejects.toThrow(/without a result/)
  })
  it('can be started through another command, with every argument kept', async () => {
    const f = join(dir, 'via.cjs'); writeFileSync(f, `console.error(process.argv.slice(2).join(' '));process.exit(1)`)
    await expect(ooklaSpeed({ exe: 'the-tool', via: [process.execPath, f, '--drop'], ready, args: ['--x'], server: '7' })(() => {})).rejects.toThrow(/not set up/) // the tool itself must exist
    await expect(ooklaSpeed({ exe: process.execPath, via: [process.execPath, f, '--drop'], ready, args: ['--x'], server: '7' })(() => {})).rejects.toThrow(/--drop \S.* --x --server-id=7/)
  })
  it('stops a tool that hangs', async () => { await expect(tool('hang', 'setInterval(()=>{},1000)', 400)(() => {})).rejects.toThrow(/too long/) })
})
