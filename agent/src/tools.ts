import http from 'node:http'
import https from 'node:https'
import { lookup, Resolver } from 'node:dns/promises'
import { isIP, isIPv4 } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { errText, log } from './log.js'
import { mean, parseHop, ping, pingText, replyTimes, type Hop } from './ping.js'

export type ToolName = 'ping' | 'trace' | 'dns' | 'website' | 'public_ip'
export interface ToolJob { id: string; tool: ToolName; target: string | null }
export interface ToolUpdate { status: 'running' | 'done' | 'failed'; result?: object; error?: string }
type Run = (target: string, report: (partial: object) => unknown) => Promise<object>

/** The database checks this too, but this computer does not rely on the cloud for what it puts in a command. */
export const isTarget = (t: unknown): t is string => typeof t === 'string' && (isIPv4(t) || (t.length <= 253 && !t.includes('\n') && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(t)))
/** Why an address may not be contacted. A name can lead to any address, so this is asked after the lookup. */
export function refuse(ip: string): string | undefined {
  if (ip === '0.0.0.0') return 'Your home DNS blocks this name: it answers 0.0.0.0. Allow it in Pi-hole if you need it.'
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return !isIPv4(ip) || a === 0 || a === 127 || a >= 224 || (a === 169 && b === 254) ? `The address ${ip} cannot be tested from here.` : undefined
}
/** The system's own lookup hides why it failed (Windows treats a blocked name as an error), so the DNS server is then asked directly. */
export async function addressOf(target: string, find = async (n: string) => (await lookup(n, { family: 4 })).address, again = (n: string) => answer(n)): Promise<string> {
  let ip = target
  if (!isIPv4(target)) try { ip = await find(target) } catch {
    const a = await again(target)
    if (!a.addresses[0]) throw new Error(nothing(a) ? `No address was found for ${target}. Check the spelling, or use DNS lookup to see whether Pi-hole blocks it.` : `The name ${target} could not be looked up. The home DNS did not answer.`)
    ip = a.addresses[0]
  }
  const no = refuse(ip); if (no) throw new Error(no)
  return ip
}
const resolver = (servers?: string[]) => { const r = new Resolver({ timeout: 2000, tries: 2 }); if (servers) r.setServers(servers); return r }
async function nameOf(ip: string): Promise<string | undefined> {
  try { return (await new Resolver({ timeout: 1000, tries: 1 }).reverse(ip))[0]?.slice(0, 100) } catch { return undefined }
}

const COUNT = 4
const runPing: Run = async (target) => {
  const ip = await addressOf(target), times = replyTimes(await pingText(ip, COUNT, 2000)).slice(0, COUNT)
  return { ip, sent: COUNT, received: times.length, times, min: times.length ? Math.min(...times) : null, avg: mean(times), max: times.length ? Math.max(...times) : null }
}

export interface TraceHop { n: number; ip: string | null; ms: number | null; name?: string }
export interface TraceIo { probe: (ip: string, ttl: number) => Promise<Hop | null>; time: (ip: string) => Promise<number | null>; name: (ip: string) => Promise<string | undefined> }
const realTrace: TraceIo = {
  probe: async (ip, ttl) => parseHop(await pingText(ip, 1, 1000, ttl)) ?? parseHop(await pingText(ip, 1, 1000, ttl)),
  time: async (ip) => (await ping(ip, 2)).latency_ms, name: nameOf,
}
const MAX_HOPS = 30, STEP = 5
/** Sends pings that may pass 1, 2, 3 ... routers, and notes which router stops each one. Its time is then measured by pinging that router itself. */
export async function trace(ip: string, report: (hops: TraceHop[]) => unknown, io: TraceIo = realTrace): Promise<{ ip: string; reached: boolean; refused?: true; hops: TraceHop[] }> {
  const hops: TraceHop[] = []; let end: Hop['kind'] | undefined
  for (let first = 1; first <= MAX_HOPS && !end; first += STEP) {
    const found = await Promise.all(Array.from({ length: STEP }, (_, i) => io.probe(ip, first + i))), stop = found.findIndex((h) => h && h.kind !== 'hop'), last = stop < 0 ? STEP : stop + 1
    if (stop >= 0) end = found[stop]!.kind
    hops.push(...await Promise.all(found.slice(0, last).map(async (h, i): Promise<TraceHop> => {
      if (!h) return { n: first + i, ip: null, ms: null }
      const [ms, name] = await Promise.all([io.time(h.ip), io.name(h.ip)])
      return { n: first + i, ip: h.ip, ms, ...(name && { name }) }
    })))
    await report(hops)
  }
  if (!end) hops.splice(hops.findLastIndex((h) => h.ip) + 1)
  return { ip, reached: end === 'target', ...(end === 'refused' && { refused: true as const }), hops }
}

