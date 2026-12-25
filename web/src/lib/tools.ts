export type ToolName = 'ping' | 'trace' | 'dns' | 'website' | 'public_ip'
export interface PingRun { ip: string; sent: number; received: number; times: number[]; min: number | null; avg: number | null; max: number | null }
export interface Hop { n: number; ip: string | null; ms: number | null; name?: string }
export interface TraceRun { ip: string; hops: Hop[]; reached?: boolean; refused?: boolean }
export interface DnsAnswer { addresses: string[]; ms: number; code?: string }
export type DnsRun = { reverse: string | null } | { home: DnsAnswer; outside?: DnsAnswer; via: 'pihole' | 'system'; verdict: 'ok' | 'blocked' | 'missing' | 'home_down' | 'no_answer' }
export interface SiteRun { up: boolean; ip: string; status?: number; ms?: number; secure?: boolean; trusted?: boolean; expires?: string; why?: string }
export interface IpRun { ip: string; country?: string; near?: string; name?: string }
type Results = { ping: PingRun; trace: TraceRun; dns: DnsRun; website: SiteRun; public_ip: IpRun }
export type ToolRun = { [K in ToolName]: { id: string; tool: K; target: string | null; status: 'requested' | 'running' | 'done' | 'failed'; requested_at: string; result: Results[K] | null; error: string | null; /** When this browser first saw the run in this state. */ seen_at: number } }[ToolName]

/** What was typed, as one address or name. A pasted link is cut down to its name. The database and the agent check it again. */
export function cleanTarget(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '')
  if (/^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(t)) { const [a = 0, b = 0, ...r] = t.split('.').map(Number); return a > 0 && a < 224 && a !== 127 && !(a === 169 && b === 254) && Math.max(b, ...r) <= 255 ? t : null }
  return t.length <= 253 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/.test(t) ? t : null
}
export const TOOLS_SINCE = '1.7.0'
export const canUseTools = (version: string | null) => { const [a = 0, b = 0] = (version ?? '').split('.').map(Number); return a > 1 || (a === 1 && b >= 7) }
/** The database closes a dead run only at the next request, so the page has to notice it too. */
export function toolView(r: Pick<ToolRun, 'status' | 'error' | 'seen_at'>, at: number): { step?: 'waiting' | 'running'; error?: string } {
  if (r.status === 'done') return {}
  if (r.status === 'failed') return { error: r.error ?? 'The tool failed.' }
  const waiting = r.status === 'requested'
  if (at - r.seen_at > (waiting ? 70_000 : 130_000)) return { error: waiting ? 'The monitoring agent did not start this. Check that it is running and up to date.' : 'The monitoring agent stopped before this finished.' }
  return { step: waiting ? 'waiting' : 'running' }
}
export function hopNote(h: Hop): string {
  if (!h.ip) return 'No answer'
  const [a = 0, b = 0] = h.ip.split('.').map(Number)
  if (h.name) return h.name
  if (a === 100 && b >= 64 && b < 128) return 'Your provider'
  if (a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168)) return h.n <= 2 ? 'Your home network' : 'Private address'
  return 'Internet router'
}
export function siteWords(s: SiteRun): [string, 'ok' | 'warn' | 'crit'] {
  if (!s.up) return ['Not answering', 'crit']
  const c = s.status ?? 0
  return c >= 500 ? ['Website has a fault', 'crit'] : c >= 400 ? ['Answers, but refuses the page', 'warn'] : ['Working', 'ok']
}
