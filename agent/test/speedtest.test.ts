import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import http from 'node:http'
import { measureSpeed, SpeedJobs, type Measure, type SpeedKind, type SpeedUpdate } from '../src/speedtest.js'

/** A stand-in for the test server that sends and accepts data at a known, limited rate. */
const RATE = 4_000_000 // bytes per second in total; each of the 4 connections gets a quarter
let base = '', refuse = false, dropUploadsAt = Infinity
const srv = http.createServer((q, s) => {
  if (refuse) { q.resume(); return s.writeHead(429, { 'retry-after': '3560' }).end() }
  const from = performance.now(), due = () => ((performance.now() - from) * RATE) / 4000
  if (q.url!.startsWith('/__up')) {
    if (from > dropUploadsAt) return void q.pause()
    let n = 0
    return void q.on('data', (c) => { n += c.length; const wait = ((n - due()) * 4000) / RATE; if (wait > 5) { q.pause(); setTimeout(() => q.resume(), wait) } }).on('end', () => { if (performance.now() < dropUploadsAt) s.end() }).on('error', () => {})
  }
  const total = Number(new URL(q.url!, 'http://x').searchParams.get('bytes')); let sent = 0; s.writeHead(200, { 'content-length': total, colo: 'HKG' })
  if (!total) return void s.end()
  const t = setInterval(() => { const n = Math.min(total - sent, Math.floor(due()) - sent); if (n > 0) { s.write(Buffer.alloc(n)); sent += n } if (sent >= total) { clearInterval(t); s.end() } }, 10); s.on('close', () => clearInterval(t))
})
beforeAll(async () => { await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${(srv.address() as any).port}` }); afterAll(() => { srv.closeAllConnections(); srv.close() })
const quick = { seconds: 3, warmup: 1, streams: 4, maxBytes: 1e9, grace: 1 }, near = (bps: number) => { expect(bps).toBeGreaterThan(RATE * 8 * 0.8); expect(bps).toBeLessThan(RATE * 8 * 1.2) }

describe('speed measurement', () => {
  it('measures a line of known speed and reports each phase', async () => {
    refuse = false; const seen: SpeedUpdate[] = [], r = await measureSpeed((u) => { seen.push(u) }, { ...quick, base })
    near(r.download_bps); near(r.upload_bps)
    expect(r.latency_ms).toBeGreaterThan(0); expect(r.latency_ms).toBeLessThan(50); expect(r.server).toBe('Cloudflare HKG'); expect(r.bytes_used).toBeGreaterThan(1e6)
    expect(seen.map((s) => s.phase)).toEqual(['latency', 'download', 'upload']); expect(seen[2]!.download_bps).toBe(r.download_bps)
  }, 15000)
  it('stops at the data limit', async () => {
    const r = await measureSpeed(() => {}, { ...quick, base, maxBytes: 2e6 }); expect(r.bytes_used).toBeLessThan(6e6)
  }, 15000)
  it('fails instead of reporting a number when the server refuses or is unreachable', async () => {
    refuse = true; await expect(measureSpeed(() => {}, { ...quick, base })).rejects.toThrow(/429.*in 60 minutes/); refuse = false
    await expect(measureSpeed(() => {}, { ...quick, base: 'http://127.0.0.1:1' })).rejects.toThrow(/reach/)
  }, 15000)
})
describe('a line that drops', () => {
  it('fails instead of reporting the speed from before the upload stalled', async () => {
    const p = measureSpeed((u) => { if (u.phase === 'upload') dropUploadsAt = performance.now() + 1300 }, { ...quick, seconds: 4, base })
    await expect(p).rejects.toThrow(/stopped responding/); dropUploadsAt = Infinity
  }, 15000)
})
describe('speed test requests', () => {
  const result = { download_bps: 5, upload_bps: 4, latency_ms: 3, jitter_ms: 1, bytes_used: 2 }
  const cloud = (ids: string[], kind: SpeedKind = 'international') => ({ next: vi.fn(async () => (ids.length ? { id: ids.shift()!, kind } : null)), update: vi.fn(async (_: string, _u: SpeedUpdate) => true) })
  const both = (m: Measure) => ({ international: m, local: m })
  it('runs one at a time and sends the result', async () => {
    const c = cloud(['a']); let go!: () => void; const wait = new Promise<void>((ok) => { go = ok })
    const j = new SpeedJobs(c, both(async () => { await wait; return result })), first = j.poll(0); await j.poll(1); expect(c.next).toHaveBeenCalledTimes(1)
    go(); await first; expect(c.update.mock.calls.at(-1)).toEqual(['a', { status: 'done', ...result }])
  })
  it('reports a failure in words', async () => {
    const c = cloud(['a']); await new SpeedJobs(c, both(async () => { throw new Error('no route') })).poll(0)
    expect(c.update.mock.calls.at(-1)![1]).toMatchObject({ status: 'failed', error: 'no route' })
  })
  it('refuses to be run back to back, whatever the cloud asks', async () => {
    const c = cloud(['a', 'b', 'c']), m = vi.fn(async () => result), j = new SpeedJobs(c, both(m))
    await j.poll(0); await j.poll(5_000); expect(m).toHaveBeenCalledTimes(1); expect(c.update.mock.calls.at(-1)).toEqual(['b', { status: 'failed', error: expect.stringMatching(/minute/) }])
    await j.poll(120_000); expect(m).toHaveBeenCalledTimes(2)
  })
  it('runs the kind that was asked for, and lets the other kind follow at once', async () => {
    const intl = vi.fn(async () => result), local = vi.fn(async () => result), jobs = [{ id: 'a', kind: 'local' as const }, { id: 'b', kind: 'international' as const }]
    const j = new SpeedJobs({ next: async () => jobs.shift() ?? null, update: async () => true }, { international: intl, local })
    await j.poll(0); expect([intl.mock.calls.length, local.mock.calls.length]).toEqual([0, 1]); await j.poll(20_000); expect([intl.mock.calls.length, local.mock.calls.length]).toEqual([1, 1])
  })
  it('keeps its own hourly limit, so the cloud cannot use up the line', async () => {
    const m = vi.fn(async () => result), c = { next: async () => ({ id: 'x', kind: 'international' as const }), update: vi.fn(async (_: string, _u: SpeedUpdate) => true) }, j = new SpeedJobs(c, both(m))
    for (let i = 0; i < 30; i++) await j.poll(i * 61_000)
    expect(m).toHaveBeenCalledTimes(10); expect(c.update.mock.calls.at(-1)![1]).toMatchObject({ status: 'failed', error: expect.stringMatching(/hour/) })
    await j.poll(3_700_000); expect(m).toHaveBeenCalledTimes(11)
  })
  it('retries the final result when the connection is still recovering', async () => {
    const c = cloud(['a']); c.update.mockRejectedValueOnce(new Error('offline')); await new SpeedJobs(c, both(async () => result), 1).poll(0); expect(c.update).toHaveBeenCalledTimes(2)
  })
})
