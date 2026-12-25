import type { Agent, Device, Settings, SpeedKind, SpeedTest, ViewStatus } from './types'
/** Three missed cycles (at least 3 minutes) means the data can no longer be called current. */
export const staleAfterMs = (s?: Pick<Settings, 'poll_interval_s'> | null) => Math.max(180, (s?.poll_interval_s ?? 60) * 3) * 1000
export const agentState = (agents: Agent[], s: Settings | null | undefined, now = Date.now()): 'none' | 'online' | 'offline' => {
  const a = agents.filter((x) => !x.revoked_at)
  if (!a.length) return 'none'
  return a.some((x) => x.last_seen_at && now - Date.parse(x.last_seen_at) < staleAfterMs(s)) ? 'online' : 'offline'
}
export const isFresh = (t: string | null | undefined, s: Settings | null | undefined, now = Date.now()) => !!t && now - Date.parse(t) < staleAfterMs(s)
/** What the interface may claim about a device right now. */
export function viewStatus(d: Device, s: Settings | null | undefined, now = Date.now()): ViewStatus {
  if (d.status === 'unknown' || d.status === 'unavailable') return d.status
  const t = d.is_monitored ? d.last_checked_at : d.last_seen_at
  const limit = d.is_monitored ? staleAfterMs(s) : Math.max(30, (s?.scan_interval_min ?? 10) * 3) * 60_000
  if (!d.is_monitored && d.status === 'offline') return 'offline'
  return t && now - Date.parse(t) < limit ? d.status : 'stale'
}
export interface Radio { band: string; channel: number; width_mhz?: number }
/** An access point's radios while the reading is current. */
export function radiosOf(d: Device, s: Settings | null | undefined, now = Date.now()): Radio[] | undefined {
  const r = d.details.radios
  return isFresh(d.last_checked_at, s, now) && d.metric_status.radio?.state === 'live' && Array.isArray(r) ? (r as Radio[]).filter((x) => typeof x?.band === 'string' && typeof x.channel === 'number') : undefined
}
export function sharedChannels(aps: Device[], s: Settings | null | undefined, now = Date.now()): { band: string; channel: number; names: string[] }[] {
  const m = new Map<string, { band: string; channel: number; names: string[] }>()
  for (const d of aps) for (const r of radiosOf(d, s, now) ?? []) { const k = `${r.band} ${r.channel}`, x = m.get(k) ?? { band: r.band, channel: r.channel, names: [] }; x.names.push(d.name); m.set(k, x) }
  return [...m.values()].filter((x) => x.names.length > 1)
}
export interface Disk { name: string; status: string; ok?: boolean; capacity_mb?: number; free_mb?: number }
export interface Channel { no: number; name: string; ip?: string; online?: boolean; recording?: boolean }
/** Used space in MB, only when the recorder gave both numbers and they make sense. Never rounded up to 100% while space is left. A faulty disk's free space means nothing, so it is left out. */
export function diskUse(k: Disk): { used: number; free: number; total: number; pct: number } | undefined {
  const total = k.capacity_mb, free = k.free_mb
  if (k.ok === false || typeof total !== 'number' || typeof free !== 'number' || !(total > 0) || free < 0 || free > total) return undefined
  return { used: total - free, free, total, pct: free === 0 ? 100 : Math.floor((100 * (total - free)) / total) }
}
/** Disks and channels only while the reading is current; otherwise the reason they are missing. */
export function recorderView(d: Device, s: Settings | null | undefined, now = Date.now()): { disks?: Disk[]; channels?: Channel[]; why: { disks: string; recording: string } } {
  const fresh = isFresh(d.last_checked_at, s, now), get = <T extends { name: string }>(metric: string, key: string): T[] | undefined => (fresh && d.metric_status[metric]?.state === 'live' && Array.isArray(d.details[key]) ? (d.details[key] as T[]).filter((x) => typeof x?.name === 'string') : undefined)
  const why = (metric: string) => (d.last_checked_at && !fresh ? 'The last reading is too old to show.' : d.metric_status[metric]?.reason ?? 'No reading received yet.')
  return { disks: get<Disk>('disks', 'disks'), channels: get<Channel>('recording', 'channels'), why: { disks: why('disks'), recording: why('recording') } }
}
/** One line for all recorders together. A recorder that cannot be read, or says too little, is named and never counted as fine. */
export function recordingSummary(views: ReturnType<typeof recorderView>[]): { value?: string; note?: string } {
  const chans = views.flatMap((v) => v.channels ?? []), known = chans.filter((c) => c.recording != null), unread = views.filter((v) => !v.channels || !v.disks).length
  if (!views.length) return { note: 'Connect the recorder to see this' }
  const disks = views.flatMap((v) => v.disks ?? [])
  const note = views.some((v) => v.disks?.length === 0) ? 'No disk found' : disks.some((k) => k.ok === false) ? 'Disk problem' : unread ? (views.length > 1 ? `${unread} of ${views.length} recorders not fully read` : views[0]!.disks ? undefined : 'Disk status not available') : disks.some((k) => k.ok == null) ? 'Disk status not reported' : 'Disk healthy'
  if (!known.length) return { note: chans.length ? 'The recorder did not report it' : views.find((v) => !v.channels)?.why.recording ?? 'No cameras on the recorder' }
  return { value: `${known.filter((c) => c.recording).length} of ${known.length}`, note: known.length < chans.length ? `${chans.length - known.length} not reported${note ? `. ${note}` : ''}` : note }
}
export interface Pihole { queries?: number; blocked?: number; percent?: number; clients?: number; domains?: number; lists_updated?: number; blocking?: 'enabled' | 'disabled' | 'failed' | 'unknown'; resumes_in_s?: number; messages?: number }
/** Totals and the DNS check only while the reading is current; otherwise the reason they are missing. */
export function piholeView(d: Device, s: Settings | null | undefined, now = Date.now()): { data?: Pihole; dns?: boolean; why: string } {
  const fresh = isFresh(d.last_checked_at, s, now), live = (k: string) => fresh && d.metric_status[k]?.state === 'live', { pihole, dns_ok } = d.details
  return {
    data: live('pihole') && pihole && typeof pihole === 'object' ? (pihole as Pihole) : undefined, dns: live('dns') && typeof dns_ok === 'boolean' ? dns_ok : undefined,
    why: d.last_checked_at && !fresh ? 'The last reading is too old to show.' : d.metric_status.pihole?.reason ?? 'No reading received yet.',
  }
}
export const isRuijie = (d: { vendor: string | null }) => /ruijie|reyee/i.test(d.vendor ?? '')
export const STATUS_LABEL: Record<ViewStatus, string> = { online: 'Online', offline: 'Offline', warning: 'Warning', unknown: 'Unknown', unavailable: 'Monitoring unavailable', stale: 'Stale data' }
/**
 * Where a speed test stood when the data arrived (`at`). The database closes a dead test only at the next request, so the page
 * has to notice it too. It counts from when it first saw the test, because a phone's clock can differ from the server's.
 */
