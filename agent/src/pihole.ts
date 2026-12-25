import { Resolver } from 'node:dns/promises'
import http from 'node:http'
import type { PiholeCreds } from './env.js'
import { errText } from './log.js'
import type { Facts, MetricState, Reading } from './types.js'

/** The complete set of pages this client reads. They hold totals only: never which websites were visited, or by whom. */
const PAGES = {
  summary: '/api/stats/summary', blocking: '/api/dns/blocking', messages: '/api/info/messages/count',
  system: '/api/info/system', sensors: '/api/info/sensors',
} as const
type PageName = keyof typeof PAGES
/** A value the Pi-hole did not give, or that makes no sense, is left out. */
export interface PiholeTotals {
  queries?: number; blocked?: number; percent?: number; clients?: number; domains?: number; lists_updated?: number
  blocking?: 'enabled' | 'disabled' | 'failed' | 'unknown'; /** Set while blocking is paused for a while. */ resumes_in_s?: number; messages?: number
}
class PiholeError extends Error { constructor(message: string, readonly refused = false) { super(message) } }

/** Pi-hole slows down everyone's sign-in after wrong passwords, so a refused one is not repeated for a while. */
const RETRY_AFTER_MS = 600_000
const REFUSED = 'The Pi-hole refused the app password. Save a new one with set-pihole-password.ps1 and send the settings to the agent again.'
const sessions = new Map<string, string | null>(), refusedAt = new Map<string, number>()
/** For tests: forget sign-ins and refusals. */
export const forgetPihole = () => { sessions.clear(); refusedAt.clear() }

function request(host: string, path: string, opt: { sid?: string | null; body?: string } = {}): Promise<{ status: number; json: unknown }> {
  const [name, port] = host.split(':')
  return new Promise((resolve, reject) => {
    const fail = (why: string) => reject(new PiholeError(why))
    const req = http.request({
      host: name, port: Number(port) || 80, path, method: opt.body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(8000),
      headers: { ...(opt.sid && { 'x-ftl-sid': opt.sid }), ...(opt.body !== undefined && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(opt.body) }) },
    }, (res) => {
      const chunks: Buffer[] = []; let size = 0
      const cut = () => { if (!res.complete) fail('The Pi-hole closed the connection before finishing its reply') }
      res.on('error', cut); res.on('close', cut)
      res.on('data', (d: Buffer) => { size += d.length; if (size > 1e6) req.destroy(new Error('response too large')); else chunks.push(d) })
      res.on('end', () => { let json: unknown; try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* judged by the caller */ } resolve({ status: res.statusCode ?? 0, json }) })
    })
    req.on('error', (e: NodeJS.ErrnoException) => fail(e.name === 'AbortError' || e.name === 'TimeoutError' ? 'The Pi-hole did not answer in time' : `Cannot connect to the Pi-hole: ${e.code ?? e.message}`))
    req.end(opt.body)
  })
}

type Obj = Record<string, unknown>
const at = (v: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Obj)[k] : undefined), v)
const num = (v: unknown, max: number, min = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined)
const whole = (v: unknown, max = 1e12) => { const n = num(v, max); return n === undefined ? undefined : Math.round(n) }
const tenth = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 10) / 10)
const known = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

async function signIn(host: string, creds: PiholeCreds): Promise<string | null> {
  const r = await request(host, '/api/auth', { body: JSON.stringify({ password: creds.password }) })
  if (r.status === 429) throw new PiholeError('The Pi-hole reports too many sign-ins. The agent tries again at the next check.')
  if (r.status === 401 || at(r.json, 'session', 'valid') === false) throw new PiholeError(REFUSED, true)
  if (r.status !== 200 || at(r.json, 'session', 'valid') !== true) throw new PiholeError(`Unexpected reply (HTTP ${r.status}). HomeNOC needs Pi-hole version 6 or later.`)
  const sid = at(r.json, 'session', 'sid')
  return typeof sid === 'string' && /^[\x21-\x7e]{1,200}$/.test(sid) ? sid : null // null: this Pi-hole has no password
}
async function readPage(host: string, creds: PiholeCreds, path: string): Promise<unknown> {
  for (let retried = false; ; retried = true) {
    if (!sessions.has(host)) sessions.set(host, await signIn(host, creds))
    const r = await request(host, path, { sid: sessions.get(host) })
    if (r.status === 401) { sessions.delete(host); if (!retried) continue; throw new PiholeError('The Pi-hole does not let this password read its totals') }
    if (r.status !== 200 || !r.json || typeof r.json !== 'object') throw new PiholeError(`The Pi-hole sent a reply that could not be read (HTTP ${r.status})`)
    return r.json
  }
}

