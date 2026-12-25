import { useId, useState } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { withGaps } from '../lib/status'
import { bytes } from '../lib/format'
import { friendly } from '../lib/data'

export interface Serie { key: string; name: string; color: string }
const tick = { fill: 'var(--dim)', fontSize: 12 }
const label = (h: number) => (t: number) => new Date(t).toLocaleString(undefined, h <= 24 ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' })
export const TRAFFIC: Serie[] = [{ key: 'rx_bps', name: 'Download', color: 'var(--down)' }, { key: 'tx_bps', name: 'Upload', color: 'var(--up)' }]
const Legend = ({ series }: { series: Serie[] }) => <div className="flex flex-wrap gap-4 text-[13px]">{series.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full" style={{ background: s.color }} />{s.name}</span>)}</div>

function Tip({ active, payload, label: l, fmt, series }: any) {
  if (!active || !payload?.length) return null
  return <div className="rounded-2xl border bg-raised px-3 py-2 text-[13px] shadow-xl"><div className="text-dim">{new Date(l).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>{series.map((s: Serie) => { const v = payload[0].payload[s.key]; return <div key={s.key} className="num flex items-center gap-2"><i className="h-0.5 w-3" style={{ background: s.color }} /><b>{v == null ? 'No data' : fmt(v)}</b><span className="text-dim">{s.name}</span></div> })}</div>
}
/** Time series with gaps left open, a crosshair tooltip and a table view. */
/** What a chart says when it has nothing to draw: still loading, failed, or truly empty. */
export interface Q { isPending: boolean; error: unknown; fetchStatus: string }
const Blank = ({ q, height, text }: { q?: Q; height: number; text: string }) => q?.isPending && q.fetchStatus !== 'idle' ? <div className="sk" style={{ height }} role="status" aria-label="Loading chart" /> : <div className="grid place-items-center rounded-2xl border border-dashed px-4 text-center text-sm text-dim" style={{ height }}>{q?.error ? `Could not load this chart. ${friendly(q.error)}` : text}</div>
export function TimeChart({ q, rows, hours, series, fmt, height = 240, max, area, legend = true }: { legend?: boolean; q?: Q; rows: { t: string }[]; hours: number; series: Serie[]; fmt: (n: number) => string; height?: number; max?: number; area?: boolean }) {
  const [table, setTable] = useState(false), gid = useId().replace(/\W/g, '')
  const data = withGaps(rows, hours).map((r) => ({ ...r, x: Date.parse(r.t) })), now = Date.now()
  if (!rows.length) return <Blank q={q} height={height} text="No measurements in this period yet." />
  const C = area ? AreaChart : LineChart
  return <div><div className="mb-2 flex flex-wrap items-center justify-between gap-2">{legend && series.length > 1 ? <Legend series={series} /> : <span />}<button className="link text-[13px]" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button></div>
    {table ? <div className="overflow-auto rounded-2xl border" style={{ height }}><table className="num w-full text-sm"><thead className="sticky top-0 bg-raised text-left"><tr><th className="px-3 py-1.5 font-medium">Time</th>{series.map((s) => <th key={s.key} className="px-3 py-1.5 text-right font-medium">{s.name}</th>)}</tr></thead><tbody>{[...rows].reverse().map((r: any) => <tr key={r.t} className="border-t"><td className="px-3 py-1">{new Date(r.t).toLocaleString()}</td>{series.map((s) => <td key={s.key} className="px-3 py-1 text-right">{r[s.key] == null ? 'No data' : fmt(r[s.key])}</td>)}</tr>)}</tbody></table></div>
      : <div className="draw"><ResponsiveContainer width="100%" height={height}><C data={data} margin={{ top: 6, right: 0, bottom: 0, left: 0 }}>
        <defs>{series.map((s) => <linearGradient key={s.key} id={gid + s.key} x1="0" y1="0" x2="0" y2="1"><stop stopColor={s.color} stopOpacity={0.32} /><stop offset="1" stopColor={s.color} stopOpacity={0} /></linearGradient>)}</defs>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" /><XAxis dataKey="x" type="number" scale="time" domain={[now - hours * 3.6e6, now]} tickFormatter={label(hours)} tick={tick} tickLine={false} axisLine={false} minTickGap={48} />
        <YAxis orientation="right" tickCount={4} tickFormatter={(v) => fmt(v)} tick={tick} tickLine={false} axisLine={false} width={74} domain={[0, max ?? 'auto']} />
        <Tooltip content={<Tip fmt={fmt} series={series} />} cursor={{ stroke: 'var(--dim)', strokeWidth: 1 }} isAnimationActive={false} />
        {series.map((s) => area ? <Area key={s.key} dataKey={s.key} name={s.name} type="monotone" stroke={s.color} strokeWidth={2.5} strokeLinecap="round" fill={`url(#${gid + s.key})`} dot={false} activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} connectNulls={false} /> : <Line key={s.key} dataKey={s.key} name={s.name} type="monotone" stroke={s.color} strokeWidth={2} dot={rows.length < 3} activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} connectNulls={false} />)}
      </C></ResponsiveContainer></div>}</div>
}
export function DailyBars({ q, rows, height = 240 }: { q?: Q; rows: { day: string; rx_bytes: number; tx_bytes: number }[]; height?: number }) {
  if (!rows.length) return <Blank q={q} height={height} text="No usage recorded yet." />
  const s = [{ key: 'rx_bytes', name: 'Download', color: 'var(--down)' }, { key: 'tx_bytes', name: 'Upload', color: 'var(--up)' }]
  return <div><Legend series={s} /><ResponsiveContainer width="100%" height={height}><BarChart data={rows} barGap={2} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" /><XAxis dataKey="day" tick={tick} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tickFormatter={(d) => new Date(d + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} /><YAxis tick={tick} tickLine={false} axisLine={false} width={74} tickFormatter={(v) => bytes(v)} />
    <Tooltip cursor={{ fill: 'var(--fill)' }} isAnimationActive={false} content={({ active, payload, label: l }: any) => active && payload?.length ? <div className="num rounded-2xl border bg-raised shadow-xl px-3 py-2 text-[13px]"><div className="text-dim">{l}</div>{s.map((x) => <div key={x.key}><b>{bytes(payload[0].payload[x.key])}</b> {x.name}</div>)}</div> : null} />
    {s.map((x) => <Bar key={x.key} dataKey={x.key} fill={x.color} maxBarSize={24} radius={[6, 6, 2, 2]} isAnimationActive={false} />)}</BarChart></ResponsiveContainer></div>
}