export function speedView(t: SpeedTest, at: number): { step?: 'waiting' | 'latency' | 'download' | 'upload'; error?: string } {
  if (t.status === 'done') return {}
  if (t.status === 'failed') return { error: t.error ?? 'The test failed.' }
  const waiting = t.status === 'requested', dead = at - t.seen_at > (waiting ? 120_000 : 180_000) || at - Date.parse(t.requested_at) > 3_600_000
  if (dead) return { error: waiting ? 'The monitoring agent did not start this test. Check that it is running and up to date.' : 'The monitoring agent stopped before the test finished.' }
  return { step: waiting ? 'waiting' : t.phase ?? 'latency' }
}
/** Speed tests arrived in agent 1.1. The local one came to Windows in 1.2 and to the Raspberry Pi in 1.3. */
export const speedSince = (kind: SpeedKind, platform?: string | null) => `1.${kind === 'international' ? 1 : platform?.startsWith('linux') ? 3 : 2}.0`
export const canSpeedTest = (version: string | null, kind: SpeedKind, platform?: string | null) => { const [a = 0, b = 0] = (version ?? '').split('.').map(Number); return a > 1 || (a === 1 && b >= Number(speedSince(kind, platform).split('.')[1])) }
/** Insert a break where samples are missing, so a chart never draws a line across an outage. */
export function withGaps<T extends { t: string }>(rows: T[], hours: number): (T | { t: string })[] {
  const step = (hours <= 1 ? 60 : hours <= 6 ? 120 : hours <= 24 ? 300 : hours <= 168 ? 3600 : 21600) * 1000, out: (T | { t: string })[] = []
  rows.forEach((r, i) => {
    const prev = rows[i - 1]
    if (prev && Date.parse(r.t) - Date.parse(prev.t) > step * 3.5) out.push({ t: new Date(Date.parse(prev.t) + step).toISOString() })
    out.push(r)
  })
  return out
}
