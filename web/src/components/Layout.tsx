import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Activity, Bell, BookOpen, Cable, Cctv, LayoutDashboard, LayoutGrid, ListTree, MonitorCog, Moon, Network, Settings, ShieldBan, ShieldCheck, Sun, Waypoints, Wifi, Wrench, type LucideIcon } from 'lucide-react'
import { useAgentState, useAlerts, useAlertStream, useNet, useNow, useOnline } from '../lib/data'
import { ago } from '../lib/format'
import { Logo } from './Logo'
import { applyTheme, useDark } from '../lib/theme'
import { Dialog, HeadSlot, Tile, cx } from './ui'
import { Select } from './Select'
import { toast } from './toast'

const NAV: [to: string, title: string, icon: LucideIcon, color: string][] = [
  ['/', 'Overview', LayoutDashboard, '#0a6fe0'], ['/topology', 'Network Topology', Waypoints, '#4b4acb'], ['/devices', 'Devices', Network, '#5f6369'],
  ['/ipam', 'DHCP & IPAM', ListTree, '#23803f'], ['/wifi', 'Wi-Fi', Wifi, '#0a6fe0'], ['/bandwidth', 'Bandwidth Analytics', Activity, '#1f8f93'], ['/interfaces', 'Interfaces & Ports', Cable, '#4b4acb'], ['/cctv', 'CCTV & NVR', Cctv, '#c2560a'],
  ['/security', 'Network Security', ShieldCheck, '#23803f'], ['/pihole', 'Pi-hole', ShieldBan, '#c8323b'], ['/alerts', 'Alerts & Events', Bell, '#c8323b'],
  ['/tools', 'Tools', Wrench, '#1f8f93'],
  ['/learn', 'Network Learning Lab', BookOpen, '#8a3fc4'], ['/agent', 'Monitoring Agent', MonitorCog, '#5f6369'], ['/settings', 'Settings', Settings, '#7a7a80'],
]
/** A small gap before these keeps the pages scannable without adding headings. */
const GROUP = ['/ipam', '/security', '/tools']
const TAB = ['/', '/topology', '', '/devices', '/alerts']
const short = (t: string) => t.replace('Network ', '').replace(' & Events', '').replace(' Analytics', '').replace(' & Ports', '').replace(' & NVR', '').replace('Monitoring ', '').replace('DHCP & ', '')

