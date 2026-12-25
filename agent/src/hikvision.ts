import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'
import type { HikvisionCreds } from './env.js'
import { errText } from './log.js'
import type { MetricState, Reading } from './types.js'

/** The complete set of pages this client can ask for. All of them only read. */
const PAGES = {
  status: '/ISAPI/System/status', info: '/ISAPI/System/deviceInfo', storage: '/ISAPI/ContentMgmt/Storage',
  channels: '/ISAPI/ContentMgmt/InputProxy/channels', working: '/ISAPI/System/workingstatus?format=json',
} as const
type PageName = keyof typeof PAGES
export interface Disk { name: string; status: string; /** Missing when the recorder did not say. */ ok?: boolean; capacity_mb?: number; free_mb?: number }
export interface Channel { no: number; name: string; ip?: string; online?: boolean; recording?: boolean }

export class HikvisionError extends Error { constructor(message: string, readonly kind: 'auth' | 'unreachable' | 'unsupported' | 'forbidden' | 'other') { super(message) } }

/** Recorders lock an account, or this computer, after a few wrong passwords, so a refused login is not repeated for an hour. */
const RETRY_AFTER_MS = 3_600_000
const refusedAt = new Map<string, number>()
const refused = () => new HikvisionError('The recorder refused the login. Check NVR_USERNAME and NVR_PASSWORD in .env, then restart the agent. It tries again by itself after an hour.', 'auth')

const md5 = (s: string) => createHash('md5').update(s).digest('hex')
interface Challenge { realm: string; nonce: string; opaque?: string; count: number }
/** Only Digest is accepted: it proves the password without sending it, and the recorder may not offer https. */
function challenge(header: string): Challenge & { stale: boolean } {
  for (const part of header.split(/\bDigest\s+/i).slice(1)) {
    const f = Object.fromEntries([...part.matchAll(/(\w+)=(?:"([^"]*)"|([^\s",]+))/g)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3] ?? '']))
    if (f.realm !== undefined && f.nonce && (!f.algorithm || /^md5$/i.test(f.algorithm)) && f.qop?.split(',').some((q) => q.trim() === 'auth')) return { realm: f.realm, nonce: f.nonce, opaque: f.opaque, count: 0, stale: /^true$/i.test(f.stale ?? '') }
  }
  throw new HikvisionError('The recorder does not offer Digest sign-in. Turn on digest authentication in its web page.', 'unsupported')
}

function request(host: string, path: string, authorization?: string): Promise<{ status: number; text: string; offer: string }> {
  const [name, port] = host.split(':')
  return new Promise((resolve, reject) => {
    const fail = (why: string) => reject(new HikvisionError(why, 'unreachable'))
    const req = http.request({ host: name, port: Number(port) || 80, path, method: 'GET', headers: authorization ? { authorization } : {}, signal: AbortSignal.timeout(8000) }, (res) => {
      const chunks: Buffer[] = []; let size = 0
      const cut = () => { if (!res.complete) fail('The recorder closed the connection before finishing its reply') }
      res.on('error', cut); res.on('close', cut)
      res.on('data', (d: Buffer) => { size += d.length; if (size > 2e6) req.destroy(new Error('response too large')); else chunks.push(d) })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8'), offer: res.headers['www-authenticate'] ?? '' }))
    })
    req.on('error', (e: NodeJS.ErrnoException) => fail(e.name === 'AbortError' || e.name === 'TimeoutError' ? 'The recorder did not answer in time' : `Cannot connect: ${e.code ?? e.message}`))
    req.end()
  })
}

class Hikvision {
  private c?: Challenge
  private signedIn = false
  constructor(private host: string, private creds: HikvisionCreds, private now: number) {}
  async get(page: PageName): Promise<string> {
    const path = PAGES[page]
    for (let retried = false; ; retried = true) {
      if (!this.c) { const r = await request(this.host, path); if (r.status !== 401) throw new HikvisionError(`Unexpected reply (HTTP ${r.status}); is this a Hikvision recorder?`, 'other'); this.c = challenge(r.offer) }
      const r = await request(this.host, path, this.sign(path, this.c))
      if (r.status === 401) {
        // Anything but a clear "your sign-in expired" counts as a refusal, also a reply without a usable offer.
        let next: ReturnType<typeof challenge> | undefined
        try { next = challenge(r.offer) } catch { /* no usable offer */ }
        if (next && !retried && (next.stale || this.signedIn)) { this.c = next; continue }
        // The password was right a moment ago, so this page is what the user may not see.
        if (this.signedIn) { this.c = undefined; throw new HikvisionError('The recorder user lacks permission for this', 'forbidden') }
        refusedAt.set(this.host, this.now)
        throw refused()
      }
      this.signedIn = true
      if (r.status === 403) throw new HikvisionError('The recorder user lacks permission, or this model does not have it', 'forbidden')
      if (r.status !== 200) throw new HikvisionError(`Not supported by this recorder (HTTP ${r.status})`, 'unsupported')
      return r.text
    }
  }
  private sign(path: string, c: Challenge): string {
    const nc = String(++c.count).padStart(8, '0'), cnonce = randomBytes(8).toString('hex'), { user, password } = this.creds
    const response = md5(`${md5(`${user}:${c.realm}:${password}`)}:${c.nonce}:${nc}:${cnonce}:auth:${md5(`GET:${path}`)}`)
    return `Digest username="${user}", realm="${c.realm}", nonce="${c.nonce}", uri="${path}", algorithm=MD5, qop=auth, nc=${nc}, cnonce="${cnonce}", response="${response}"${c.opaque === undefined ? '' : `, opaque="${c.opaque}"`}`
  }
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** The contents of each <tag>, in one pass over the text, so that a broken reply cannot keep the agent busy. */
function blocks(xml: string, tag: string, most = 256): string[] {
  const out: string[] = [], open = `<${tag}`, close = `</${tag}>`
  for (let i = 0; out.length < most;) {
    const a = xml.indexOf(open, i); if (a < 0) break
    const next = xml[a + open.length]
    if (next === undefined || !/[\s>]/.test(next)) { i = a + open.length; continue }
    const b = xml.indexOf('>', a + open.length), c = b < 0 ? -1 : xml.indexOf(close, b); if (c < 0) break
    out.push(xml.slice(b + 1, c)); i = c + close.length
  }
  return out
}
/** Short, printable and valid Unicode: the database refuses a whole upload over one bad character. */
const clean = (s: string, max: number) => s.replace(/\p{Cc}/gu, '').slice(0, max).toWellFormed()
const text = (xml: string, tag: string, max = 80) => { const t = blocks(xml, tag, 1)[0]?.slice(0, 1000).trim().replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITY[e]!); return (t && clean(t, max)) || undefined }
const num = (xml: string, tag: string) => { const t = text(xml, tag), n = Number(t); return t !== undefined && n >= 0 && n <= 1e10 ? n : undefined }
/** "idle" is a disk that sleeps until it is needed. */
const GOOD = /^(ok|idle|online)$/i
const disk = (kind: string) => (x: string): Disk => {
  const status = text(x, 'status', 40)
  return { name: text(x, 'hddName', 60) ?? `${kind}${text(x, 'id', 10) ?? ''}`, status: status ?? 'unknown', ...(status && { ok: GOOD.test(status) }), capacity_mb: num(x, 'capacity'), free_mb: num(x, 'freeSpace') }
}

