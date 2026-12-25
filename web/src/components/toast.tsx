import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
type T = { id: number; text: string; tone: 'ok' | 'warn' | 'crit' | 'info'; action?: { label: string; run: () => void } }
let list: T[] = [], n = 0
const subs = new Set<() => void>(), emit = () => { list = [...list]; subs.forEach((f) => f()) }
const drop = (id: number) => { list = list.filter((t) => t.id !== id); emit() }
export function toast(text: string, tone: T['tone'] = 'info', action?: T['action']) { const id = ++n; list = [...list.slice(-3), { id, text, tone, action }]; emit(); if (!action) setTimeout(() => drop(id), tone === 'crit' ? 9000 : 5000) }
/** A closing dialog takes its children with it, so toasts must move back to the page. */
export const rehomeToasts = () => { if (list.length) queueMicrotask(emit) }
export function Toasts() {
  const items = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => list)
  // An open dialog makes the rest of the page inert, so messages are shown inside it.
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body
  return createPortal(<Stack items={items} />, host)
}
function Stack({ items }: { items: T[] }) {
  const ref = useRef<HTMLDivElement>(null), any = items.length > 0
  useEffect(() => { const e = ref.current; if (!e?.isConnected) return; if (any && !e.matches(':popover-open')) e.showPopover(); else if (!any && e.matches(':popover-open')) e.hidePopover() }, [any])
  return <div ref={ref} popover="manual" aria-live="polite" className="toasts"><div className="flex flex-col items-center gap-2 lg:items-end">
    {items.map((t) => { const I = t.tone === 'ok' ? CheckCircle2 : t.tone === 'info' ? Info : AlertTriangle
      return <div key={t.id} role={t.tone === 'crit' ? 'alert' : undefined} className="toast glass flex max-w-md items-center gap-3 rounded-[22px] py-2 pl-4 pr-2"><I size={19} className="shrink-0" style={{ color: `var(--${t.tone === 'info' ? 'accent' : t.tone})` }} aria-hidden /><span className="py-1.5 text-sm font-medium">{t.text}</span>{t.action && <button className="btn btn-main min-h-9 px-3.5 text-sm" onClick={() => { drop(t.id); t.action!.run() }}>{t.action.label}</button>}<button aria-label="Dismiss" onClick={() => drop(t.id)} className="grid size-9 shrink-0 place-items-center rounded-full text-dim"><X size={16} /></button></div> })}</div></div>
}