export default function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false), loc = useLocation(), { net, networks, select } = useNet(), alerts = useAlerts(), n = alerts.data?.filter((a) => a.status === 'open' && !a.acknowledged_at).length ?? 0
  const dark = useDark(), side = useRef<HTMLElement>(null), lens = useRef<HTMLSpanElement>(null)
  useAlertStream(); useAlertToasts()
  const go = useNavigate()
  // A tapped notification asks the open app to show its page.
  useEffect(() => { const sw = navigator.serviceWorker; if (!sw) return; const f = (e: MessageEvent) => { const p = (e.data as { open?: unknown } | null)?.open; if (typeof p === 'string' && /^\/[a-z]/.test(p)) void go(p) }; sw.addEventListener('message', f); return () => sw.removeEventListener('message', f) }, [go])
  useEffect(() => { setOpen(false); scrollTo(0, 0) }, [loc.pathname])
  useEffect(() => { const f = () => document.documentElement.classList.toggle('scrolled', scrollY > 6); f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f) }, [])
  // The highlight glides to the open page instead of jumping.
  useLayoutEffect(() => {
    const put = () => { const a = side.current?.querySelector<HTMLElement>('[aria-current=page]'), l = lens.current; if (!l) return; l.style.opacity = a ? '1' : '0'; if (a) l.style.translate = `0 ${a.offsetTop}px` }
    // The menu has no size while the window is narrow, so place the highlight again once it appears.
    put(); const o = new ResizeObserver(put); if (side.current) o.observe(side.current)
    return () => o.disconnect()
  }, [loc.pathname])
  const at = TAB.indexOf(loc.pathname.startsWith('/devices/') ? '/devices' : loc.pathname)
  const picker = networks.length > 1 && <Select label="Network" value={net.id} onChange={select} options={networks.map((x) => [x.id, x.name + (x.is_demo ? ' (demo)' : '')] as const)} />
  const slot = useMemo(() => ({
    under: <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><AgentLine className="inline-flex text-[13px] font-medium text-dim" />{net.is_demo && <Demo />}</div>,
    right: <><button className="btn-round" aria-label={dark ? 'Use light colors' : 'Use dark colors'} onClick={() => applyTheme(dark ? 'light' : 'dark')}>{dark ? <Sun key="s" size={20} aria-hidden /> : <Moon key="m" size={20} aria-hidden />}</button><NavLink to="/settings" className="btn-round lg:hidden" aria-label="Settings"><Settings size={20} aria-hidden /></NavLink></>,
  }), [dark, net.is_demo])
  return <div className="lg:pl-[16.5rem]">
    <a href="#main" className="glass sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:p-3">Skip to content</a>
    <aside className="glass fixed inset-y-3.5 left-3.5 z-20 hidden w-60 flex-col rounded-[30px] lg:flex"><div className="px-5 pb-4 pt-5"><Logo /></div>
      <nav ref={side} aria-label="Main" className="relative min-h-0 flex-1 overflow-y-auto px-2.5 pb-3 [scrollbar-width:none]"><span ref={lens} aria-hidden className="lens inset-x-2.5 top-0 h-10" />{NAV.map(([to, t, I]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => cx('relative flex h-10 items-center gap-3 rounded-full px-3.5 text-sm font-semibold transition-[color,scale] duration-300 ease-[var(--spring)] active:scale-[.97]', GROUP.includes(to) && 'mt-2.5', isActive ? 'text-accent' : 'text-dim hover:text-ink')}><I size={18} aria-hidden />{t}{to === '/alerts' && n > 0 && <span className="num ml-auto min-w-5 rounded-full bg-[#d02447] px-1.5 text-center text-xs font-semibold leading-5 text-white" aria-label={`${n} open`}>{n}</span>}</NavLink>)}</nav>
      {picker && <div className="p-3">{picker}</div>}</aside>
    <main id="main" key={net.id} className="mx-auto max-w-[1240px] px-[max(16px,env(safe-area-inset-left),env(safe-area-inset-right))] pb-[calc(122px+env(safe-area-inset-bottom))] sm:px-[max(28px,env(safe-area-inset-left),env(safe-area-inset-right))] lg:pb-14 lg:pt-8"><HeadSlot value={slot}>{children}</HeadSlot></main>
    <nav aria-label="Quick" className="dock glass fixed inset-x-3 bottom-[calc(14px+env(safe-area-inset-bottom))] z-30 mx-auto max-w-[440px] rounded-full p-[5px] lg:hidden"><div className="relative grid grid-cols-5 items-center">
      <span aria-hidden className="lens inset-y-0 left-0 w-1/5" style={{ translate: `${Math.max(0, at) * 100}%`, opacity: at < 0 ? 0 : 1 }} />
      {TAB.map((to) => { if (!to) return <button key="all" className="fab mx-auto" aria-haspopup="dialog" aria-expanded={open} aria-label="All pages" onClick={() => setOpen(true)}><LayoutGrid size={23} aria-hidden /></button>
        const [, t, I] = NAV.find((x) => x[0] === to)!; return <NavLink key={to} to={to} end={to === '/'}><I size={23} aria-hidden />{short(t)}{to === '/alerts' && n > 0 && <span className="num absolute left-[54%] top-1 min-w-[17px] rounded-full bg-[#d02447] px-1 text-center text-[11px] leading-[17px] text-white">{n}<span className="sr-only"> open</span></span>}</NavLink> })}</div></nav>
    {open && <Dialog title="All pages" onClose={() => setOpen(false)}><nav aria-label="All pages" className="grid grid-cols-4 gap-x-1 gap-y-5 pb-6 pt-2">{NAV.map(([to, t, I, c]) => <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)} className="flex flex-col items-center gap-1.5 text-center text-[12px] font-semibold transition-[scale] duration-500 ease-[var(--spring)] active:scale-90 aria-[current=page]:text-accent"><Tile I={I} color={c} size={56} />{short(t)}</NavLink>)}</nav>{picker}</Dialog>}
  </div>
}
const Demo = () => <span role="note" title="Demo network. Every value here is simulated, not from your equipment." className="shrink-0 rounded-full bg-[#ffb340] px-2.5 py-0.5 text-xs font-semibold text-black">Demo data</span>
function AgentLine({ className }: { className: string }) {
  const { state, latest, failed } = useAgentState(), now = useNow(), online = useOnline()
  const at = ago(latest?.last_seen_at, now)
  const [tone, text, long] = !online ? ['warn', 'You are offline', 'Showing the last data received'] : failed ? ['warn', 'Cannot reach the cloud', 'Showing the last data received'] : state === 'online' ? ['ok', `Updated ${at}`, 'The monitoring agent is live'] : state === 'offline' ? ['crit', 'Monitoring Agent Offline', `Last update ${at}`] : state === 'none' ? ['warn', 'No agent connected', 'Set one up on the Monitoring Agent page'] : ['idle', 'Checking agent', '']
  return <NavLink to="/agent" title={long} className={cx('items-center gap-2', className)}><span className={cx('size-2 shrink-0 rounded-full', tone === 'ok' && 'pulse')} style={{ background: `var(--${tone}-dot)` }} /><span className="truncate">{text}</span><span className="sr-only" role="status">{tone === 'ok' ? 'Monitoring is live' : text}</span></NavLink>
}
/** Announces alerts that open or clear while the app is on screen, once each. */
function useAlertToasts() {
  const { data } = useAlerts(), { net } = useNet(), seen = useRef<{ net: string; m: Map<string, string> }>(undefined)
  useEffect(() => {
    if (!data) return
    const m = new Map(data.map((a) => [a.id, a.status])), old = seen.current
    if (old?.net === net.id) for (const a of data) { const was = old.m.get(a.id); if (!was && a.status === 'open') toast(a.title, a.severity === 'critical' ? 'crit' : a.severity === 'warning' ? 'warn' : 'info'); else if (was === 'open' && a.status === 'resolved') toast(`Recovered: ${a.title}`, 'ok') }
    seen.current = { net: net.id, m }
  }, [data, net.id])
}