/** Two entries with the same address share one sign-in, so a wrong password is still tried only once. */
const busy = new Map<string, Promise<Reading>>()
export function readHikvision(host: string, creds: HikvisionCreds, now = Date.now()): Promise<Reading> {
  const p = busy.get(host) ?? read(host, creds, now).finally(() => busy.delete(host))
  busy.set(host, p)
  return p
}
async function read(host: string, creds: HikvisionCreds, now: number): Promise<Reading> {
  const last = refusedAt.get(host)
  if (last !== undefined && now - last < RETRY_AFTER_MS) throw refused()
  const nvr = new Hikvision(host, creds, now), page: Partial<Record<PageName, string>> = {}, why: Partial<Record<PageName, string>> = {}
  // One after the other: the sign-in counts its requests.
  for (const p of Object.keys(PAGES) as PageName[]) {
    try { page[p] = await nvr.get(p) } catch (e) {
      if (!(e instanceof HikvisionError) || e.kind === 'auth' || (e.kind !== 'forbidden' && !Object.keys(page).length)) throw e
      why[p] = errText(e)
    }
  }
  refusedAt.delete(host)
  const source = 'hikvision-isapi', state = (ok: boolean, p: PageName): MetricState => ok ? { state: 'live', source } : { state: 'unavailable', source, reason: why[p] ?? 'The recorder did not report it' }
  const st = page.status ?? '', info = page.info ?? '', used = num(st, 'memoryUsage'), free = num(st, 'memoryAvailable'), uptime = num(st, 'deviceUpTime'), mem = used !== undefined && free !== undefined
  const disks = page.storage?.includes('<hddList') ? [...blocks(page.storage, 'hdd').map(disk('hdd')), ...blocks(page.storage, 'nas').map(disk('nas'))] : undefined

  const found = new Map<number, Channel>()
  for (const x of blocks(page.channels ?? '', 'InputProxyChannel')) { const no = num(x, 'id'); if (no !== undefined) found.set(no, { no, name: text(x, 'name') ?? `Channel ${no}`, ip: text(x, 'ipAddress', 45) }) }
  let working = false
  if (page.working !== undefined) try {
    const rows = (JSON.parse(page.working) as { WorkingStatus?: { ChanStatus?: { chanNo?: unknown; online?: unknown; record?: unknown }[] } } | null)?.WorkingStatus?.ChanStatus
    if (Array.isArray(rows)) {
      for (const r of rows.slice(0, 256)) if (typeof r?.chanNo === 'number' && Number.isSafeInteger(r.chanNo)) found.set(r.chanNo, { ...(found.get(r.chanNo) ?? { no: r.chanNo, name: `Channel ${r.chanNo}` }), ...(typeof r.online === 'number' && { online: r.online === 1 }), ...(typeof r.record === 'number' && { recording: r.record !== 0 }) })
      working = true
    }
  } catch { why.working = 'The recorder sent a reply that could not be read' }
  const channels = [...found.values()].sort((a, b) => a.no - b.no)
  const none = (reason: string): MetricState => ({ state: 'unavailable', source, reason })
  return {
    source, interfaces: [],
    facts: { uptime_s: uptime === undefined ? undefined : Math.round(uptime), mem_used_bytes: mem ? Math.round(used * 1048576) : undefined, mem_total_bytes: mem ? Math.round((used + free) * 1048576) : undefined,
      model: text(info, 'model'), firmware: [text(info, 'firmwareVersion'), text(info, 'firmwareReleasedDate')].filter(Boolean).join(' ') || undefined, identity: text(info, 'deviceName') },
    metric_status: { uptime: state(uptime !== undefined, 'status'), memory: state(mem, 'status'), disks: state(!!disks, 'storage'), recording: state(working, 'working'), cpu: none('The recorder does not report it'), temperature: none('The recorder does not report it') },
    details: { ...(disks && { disks }), ...((working || page.channels !== undefined) && { channels }) },
  }
}
