import { useEffect, useId, useState, type ReactNode } from 'react'
import { ChevronDown, Info } from 'lucide-react'
import { useDevices, useNow, useSettings } from '../lib/data'
import type { Device } from '../lib/types'
import { ms } from '../lib/format'
import { isFresh, viewStatus } from '../lib/status'
import type { TreeNode } from '../lib/topology'
import { Badge, Chev, cx, DeviceTile, StatusPill } from './ui'
import { DevicePanel } from './DevicePanel'

const KEY = 'homenoc-tree'
const load = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {} } catch { return {} } }
const flat = (n: TreeNode[]): Device[] => n.flatMap((x) => [x.d, ...flat(x.children)])

/** Devices as folders: tap one that others plug into to open it, tap any other for its details. `force` opens everything while a search is on. */
export function DeviceTree({ roots, internet, loose, empty, force }: { empty: ReactNode; roots: TreeNode[]; internet: Device[]; loose: Device[]; force: boolean }) {
  const [open, setOpen] = useState(load), [cur, setCur] = useState<string>(), all = useDevices().data, d = all?.find((x) => x.id === cur)
  const isOpen = (id: string, first = false) => force || (open[id] ?? first), toggle = (id: string, first = false) => setOpen((o) => ({ ...o, [id]: !(o[id] ?? first) }))
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(open)) } catch { /* private browsing: the choice lasts until the page closes */ } }, [open])
  const node = (n: TreeNode, root = false): ReactNode => (n.children.length
    ? <Fold key={n.d.id} open={isOpen(n.d.id, root)} locked={force} onToggle={() => toggle(n.d.id, root)} head={<DeviceLine d={n.d} port={n.port} guess={n.provenance === 'inferred'} />} end={<Below d={n.d} list={flat(n.children)} />} info={{ label: `Details for ${n.d.name}`, go: () => setCur(n.d.id) }}>{n.children.map((c) => node(c))}</Fold>
    : <Leaf key={n.d.id} d={n.d} port={n.port} guess={n.provenance === 'inferred'} onOpen={() => setCur(n.d.id)} />)
  const group = (id: string, title: string, note: string, l: Device[]) => l.length > 0 && <Fold open={isOpen(id)} locked={force} onToggle={() => toggle(id)} head={<span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-[13px] text-dim">{note}</span></span>} end={<span className="num text-[13px] text-dim">{l.length}</span>}>{l.map((x) => <Leaf key={x.id} d={x} port={null} onOpen={() => setCur(x.id)} />)}</Fold>
  return <>{roots.length + internet.length + loose.length ? <ul className="tree rows border-t">{roots.map((r) => node(r, true))}{group('loose', 'Not placed yet', 'HomeNOC does not know where these connect', loose)}{group('internet', 'Internet provider', 'Not monitored directly', internet)}</ul> : empty}{d && <DevicePanel key={d.id} d={d} onClose={() => setCur(undefined)} />}</>
}
function Fold({ open, locked, onToggle, head, end, info, children }: { open: boolean; locked: boolean; onToggle: () => void; head: ReactNode; end: ReactNode; info?: { label: string; go: () => void }; children: ReactNode }) {
  const id = useId()
  return <li><div className="flex items-center"><button className="row min-w-0 flex-1" aria-expanded={open} aria-controls={id} aria-disabled={locked || undefined} onClick={() => { if (!locked) onToggle() }}><ChevronDown size={18} aria-hidden className={cx('shrink-0 text-dim transition-[rotate] duration-500 ease-[var(--spring)]', !open && '-rotate-90')} />{head}<span className="shrink-0">{end}</span></button>{info && <button className="btn-icon mr-1.5 grid h-11 shrink-0 place-items-center rounded-full text-dim transition-[color,scale] hover:text-ink active:scale-90" aria-label={info.label} onClick={info.go}><Info size={19} aria-hidden /></button>}</div>
    <div id={id} className="fold" data-open={open} inert={!open}><div><ul className="rows branch">{children}</ul></div></div></li>
}
function DeviceLine({ d, port, guess }: { d: Device; port: string | null; guess?: boolean }) {
  return <><DeviceTile d={d} size={34} /><span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="truncate font-semibold">{d.name}</span>{!d.is_known && <Badge tone="warn">New</Badge>}</span><span className="num block truncate text-[13px] text-dim">{[d.ip ?? (d.category === 'isp' ? null : 'No address'), port, guess && 'suggested place'].filter(Boolean).join(' · ')}</span></span></>
}
function Leaf({ d, port, guess, onOpen }: { d: Device; port: string | null; guess?: boolean; onOpen: () => void }) {
  const s = useSettings().data, now = useNow()
  return <li><button className="row" onClick={onOpen}><DeviceLine d={d} port={port} guess={guess} />{d.is_monitored && isFresh(d.last_checked_at, s, now) && d.latency_ms != null && <span className="num hidden w-20 text-right text-sm text-dim sm:block">{ms(d.latency_ms)}</span>}{d.driver === 'none' && d.status === 'unavailable' ? <span className="shrink-0 text-sm text-dim">Not monitored</span> : <span className="shrink-0 sm:min-w-28"><StatusPill compact status={viewStatus(d, s, now)} title={d.status_reason} /></span>}<Chev /></button></li>
}
/** What a closed folder must still tell: how many are inside and whether a monitored one needs attention. */
function Below({ d, list }: { d: Device; list: Device[] }) {
  const s = useSettings().data, now = useNow(), own = viewStatus(d, s, now), st = list.filter((x) => x.is_monitored).map((x) => viewStatus(x, s, now)), off = st.filter((x) => x === 'offline').length, warn = st.filter((x) => x === 'warning').length
  return <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-0.5">{off > 0 && <Badge tone="crit">{off}<span className="max-sm:sr-only">&nbsp;offline</span></Badge>}{warn > 0 && <Badge tone="warn">{warn}<span className="max-sm:sr-only">&nbsp;warning</span></Badge>}<span className="num whitespace-nowrap text-[13px] text-dim">{list.length}<span className="max-sm:sr-only"> {list.length === 1 ? 'device' : 'devices'}</span></span><span className={own === 'online' ? 'max-sm:sr-only' : undefined}><StatusPill compact status={own} title={d.status_reason} /></span></span>
}
