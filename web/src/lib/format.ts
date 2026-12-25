const scale = (n: number, units: string[], base: number, unit: string) => {
  let i = 0
  while (Math.abs(n) >= base && i < units.length - 1) { n /= base; i++ }
  return `${n >= 100 || i === 0 || Number.isInteger(n) ? Math.round(n) : n.toFixed(1)} ${units[i]}${unit}`
}
export const NA = 'Not available'
export const bps = (n?: number | null) => (n == null ? NA : scale(n, ['', 'k', 'M', 'G', 'T'], 1000, 'bps'))
export const bytes = (n?: number | null) => (n == null ? NA : scale(n, ['', 'K', 'M', 'G', 'T', 'P'], 1000, 'B'))
export const pct = (n?: number | null, d = 0) => (n == null ? NA : `${n.toFixed(d)}%`)
export const ms = (n?: number | null) => (n == null ? NA : n < 1 ? '<1 ms' : `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`)
export const duration = (s?: number | null) => {
  if (s == null) return NA
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : `${Math.floor(s)}s`
}
export const ago = (t?: string | null, now = Date.now()) => {
  if (!t) return 'Never'
  const s = Math.round((now - Date.parse(t)) / 1000)
  return s < 0 ? `in ${duration(-s)}` : s < 5 ? 'just now' : `${duration(s)} ago`
}
export const when = (t?: string | null) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')
export const ipSort = (ip?: string | null) => (ip ?? '999.0.0.0').split('/')[0]!.split('.').reduce((a, x) => a * 256 + Number(x), 0)
export const memPct = (d: { mem_used_bytes: number | null; mem_total_bytes: number | null }) => (d.mem_total_bytes && d.mem_used_bytes != null ? (100 * d.mem_used_bytes) / d.mem_total_bytes : null)