/** Cloudflare's plain page that repeats the address a visitor comes from. Reached by number, so it works while DNS does not. */
export async function publicIp(get: typeof fetch = fetch, name = nameOf): Promise<object> {
  let text = ''
  try { const r = await get('https://1.1.1.1/cdn-cgi/trace', { signal: AbortSignal.timeout(10_000), redirect: 'error' }); if (r.ok) text = (await r.text()).slice(0, 2000) } catch { /* reported below */ }
  const v = (k: string) => new RegExp(`^${k}=(.+)$`, 'm').exec(text)?.[1]?.trim(), ip = v('ip')
  if (!ip || !isIP(ip)) throw new Error('The public address could not be read. The internet may be down.')
  const host = await name(ip), country = v('loc'), near = v('colo')
  return { ip, ...(country && /^[A-Z0-9]{2}$/.test(country) && { country }), ...(near && /^[A-Z]{3}$/.test(near) && { near }), ...(host && { name: host }) }
}

export interface Answer { addresses: string[]; ms: number; code?: string }
export type Verdict = 'ok' | 'blocked' | 'missing' | 'home_down' | 'no_answer'
const nothing = (a: Answer) => ['ENOTFOUND', 'ENODATA'].includes(a.code ?? '')
/** Names used only inside a home. Nobody outside can answer them, and nobody outside needs to hear them. */
export const isHomeName = (n: string) => /\.(home\.arpa|local|lan|internal|home)$/i.test(n)
export function verdict(home: Answer, outside?: Answer): Verdict {
  const zero = home.addresses.length > 0 && home.addresses.every((x) => x === '0.0.0.0')
  if (home.addresses.length && !zero) return 'ok'
  if (zero || (nothing(home) && outside?.addresses.length)) return 'blocked'
  if (nothing(home)) return 'missing'
  return !outside || outside.addresses.length || nothing(outside) ? 'home_down' : 'no_answer'
}
async function answer(name: string, servers?: string[]): Promise<Answer> {
  const from = performance.now(), ms = () => Math.round((performance.now() - from) * 10) / 10
  try { return { addresses: (await resolver(servers).resolve4(name)).slice(0, 8), ms: ms() } } catch (e) { return { addresses: [], ms: ms(), code: (e as NodeJS.ErrnoException).code ?? 'ERROR' } }
}
/** Asks the home DNS and Cloudflare for the same name, which shows whether the home blocks it. */
const runDns = (pihole?: string): Run => async (target) => {
  if (isIPv4(target)) return { reverse: await nameOf(target) ?? null }
  const [home, outside] = await Promise.all([answer(target, pihole ? [pihole] : undefined), isHomeName(target) ? undefined : answer(target, ['1.1.1.1'])])
  return { home, ...(outside && { outside }), via: pihole ? 'pihole' : 'system', verdict: verdict(home, outside) }
}

export interface Site { up: boolean; ip: string; status?: number; ms?: number; secure?: boolean; trusted?: boolean; expires?: string; why?: string }
const WHY: Record<string, string> = { ECONNREFUSED: 'The connection was refused.', ETIMEDOUT: 'There was no answer in time.', ECONNRESET: 'The connection was cut off.', EHOSTUNREACH: 'The address cannot be reached.', ENETUNREACH: 'There is no route to the address.' }
/** Asks for the front page and reads only how it answers. The certificate is judged, not required, because equipment at home often signs its own. */
function visit(host: string, ip: string, port: number, secure: boolean): Promise<Site> {
  return new Promise((resolve, reject) => {
    const from = performance.now()
    const q = (secure ? https : http).request({ host: ip, port, method: 'GET', path: '/', agent: false, headers: { host, 'user-agent': 'HomeNOC', accept: '*/*' }, signal: AbortSignal.timeout(10_000), ...(secure && { rejectUnauthorized: false, ...(!isIPv4(host) && { servername: host }) }) }, (r) => {
      const s = r.socket as TLSSocket, until = secure ? Date.parse(s.getPeerCertificate().valid_to) : NaN
      resolve({ up: true, ip, status: r.statusCode!, ms: Math.round(performance.now() - from), secure, ...(secure && { trusted: s.authorized, ...(!isNaN(until) && { expires: new Date(until).toISOString() }) }) })
      r.destroy()
    })
    // Without this, such an answer ends the request with neither a response nor an error.
    q.on('upgrade', (_, s) => { s.destroy(); resolve({ up: true, ip, status: 101, ms: Math.round(performance.now() - from), secure }) })
    q.on('error', (e: NodeJS.ErrnoException) => reject(e.name === 'AbortError' || e.name === 'TimeoutError' ? Object.assign(new Error(), { code: 'ETIMEDOUT' }) : e)); q.end()
  })
}
export async function checkSite(host: string, ip: string, ports = { http: 80, https: 443 }): Promise<Site> {
  try { return await visit(host, ip, ports.https, true) } catch { /* many devices at home offer only the unencrypted page */ }
  try { return await visit(host, ip, ports.http, false) } catch (e) { return { up: false, ip, why: WHY[(e as NodeJS.ErrnoException).code ?? ''] ?? 'It answered in a way that could not be read.' } }
}

