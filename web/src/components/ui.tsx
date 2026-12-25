import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, Camera, CheckCircle2, ChevronRight, CircleHelp, CircleSlash, Clock, Cloud, Cpu, Globe, HardDrive, Laptop, Monitor, Network, Router, Search, Server, Smartphone, Wifi, X, XCircle, type LucideIcon } from 'lucide-react'
import type { ViewStatus, MetricState } from '../lib/types'
import { STATUS_LABEL } from '../lib/status'
import { friendly } from '../lib/data'
import { rehomeToasts } from './toast'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
export const TONE: Record<ViewStatus, string> = { online: 'ok', warning: 'warn', offline: 'crit', unknown: 'idle', unavailable: 'idle', stale: 'idle' }
const SICON: Record<ViewStatus, LucideIcon> = { online: CheckCircle2, warning: AlertTriangle, offline: XCircle, unknown: CircleHelp, unavailable: CircleSlash, stale: Clock }
export function StatusPill({ status, title, compact }: { status: ViewStatus; title?: string | null; /** Icon only on a phone; the words stay for screen readers. */ compact?: boolean }) {
  const I = SICON[status], c = `var(--${TONE[status]})`
  return <span title={title ?? undefined} className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm"><I size={15} style={{ color: c }} aria-hidden />{compact ? <span className="max-sm:sr-only">{STATUS_LABEL[status]}</span> : STATUS_LABEL[status]}</span>
}
export function Badge({ children, tone = 'idle' }: { children: ReactNode; tone?: string }) { return <span className="inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold" style={{ color: tone === 'idle' ? 'var(--dim)' : `var(--${tone})`, background: `color-mix(in srgb, var(--${tone}-dot) 20%, transparent)` }}>{children}</span> }

export const ICONS: Record<string, LucideIcon> = { router: Router, switch: Network, access_point: Wifi, computer: Monitor, laptop: Laptop, smartphone: Smartphone, camera: Camera, nvr: HardDrive, server: Server, iot: Cpu, isp: Globe, cloud: Cloud, unknown: CircleHelp }
export const DeviceIcon = ({ d, size = 18 }: { d: { icon?: string | null; category: string }; size?: number }) => { const I = ICONS[d.icon ?? ''] ?? ICONS[d.category] ?? CircleHelp; return <I size={size} aria-hidden /> }

