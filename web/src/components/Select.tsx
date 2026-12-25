import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { cx } from './ui'

export type Option = readonly [value: string, label: string]
const touch = () => matchMedia('(pointer: coarse)').matches
/** Dropdown with its own menu. Works controlled (value + onChange) or inside a form (name + defaultValue). */
export function Select({ id, name, value, defaultValue = '', onChange, options, label, className }: { id?: string; name?: string; value?: string; defaultValue?: string; onChange?: (v: string) => void; options: Option[]; label: string; className?: string }) {
  const [own, setOwn] = useState(defaultValue), [open, setOpen] = useState(false), [q, setQ] = useState(''), [hi, setHi] = useState(0)
  const pid = useId(), btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null), typed = useRef({ s: '', at: 0 })
  const cur = value ?? own, long = options.length > 12, s = q.trim().toLowerCase(), view = s ? options.filter((o) => o[1].toLowerCase().includes(s)) : options
  const close = () => pop.current?.hidePopover()
  const pick = (v: string) => { setOwn(v); onChange?.(v); close() }
  function place() {
    const p = pop.current!, r = btn.current!.getBoundingClientRect()
    p.removeAttribute('style')
    const w = Math.min(Math.max(r.width, 210), innerWidth - 16), below = innerHeight - r.bottom - 14, up = below < 260 && r.top > below
    Object.assign(p.style, { minWidth: `${w}px`, maxWidth: 'min(26rem, 94vw)', left: `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`, maxHeight: `${Math.min(420, up ? r.top - 14 : below)}px`, ...(up ? { bottom: `${innerHeight - r.top + 6}px` } : { top: `${r.bottom + 6}px` }) })
    p.style.setProperty('--from', up ? 'bottom' : 'top')
  }
  useEffect(() => {
    if (!open) return
    const shut = (e: Event) => { if (e.target instanceof Node && pop.current?.contains(e.target)) return; if (document.activeElement === box.current) place(); else close() }
    addEventListener('scroll', shut, true); addEventListener('resize', shut)
    return () => { removeEventListener('scroll', shut, true); removeEventListener('resize', shut) }
  }, [open])
  useEffect(() => { if (open) list.current?.querySelector('[data-hi]')?.scrollIntoView({ block: 'nearest' }) }, [hi, open])
  function keys(e: KeyboardEvent) {
    const n = view.length, go = (i: number) => { e.preventDefault(); setHi(i) }
    if (e.key === 'ArrowDown') go(Math.min(n - 1, hi + 1)); else if (e.key === 'ArrowUp') go(Math.max(0, hi - 1)); else if (e.key === 'Home' && !long) go(0); else if (e.key === 'End' && !long) go(n - 1)
    else if (e.key === 'Enter' || (e.key === ' ' && !long)) { e.preventDefault(); const o = view[hi]; if (o) pick(o[0]) } else if (e.key === 'Tab') close()
    else if (!long && e.key.length === 1) { const t = typed.current; t.s = (Date.now() - t.at < 700 ? t.s : '') + e.key.toLowerCase(); t.at = Date.now(); const i = view.findIndex((o) => o[1].toLowerCase().startsWith(t.s)); if (i >= 0) setHi(i) }
  }
  const text = options.find((o) => o[0] === cur)?.[1]
  return <div className={cx('relative min-w-0', className)}>
    {name && <input type="hidden" name={name} value={cur} />}
    <button ref={btn} id={id} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={pid} aria-label={id ? undefined : `${label}: ${text ?? 'Choose'}`} popoverTarget={pid} className="field flex items-center justify-between gap-2 text-left transition-[scale] duration-500 ease-[var(--spring)] active:scale-[.97]" onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); pop.current?.showPopover() } }}>
      <span className={cx('truncate', text == null && 'text-dim')}>{text ?? 'Choose'}</span><ChevronDown size={15} className={cx('shrink-0 text-dim transition-[rotate] duration-[450ms] ease-[var(--spring)]', open && 'rotate-180')} aria-hidden /></button>
    <div ref={pop} id={pid} popover="auto" className="menu glass" onKeyDown={keys}
      onBeforeToggle={(e) => { if (e.target === pop.current && e.newState === 'open') { place(); setQ(''); setHi(Math.max(0, options.findIndex((o) => o[0] === cur))) } }}
      onToggle={(e) => { const on = e.newState === 'open'; setOpen(on); if (on) (long && !touch() ? box.current : list.current)?.focus({ preventScroll: true }) }}>
      {long && <label className="relative mb-1.5 block"><Search size={16} className="absolute left-3.5 top-3.5 text-dim" aria-hidden /><span className="sr-only">Search {label}</span><input ref={box} className="field pl-10" placeholder="Search" value={q} autoComplete="off" aria-controls={`${pid}-l`} aria-activedescendant={view[hi] ? `${pid}-${hi}` : undefined} onChange={(e) => { setQ(e.target.value); setHi(0) }} /></label>}
      <div ref={list} id={`${pid}-l`} role="listbox" aria-label={label} tabIndex={-1} aria-activedescendant={view[hi] ? `${pid}-${hi}` : undefined} className="menu-list">
        {open && view.map((o, i) => <button key={o[0]} id={`${pid}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={o[0] === cur} data-hi={i === hi || undefined} className="menu-item" onMouseMove={() => setHi(i)} onClick={() => pick(o[0])}><span className="min-w-0 truncate">{o[1]}</span>{o[0] === cur && <Check size={17} className="shrink-0 text-accent" aria-hidden />}</button>)}
        {open && !view.length && <p className="px-3 py-4 text-sm text-dim">Nothing matches.</p>}</div></div></div>
}