export const realTools = (pihole?: string): Record<ToolName, Run> => ({
  ping: runPing, dns: runDns(pihole), website: async (t) => checkSite(t, await addressOf(t)), public_ip: () => publicIp(),
  trace: async (t, report) => { const ip = await addressOf(t); return trace(ip, (hops) => report({ ip, hops })) },
})
/** For the demo network only. The addresses are reserved for examples. */
export const simulatedTools: Record<ToolName, Run> = {
  ping: async () => ({ ip: '203.0.113.8', sent: 4, received: 4, times: [21, 23, 22, 24], min: 21, avg: 22.5, max: 24 }),
  trace: async () => ({ ip: '203.0.113.8', reached: true, hops: [{ n: 1, ip: '192.168.88.1', ms: 0.6 }, { n: 2, ip: null, ms: null }, { n: 3, ip: '203.0.113.8', ms: 22, name: 'target.example' }] }),
  dns: async () => ({ home: { addresses: ['0.0.0.0'], ms: 1 }, outside: { addresses: ['203.0.113.8'], ms: 21 }, via: 'pihole', verdict: 'blocked' }),
  website: async () => ({ up: true, ip: '203.0.113.8', status: 200, ms: 180, secure: true, trusted: true, expires: '2099-01-01T00:00:00.000Z' }), public_ip: async () => ({ ip: '203.0.113.7', country: 'KH' }),
}

/** The database gives up on a run after 2 minutes, so the agent stops waiting before that. */
const HOUR_MS = 3_600_000, PER_HOUR = 60, LIMIT_MS = 100_000
/** Asks the cloud for a requested tool and runs it, one at a time. */
export class ToolJobs {
  private busy = false
  private starts: number[] = []
  private complaint?: string
  constructor(private cloud: { next: () => Promise<ToolJob | null>; update: (run: string, u: ToolUpdate) => Promise<unknown> }, private tools: Record<ToolName, Run>, private retryMs = 3000, private limitMs = LIMIT_MS) {}
  async poll(now = performance.now()) {
    if (this.busy) return
    this.busy = true
    try {
      const job = await this.cloud.next(); this.complaint = undefined
      if (job) await this.save(job.id, await this.run(job, now))
    } catch (e) {
      const m = errText(e)
      if (m !== this.complaint) log.warn(`Tool requests are not available: ${m}`)
      this.complaint = m
    } finally { this.busy = false }
  }
  private async run({ id, tool, target }: ToolJob, now: number): Promise<ToolUpdate> {
    if (!Object.hasOwn(this.tools, tool)) return { status: 'failed', error: 'This agent does not know that tool. Update the agent.' }
    if (tool !== 'public_ip' && !isTarget(target)) return { status: 'failed', error: 'That is not an address this agent can test.' }
    this.starts = this.starts.filter((t) => now - t < HOUR_MS)
    if (this.starts.length >= PER_HOUR) return { status: 'failed', error: `This agent already ran ${PER_HOUR} tools in the last hour. Try again later.` }
    this.starts.push(now)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('This took too long and was stopped.')), this.limitMs) })
    // Progress is sent without waiting for it: a lost message is harmless, and a slow line must not hold up the tool.
    try { return { status: 'done', result: await Promise.race([late, this.tools[tool](target ?? '', (result) => { void this.cloud.update(id, { status: 'running', result }).catch(() => {}) })]) } } catch (e) { return { status: 'failed', error: errText(e).slice(0, 300) } } finally { clearTimeout(timer) }
  }
  private async save(id: string, u: ToolUpdate) {
    for (let i = 0; ; i++) try { return await this.cloud.update(id, u) } catch (e) { if (i >= 4) throw e; await new Promise((ok) => setTimeout(ok, this.retryMs)) }
  }
}