/** Soft tinted tile. Colour tells kinds apart; it never carries status. */
export const Tile = ({ I, color, size = 40 }: { I: LucideIcon; color: string; size?: number }) => <span className="tile" style={{ width: size, height: size, borderRadius: size / 3, '--c': color } as CSSProperties}><I size={size * 0.5} strokeWidth={2} aria-hidden /></span>
export const KIND: Record<string, string> = { router: '#0a6fe0', switch: '#4b4acb', access_point: '#1f8f93', computer: '#5f6369', laptop: '#5f6369', smartphone: '#5f6369', camera: '#c2560a', nvr: '#8a3fc4', server: '#23803f', iot: '#a0522d', isp: '#23803f', cloud: '#23803f', unknown: '#7a7a80' }
export const DeviceTile = ({ d, size }: { d: { icon?: string | null; category: string }; size?: number }) => <Tile I={ICONS[d.icon ?? ''] ?? ICONS[d.category] ?? CircleHelp} color={KIND[d.category] ?? KIND.unknown!} size={size} />
export const Chev = () => <ChevronRight size={17} className="chev" aria-hidden />
/** The layout fills the page header: status under the title, round buttons beside it. */
export const HeadSlot = createContext<{ under?: ReactNode; right?: ReactNode }>({})
export function Page({ title, intro, actions, children }: { title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const slot = useContext(HeadSlot)
  useEffect(() => { document.title = `${title} | HomeNOC` }, [title])
  return <div className="page grid grid-cols-[minmax(0,1fr)] gap-3.5 md:gap-[18px]"><header className="top"><div className="min-w-0"><h1 className={cx('md:text-[2.25rem]', title.length > 13 ? 'text-[1.4rem]' : 'text-[1.875rem]')}>{title}</h1>{slot.under}</div><div className="flex shrink-0 gap-2">{slot.right}</div></header>
    {(intro || actions) && <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-0.5">{intro && <p className="max-w-[62ch] text-dim">{intro}</p>}{actions && <div className="acts flex flex-wrap gap-2">{actions}</div>}</div>}{children}</div>
}
export function Panel({ title, note, actions, children, className, flush, bare }: { bare?: boolean; title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  const head = (title || actions) && <div className={cx('flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5', bare ? 'px-1 pb-2.5 pt-2' : flush ? 'px-5 pb-2.5 pt-[18px]' : 'pb-3.5')}><div className="min-w-0"><h2 className={bare ? 'text-xl' : 'text-[1.0625rem]'}>{title}</h2>{note && <p className="mt-0.5 text-[13px] text-dim">{note}</p>}</div>{actions}</div>
  return <section className={cx('min-w-0', !bare && 'panel overflow-hidden', !flush && !bare && 'p-5 md:p-6', className)}>{head}{children}</section>
}
/** "25.5 Mbps" reads faster when the number leads and the unit steps back. */
export function Num({ children }: { children: ReactNode }) {
  const m = typeof children === 'string' ? /^([\d.,<]+)\s*([^\d\s][^\d]*)$/.exec(children) : null
  return m ? <>{m[1]}<span className="ml-[.18em] text-[.56em] font-medium tracking-normal text-dim">{m[2]}</span></> : <>{children}</>
}
export function Stat({ label, value, sub, tone, missing }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string; missing?: boolean }) {
  return <div className="min-w-0"><div className="text-[13px] text-dim">{label}</div><div className={cx('num mt-0.5 font-semibold', missing ? 'text-[15px] text-dim' : 'text-[1.6rem] leading-tight tracking-tight')} style={tone ? { color: `var(--${tone})` } : undefined}><Num>{value}</Num></div>{sub && <div className="mt-0.5 text-[13px] text-dim">{sub}</div>}</div>
}
/** A metric tile that says why a value is missing instead of showing a zero. */
export function Metric({ label, value, state, stale, sub }: { label: string; value: string | null; state?: MetricState; stale?: boolean; sub?: ReactNode }) {
  const gone = state?.state === 'unavailable'
  if (value == null || value === 'Not available') return <Stat label={label} value="Not available" missing sub={state?.reason ?? 'No reading received yet'} />
  return <Stat label={label} value={value} sub={gone ? <span title={state?.reason}>Last known value: {state?.reason}</span> : stale ? 'Stale: last known value' : sub ?? (state ? `Live from ${SOURCES[state.source] ?? state.source}` : undefined)} />
}
export const SOURCES: Record<string, string> = { 'routeros-rest': 'RouterOS API', snmp: 'SNMP', 'hikvision-isapi': 'the recorder', 'pihole-api': 'Pi-hole', icmp: 'ping', simulated: 'simulation', routeros: 'RouterOS API' }
/** With `progress` it announces a step being worked on instead of a measured level. */
export function Bar({ value, max = 100, tone = 'accent', label, progress }: { progress?: string; value: number; max?: number; tone?: string; label: string }) {
  return <div role={progress ? 'progressbar' : 'meter'} aria-valuetext={progress} aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={max} className="h-2 overflow-hidden rounded-full bg-[var(--fill)]"><div className="grow h-full rounded-full transition-[width] duration-700 ease-[var(--out)]" style={{ width: `${Math.min(100, (100 * value) / max)}%`, background: `var(--${tone})` }} /></div>
}
export const Skeleton = ({ h = 160 }: { h?: number }) => <div className="sk" style={{ height: h }} role="status" aria-label="Loading" />
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="mx-auto flex max-w-md flex-col items-center gap-1.5 px-5 py-8 text-center"><h3 className="text-lg">{title}</h3>{children && <div className="max-w-[62ch] text-sm text-dim">{children}</div>}{action}</div>
}
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div role="alert" className="panel flex flex-wrap items-center gap-3 p-4"><XCircle size={20} className="text-crit" /><span className="flex-1 text-sm">{friendly(error)}</span>{retry && <button className="btn" onClick={retry}>Try again</button>}</div>
}
export function Load<T>({ q, h, children }: { q: { data?: T; error: unknown; isPending: boolean; refetch: () => unknown }; h?: number; children: (d: T) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>
  if (q.error) return <Problem error={q.error} retry={() => void q.refetch()} />
  return <Skeleton h={h} />
}
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div><label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>{children(id)}{hint && <p className="mt-1 text-[13px] text-dim">{hint}</p>}</div>
}
export function Dialog({ title, onClose, children, side }: { title: ReactNode; onClose: () => void; children: ReactNode; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), down = useRef(false), y0 = useRef<number>(undefined)
  useEffect(() => {
    const d = ref.current!, back = document.activeElement as HTMLElement | null
    if (!d.open) d.showModal()
    return () => { if (back?.isConnected) back.focus({ preventScroll: true }); rehomeToasts() }
  }, [])
  const shut = () => { const d = ref.current; if (!d || d.dataset.closing) return; d.dataset.closing = '1'; setTimeout(() => d.close(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 190) }
  // Only a press that starts and ends outside the sheet closes it, so selecting text or tapping blank space never loses input.
  const outside = (e: { clientX: number; clientY: number; target: unknown }) => { const r = ref.current!.getBoundingClientRect(); return e.target === ref.current && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) }
  const drag = (e: PointerEvent, end?: boolean) => {
    const d = ref.current!, dy = Math.max(0, e.clientY - (y0.current ?? e.clientY))
    if (y0.current == null) return
    if (!end) { d.style.transition = 'none'; d.style.translate = `0 ${dy}px`; return }
    y0.current = undefined; d.style.transition = ''; if (dy > 90) shut(); d.style.translate = ''
  }
  return <dialog ref={ref} aria-labelledby={id} onClose={(e) => { if (e.target === ref.current) onClose() }} onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); shut() } }} onPointerDown={(e) => { down.current = outside(e) }} onClick={(e) => { if (down.current && outside(e)) shut(); down.current = false }} className={cx('sheet', side && 'sheet-side')}>
    <div className="shrink-0 max-sm:touch-none" onPointerDown={(e) => { if (innerWidth < 640 && !(e.target as HTMLElement).closest('button')) { y0.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) } }} onPointerMove={(e) => drag(e)} onPointerUp={(e) => drag(e, true)} onPointerCancel={(e) => drag(e, true)}>
      <div className="mx-auto h-1.5 w-10 translate-y-2 rounded-full bg-idle/50 sm:hidden" /><div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4"><h2 id={id} className="min-w-0 truncate text-[1.375rem]">{title}</h2><button className="btn btn-icon -mr-1.5" aria-label="Close" onClick={shut}><X size={18} /></button></div></div><div className="sheet-body p-5 pt-2 max-sm:pb-[calc(20px+env(safe-area-inset-bottom))]">{children}</div></dialog>
}
/** Segmented control: the highlight slides to the chosen part. */
export function Tabs<K extends string>({ value, onChange, items, label }: { value: K; onChange: (k: K) => void; items: [K, string][]; label: string }) {
  const box = useRef<HTMLDivElement>(null), thumb = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const b = box.current!, t = thumb.current!
    const put = () => { const a = b.querySelector<HTMLElement>('[aria-pressed=true]'); if (!a) return; t.style.width = `${a.offsetWidth}px`; t.style.translate = `${a.offsetLeft}px 0`; t.style.opacity = '1' }
    put(); const o = new ResizeObserver(put); o.observe(b)
    const a = b.querySelector<HTMLElement>('[aria-pressed=true]'); if (a) b.scrollTo({ left: a.offsetLeft - (b.clientWidth - a.offsetWidth) / 2 })
    return () => o.disconnect()
  }, [value, items.length])
  return <div ref={box} role="group" aria-label={label} className="relative flex w-fit max-w-full overflow-x-auto rounded-full bg-[var(--fill)] p-1 [scrollbar-width:none]"><span ref={thumb} aria-hidden className="absolute inset-y-1 left-0 rounded-full bg-[var(--thumb)] opacity-0 shadow-[0_2px_8px_rgb(0_0_0/.12),inset_0_1px_0_var(--edge)] transition-[translate,width] duration-[600ms] ease-[var(--spring)]" />{items.map(([k, t]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)} className={cx('relative min-h-9 grow whitespace-nowrap rounded-full px-[15px] text-[13px] font-semibold transition-[color,scale] duration-200 active:scale-95', k === value ? 'text-ink' : 'text-dim hover:text-ink')}>{t}</button>)}</div>
}
export const RANGES: [string, string][] = [['1', '1H'], ['24', '24H'], ['168', '7D'], ['720', '30D']]