/** Whether the Pi-hole answers names at all. It knows its own name, so this works without internet too. */
export async function answersNames(host: string): Promise<boolean> {
  const r = new Resolver({ timeout: 2000, tries: 2 })
  r.setServers([host])
  try { return (await r.resolve4('pi.hole')).length > 0 } catch (e) {
    // "No such name" is still an answer.
    return ['ENOTFOUND', 'ENODATA'].includes((e as NodeJS.ErrnoException).code ?? '')
  }
}

export async function readPihole(host: string, creds: PiholeCreds, now = Date.now(), lookup = () => answersNames(host)): Promise<Reading> {
  const source = 'pihole-api', live: MetricState = { state: 'live', source }, page: Partial<Record<PageName, unknown>> = {}, why: Partial<Record<PageName, string>> = {}
  const dnsOk = lookup()
  const last = refusedAt.get(host)
  let answered = false
  if (last !== undefined && now - last < RETRY_AFTER_MS) for (const p of Object.keys(PAGES) as PageName[]) why[p] = REFUSED // Not asked, so this is no sign of life.
  // One after the other, so that they share one sign-in.
  else for (const p of Object.keys(PAGES) as PageName[]) {
    try { page[p] = await readPage(host, creds, PAGES[p]); answered = true; refusedAt.delete(host) } catch (e) {
      why[p] = errText(e)
      const refused = e instanceof PiholeError && e.refused
      if (refused) { refusedAt.set(host, now); answered = true } else if (answered) continue
      // The other pages will not work either.
      for (const rest of Object.keys(PAGES) as PageName[]) why[rest] ??= why[p]
      break
    }
  }
  const dns_ok = await dnsOk
  const b = at(page.blocking, 'blocking'), blocking = (['enabled', 'disabled', 'failed', 'unknown'] as const).find((x) => x === b)
  const pihole: PiholeTotals = known({
    queries: whole(at(page.summary, 'queries', 'total')), blocked: whole(at(page.summary, 'queries', 'blocked')), percent: tenth(num(at(page.summary, 'queries', 'percent_blocked'), 100)),
    clients: whole(at(page.summary, 'clients', 'active')), domains: whole(at(page.summary, 'gravity', 'domains_being_blocked')), lists_updated: whole(at(page.summary, 'gravity', 'last_update')) || undefined,
    blocking, resumes_in_s: blocking === 'disabled' ? whole(at(page.blocking, 'timer')) : undefined, messages: whole(at(page.messages, 'count')),
  })
  const ram = at(page.system, 'system', 'memory', 'ram'), total = whole(at(ram, 'total')), free = whole(at(ram, 'available')), mem = !!total && free !== undefined && free <= total
  const t = num(at(page.sensors, 'sensors', 'cpu_temp'), 1000, -100), unit = at(page.sensors, 'sensors', 'unit')
  const facts: Facts = known({
    uptime_s: whole(at(page.system, 'system', 'uptime')), cpu_pct: tenth(num(at(page.system, 'system', 'cpu', '%cpu'), 100)),
    mem_total_bytes: mem ? total * 1024 : undefined, mem_used_bytes: mem ? (total - free) * 1024 : undefined,
    temperature_c: tenth(t === undefined ? undefined : unit === 'F' ? ((t - 32) * 5) / 9 : unit === 'K' ? t - 273.15 : t),
  })
  const state = (ok: boolean, p: PageName): MetricState => (ok ? live : { state: 'unavailable', source, reason: why[p] ?? 'The Pi-hole did not report it' })
  return {
    source, interfaces: [], facts, ...(!answered && !dns_ok && { silent: true }),
    metric_status: {
      pihole: state(page.summary !== undefined && page.blocking !== undefined, page.summary === undefined ? 'summary' : 'blocking'), dns: live,
      cpu: state(facts.cpu_pct !== undefined, 'system'), memory: state(mem, 'system'), uptime: state(facts.uptime_s !== undefined, 'system'), temperature: state(facts.temperature_c !== undefined, 'sensors'),
    },
    details: { dns_ok, ...(page.summary !== undefined && page.blocking !== undefined && { pihole }) },
  }
}
