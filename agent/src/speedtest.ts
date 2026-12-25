import http from 'node:http'
import https from 'node:https'
import { errText, log } from './log.js'

/** Cloudflare's public speed test, as documented at github.com/cloudflare/speedtest. The cloud cannot change this address. */
const HOST = 'https://speed.cloudflare.com'
export interface SpeedResult { download_bps: number; upload_bps: number; latency_ms: number; jitter_ms: number; bytes_used: number; server?: string }
export interface SpeedUpdate extends Partial<SpeedResult> { status?: 'running' | 'done' | 'failed'; phase?: 'latency' | 'download' | 'upload'; error?: string }
export type SpeedKind = 'international' | 'local'
export type Measure = (report: (u: SpeedUpdate) => unknown) => Promise<SpeedResult>

// Cloudflare limits how much one address may request in an hour, whether or not it is all read. Pieces of 5 MB ask for little
// more than the line can carry, so ordinary use stays clear of that limit.
const DEFAULTS = { base: HOST, seconds: 8, warmup: 2, streams: 6, maxBytes: 300e6, requestBytes: 5e6, grace: 6 }
type Options = typeof DEFAULTS
interface Moved { bps: number; bytes: number }
class Refused extends Error {}
const refusal = (r: http.IncomingMessage) => {
  if (r.statusCode !== 429) return new Refused(`The test server answered with an error (${r.statusCode})`)
  const minutes = Math.ceil(Number(r.headers['retry-after']) / 60)
  return new Refused(`Cloudflare limits how many tests one address may run (429). Try again ${minutes > 0 && minutes <= 1440 ? `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : 'later'}.`)
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2 }
const round1 = (n: number) => Math.round(n * 10) / 10

export async function measureSpeed(report: (u: SpeedUpdate) => unknown, options: Partial<Options> = {}): Promise<SpeedResult> {
  const o = { ...DEFAULTS, ...options }, lib = o.base.startsWith('https:') ? https : http
  await report({ phase: 'latency' })
  const ping = await latency(lib, o)
  await report({ phase: 'download', ...ping })
  const down = await download(lib, o)
  await report({ phase: 'upload', ...ping, download_bps: down.bps })
  const up = await upload(lib, o)
  return { ...ping, download_bps: down.bps, upload_bps: up.bps, bytes_used: down.bytes + up.bytes }
}

/** Median time to first byte of empty requests on one open connection, before the line is loaded. */
async function latency(lib: typeof http | typeof https, o: Options) {
  const agent = new lib.Agent({ keepAlive: true, maxSockets: 1 }), times: number[] = []
  let server: string | undefined
  try {
    for (let i = 0; i < 11; i++) {
      const ms = await new Promise<number>((ok, no) => {
        const t = performance.now()
        const q = lib.get(`${o.base}/__down?bytes=0`, { agent }, (r) => {
          const took = performance.now() - t, colo = r.headers['cf-meta-colo'] ?? r.headers.colo
          if (typeof colo === 'string' && /^[A-Z]{3}$/.test(colo)) server = `Cloudflare ${colo}`
          r.on('error', no).on('end', () => (r.statusCode === 200 ? ok(took) : no(refusal(r)))).resume()
        })
        // A limit on the whole exchange: an idle timeout would let a trickling answer hold the agent forever.
        const limit = setTimeout(() => q.destroy(new Error('no answer in 5 seconds')), 5000)
        q.on('error', no).on('close', () => clearTimeout(limit))
      })
      if (i) times.push(ms) // the first one also opens the connection
    }
  } catch (e) { throw e instanceof Refused ? e : new Error(`Cannot reach the test server: ${errText(e)}`) } finally { agent.destroy() }
  const jitter = times.slice(1).reduce((a, t, i) => a + Math.abs(t - times[i]!), 0) / (times.length - 1)
  return { latency_ms: round1(median(times)), jitter_ms: round1(jitter), server }
}

const failed = (way: string, e: unknown) => (e instanceof Refused ? e : new Error(`The ${way} test was interrupted: ${errText(e)}`))

/** Reads data over several connections for a fixed time, and counts only what arrived after the line reached full speed. */
function download(lib: typeof http | typeof https, o: Options): Promise<Moved> {
  return new Promise((ok, no) => {
    const agent = new lib.Agent({ keepAlive: true, maxSockets: o.streams }), open = new Set<http.ClientRequest>(), t0 = performance.now()
    let bytes = 0, over = false, failures = 0, mark: { t: number; bytes: number } | undefined
    const finish = (e?: Error) => {
      if (over) return
      over = true; clearTimeout(timer)
      const t = performance.now(), n = mark ? bytes - mark.bytes : 0
      for (const q of open) q.destroy()
      agent.destroy()
      if (e) no(e); else if (n <= 0 || t - mark!.t < 250) no(new Error('Too little data arrived during the download test')); else ok({ bps: Math.round((n * 8000) / (t - mark!.t)), bytes })
    }
    const timer = setTimeout(finish, o.seconds * 1000)
    const count = (n: number) => {
      if (over) return
      bytes += n
      const t = performance.now()
      if (!mark && (t - t0 >= o.warmup * 1000 || bytes >= o.maxBytes / 3)) mark = { t, bytes }
      if (bytes >= o.maxBytes) finish()
    }
    const next = () => {
      if (over) return
      let closed = false
      const again = (e?: Error) => {
        if (closed) return
        closed = true; open.delete(q)
        if (over) return
        if (e && (e instanceof Refused || ++failures > 3)) return finish(failed('download', e))
        if (e) setTimeout(next, 200); else next()
      }
      const q = lib.get(`${o.base}/__down?bytes=${o.requestBytes}`, { agent }, (r) => {
        if (r.statusCode !== 200) { r.on('error', () => {}).resume(); return again(refusal(r)) }
        r.on('data', (c: Buffer) => count(c.length)).on('end', () => again()).on('error', again)
      })
      open.add(q); q.on('error', again)
    }
    for (let i = 0; i < o.streams; i++) next()
  })
}

/**
 * Sends requests over several connections and counts one only when the server confirms it. Bytes handed to Windows are not
 * proof: it buffers megabytes, which made a slow line look twice as fast. Each request is spread evenly over the time it took,
 * so requests that cross the edge of the measured window count in part.
 */
async function upload(lib: typeof http | typeof https, o: Options): Promise<Moved> {
  const agent = new lib.Agent({ keepAlive: true, maxSockets: o.streams }), open = new Set<http.ClientRequest>(), done: { from: number; to: number; n: number }[] = []
  const data = Buffer.alloc(Math.min(o.requestBytes, 8e6), 'homenoc'), t0 = performance.now(), end = t0 + o.seconds * 1000
  let started = 0, failures = 0, broken: unknown
  const post = (n: number) => new Promise<void>((ok, no) => {
    const q = lib.request(`${o.base}/__up`, { agent, method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': n } }, (r) => {
      r.on('error', no).on('end', () => (r.statusCode === 200 ? ok() : no(refusal(r)))).resume()
    })
    open.add(q); q.on('error', no).on('close', () => { open.delete(q); no(new Error('connection closed')) }).end(data.subarray(0, n))
  })
  const stream = async () => {
    let n = Math.min(32_000, data.length)
    while (!broken && performance.now() < end && started < o.maxBytes) {
      const from = performance.now(); started += n
      try {
        await post(n)
        const to = performance.now(); done.push({ from, to, n })
        if (to - from < 500) n = Math.min(n * 2, data.length) // about half a second each: long enough to fill the line
      } catch (e) {
        if (e instanceof Refused || ++failures > 3) { broken ??= e; for (const q of open) q.destroy() } else await new Promise((ok) => setTimeout(ok, 200))
      }
    }
  }
  // Requests under way at the end get a few seconds to be confirmed.
  const grace = setTimeout(() => { broken ??= 'time is up'; for (const q of open) q.destroy() }, (o.seconds + o.grace) * 1000)
  await Promise.all(Array.from({ length: o.streams }, stream))
  clearTimeout(grace); agent.destroy()
  if (broken && broken !== 'time is up') throw failed('upload', broken)
  if (!done.length) throw new Error('No upload was confirmed by the test server')
  // On a very fast line the data limit ends the test early, so the window ends when the last confirmed request did.
  const last = Math.min(end, Math.max(...done.map((d) => d.to))), first = Math.min(t0 + o.warmup * 1000, t0 + (last - t0) / 3)
  // Confirmations that ended long before the test did mean the line dropped. The speed from before that is not the result.
  if (started < o.maxBytes && end - last > 2 * Math.max(...done.map((d) => d.to - d.from))) throw failed('upload', new Error('the line stopped responding'))
  const n = done.reduce((a, d) => a + (d.n * Math.max(0, Math.min(d.to, last) - Math.max(d.from, first))) / (d.to - d.from), 0)
  if (n <= 0) throw new Error('No upload was confirmed by the test server')
  return { bps: Math.round((n * 8000) / (last - first)), bytes: started }
}

/** Made-up values for demo networks, labelled as such. */
export const simulatedSpeed: Measure = async (report) => {
  const wait = () => new Promise((ok) => setTimeout(ok, 2500)), vary = (n: number) => Math.round(n * (0.9 + Math.random() * 0.2)), ping = { latency_ms: vary(24), jitter_ms: 2, server: 'Simulated' }, down = vary(94e6)
  await report({ phase: 'latency' }); await wait(); await report({ phase: 'download', ...ping }); await wait(); await report({ phase: 'upload', ...ping, download_bps: down }); await wait()
  return { ...ping, download_bps: down, upload_bps: vary(41e6), bytes_used: 0 }
}

interface SpeedCloud { next: () => Promise<{ id: string; kind: SpeedKind } | null>; update: (test: string, u: SpeedUpdate) => Promise<unknown> }
const GAP_MS = 60_000, HOUR_MS = 3_600_000, PER_HOUR = 10
/** Asks the cloud for a requested test and runs it. One at a time, and never the same kind back to back. */
export class SpeedJobs {
  private busy = false
  private starts: { t: number; kind: SpeedKind }[] = []
  private complaint?: string
  constructor(private cloud: SpeedCloud, private measures: Record<SpeedKind, Measure>, private retryMs = 5000) {}
  async poll(now = performance.now()) {
    if (this.busy) return
    this.busy = true
    try {
      const job = await this.cloud.next(); this.complaint = undefined
      if (!job) return
      const { id, kind } = job, measure = kind === 'local' ? this.measures.local : this.measures.international
      // The database has limits too, but this PC does not rely on the cloud to protect its line.
      this.starts = this.starts.filter((s) => now - s.t < HOUR_MS)
      const no = now - (this.starts.findLast((s) => s.kind === kind)?.t ?? -Infinity) < GAP_MS ? 'This test ran less than a minute ago. Wait a minute and try again.' : this.starts.length >= PER_HOUR ? 'This agent already ran 10 speed tests in the last hour. Try again later.' : undefined
      if (no) return void await this.cloud.update(id, { status: 'failed', error: no })
      this.starts.push({ t: now, kind }); log.info(`Speed test started (${kind})`)
      let end: SpeedUpdate
      try {
        // A lost progress message is harmless; only the result matters.
        end = { status: 'done', ...await measure((u) => this.cloud.update(id, { status: 'running', ...u }).catch(() => {})) }
        log.info(`Speed test finished: ${(end.download_bps! / 1e6).toFixed(1)} Mbps down, ${(end.upload_bps! / 1e6).toFixed(1)} Mbps up`)
      } catch (e) { end = { status: 'failed', error: errText(e).slice(0, 300) }; log.warn(`Speed test failed: ${end.error}`) }
      await this.save(id, end)
    } catch (e) {
      const m = errText(e)
      if (m !== this.complaint) log.warn(`Speed test requests are not available: ${m}`)
      this.complaint = m
    } finally { this.busy = false }
  }
  private async save(id: string, u: SpeedUpdate) {
    for (let i = 0; ; i++) try { return await this.cloud.update(id, u) } catch (e) { if (i >= 4) throw e; await new Promise((ok) => setTimeout(ok, this.retryMs)) }
  }
}