export interface Col<T> { key: string; head: string; cell: (r: T) => ReactNode; sort?: (r: T) => string | number; text?: (r: T) => string; num?: boolean }
export function Table<T>({ rows, cols, id, onRow, search, empty, initial, filters, mobile }: { mobile?: (r: T) => { icon?: ReactNode; title: ReactNode; sub?: ReactNode; end?: ReactNode }; rows: T[]; cols: Col<T>[]; id: (r: T) => string; onRow?: (r: T) => void; search?: string; empty: ReactNode; initial?: [string, 1 | -1]; filters?: ReactNode }) {
  const [q, setQ] = useState(''), [sort, setSort] = useState<[string, 1 | -1] | undefined>(initial), [max, setMax] = useState(100)
  const view = useMemo(() => {
    const s = q.trim().toLowerCase(), c = cols.find((x) => x.key === sort?.[0])
    const r = s ? rows.filter((x) => cols.some((k) => (k.text?.(x) ?? '').toLowerCase().includes(s))) : [...rows]
    if (c?.sort) r.sort((a, b) => { const x = c.sort!(a), y = c.sort!(b); return (x < y ? -1 : x > y ? 1 : 0) * sort![1] })
    return r
  }, [rows, cols, q, sort])
  return <div>
    {(search || filters) && <div className="flex flex-wrap items-center gap-2 p-4">{search && <label className="relative min-w-full flex-1 sm:min-w-48 sm:max-w-sm"><Search size={16} className="absolute left-3.5 top-3.5 text-dim" /><span className="sr-only">{search}</span><input className="field pl-10" placeholder={search} value={q} onChange={(e) => setQ(e.target.value)} /></label>}{filters}</div>}
    {view.length === 0 ? (q ? <Empty title="Nothing matches">Try a different search.</Empty> : empty) : <>{mobile && <ul className="rows border-t sm:hidden" style={{ '--inset': rows[0] && mobile(rows[0]).icon ? '69px' : '16px' } as CSSProperties}>{view.slice(0, max).map((r) => { const m = mobile(r), body = <>{m.icon}<span className="min-w-0 flex-1"><span className="block truncate font-semibold">{m.title}</span>{m.sub && <span className="num block truncate text-[13px] text-dim">{m.sub}</span>}</span><span className="num shrink-0 text-right text-sm text-dim">{m.end}</span>{onRow && <Chev />}</>; return <li key={id(r)}>{onRow ? <button className="row" onClick={() => onRow(r)}>{body}</button> : <div className="row">{body}</div>}</li> })}</ul>}<div className={cx('overflow-x-auto', mobile && 'max-sm:hidden')}><table className="w-full text-left text-sm"><thead><tr className="border-b">{cols.map((c) => <th key={c.key} scope="col" aria-sort={sort?.[0] === c.key ? (sort[1] === 1 ? 'ascending' : 'descending') : undefined} className={cx('whitespace-nowrap px-3 py-2.5 text-[13px] font-medium text-dim first:pl-5 last:pr-5', c.num && 'text-right')}>{c.sort ? <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort([c.key, sort?.[0] === c.key && sort[1] === 1 ? -1 : 1])}>{c.head}{sort?.[0] === c.key && (sort[1] === 1 ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}</button> : c.head}</th>)}</tr></thead>
      <tbody>{view.slice(0, max).map((r) => <tr key={id(r)} className={cx('border-b last:border-0', onRow && 'cursor-pointer transition-colors hover:bg-[var(--fill)] active:bg-[var(--fill)]')} onClick={onRow && ((e) => { if (!(e.target as HTMLElement).closest('button,a,select,input')) onRow(r) })}>{cols.map((c, i) => <td key={c.key} className={cx('px-3 py-3 first:pl-5 last:pr-5', c.num && 'num text-right')}>{i === 0 && onRow ? <button className="text-left font-medium" onClick={() => onRow(r)}>{c.cell(r)}</button> : c.cell(r)}</td>)}</tr>)}</tbody></table></div>
      {view.length > max && <button className="btn m-4" onClick={() => setMax(max + 200)}>Show more ({view.length - max} left)</button>}</>}
  </div>
}
export const Mono = ({ children }: { children: ReactNode }) => <span className="num whitespace-nowrap">{children}</span>
export const None = ({ why }: { why?: string }) => <span className="text-dim" title={why}>{why ? 'Not available' : 'None'}</span>
