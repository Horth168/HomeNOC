import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useAgentState, useAlerts, useDevices, useInternetSeries, useMain, useNet, useNow, useOnline, useSettings, useTraffic } from '../lib/data'
import type { Device, MetricState, ViewStatus } from '../lib/types'
import { ago, bps, duration, memPct, ms, pct } from '../lib/format'
import { isFresh, viewStatus, withGaps } from '../lib/status'
import { Check, TrendingUp, TriangleAlert } from 'lucide-react'
import { Bar, Chev, Empty, ICONS, KIND, Load, Num, Page, Panel, RANGES, TONE, Tabs, Tile } from '../components/ui'
import { SpeedRow } from '../components/SpeedTest'
import { TimeChart, TRAFFIC } from '../components/charts'

const UP = ['online', 'warning']
export default function Overview() {
  const devices = useDevices(), s = useSettings().data, { net } = useNet(), now = useNow(), { state, latest, failed } = useAgentState(), linked = useOnline() && !failed, { wan, router } = useMain(), day = useInternetSeries(24)
  return <Load q={devices} h={520}>{(list) => {
    const st = new Map(list.map((d) => [d.id, viewStatus(d, s, now)])), real = list.filter((d) => d.category !== 'isp'), n = (x: ViewStatus) => real.filter((d) => st.get(d.id) === x).length
    const fresh = isFresh(net.internet_checked_at, s, now), inet: ViewStatus = net.internet_status === 'unknown' ? 'unknown' : fresh ? net.internet_status : 'stale'
    const wfresh = !!wan && isFresh(wan.collected_at, s, now), lat = list.filter((d) => d.is_monitored && isFresh(d.last_checked_at, s, now) && d.latency_ms != null).map((d) => d.latency_ms!)
    const up = day.data?.filter((x) => x.up_pct != null) ?? [], upAvg = up.length ? up.reduce((a, x) => a + x.up_pct!, 0) / up.length : null
    const m = router?.metric_status ?? {}, old = !!router && !UP.includes(st.get(router.id)!), mem = router ? memPct(router) : null, unsure = n('unknown') + n('stale') + n('unavailable')
    const down = real.filter((d) => d.is_monitored && st.get(d.id) === 'offline')
    // One sentence answers "is my network all right?" before any number does.
    const line = !linked ? 'This device cannot reach the cloud. Everything below is the last data received.' : state === 'none' ? 'Connect an agent to start monitoring.' : state === 'offline' ? `Monitoring Agent Offline. Last update ${ago(latest?.last_seen_at, now)}; everything below is the last known state.` : !state ? 'Checking your network.' : inet === 'offline' ? 'The internet is unreachable.' : down.length ? `${down.length === 1 ? down[0]!.name : `${down.length} devices`} ${down.length === 1 ? 'is' : 'are'} offline. The rest is reachable.` : !real.some((d) => d.is_monitored) ? 'No device is being monitored yet.' : unsure ? `No problem found, but ${unsure} ${unsure === 1 ? 'device has' : 'devices have'} no current reading.` : inet === 'online' ? 'Everything you monitor is reachable.' : inet === 'warning' ? 'Your devices are reachable. The internet connection is unstable.' : 'Your devices are reachable. There is no current internet reading.'
    const live = wfresh && wan.rx_bps != null, ilat = fresh ? net.internet_latency_ms : null
    const facts: [string, string | null][] = [live ? ['Upload', wan.tx_bps == null ? null : bps(wan.tx_bps)] : ['Download', null], live ? ['Internet latency', ilat == null ? null : ms(ilat)] : ['Upload', null], ['Packet loss', fresh && net.internet_loss_pct != null ? pct(net.internet_loss_pct) : null], ['Uptime, 24 h', upAvg == null ? null : pct(upAvg, upAvg === 100 ? 0 : 2)]]
    return <Page title="Overview" intro={<span role={linked && state === 'offline' ? 'alert' : undefined} className={linked && state === 'offline' ? 'text-crit' : undefined}>{line}</span>}>
      {state === 'none' && <Panel><div className="flex flex-wrap items-center justify-between gap-4"><p className="max-w-[52ch]">HomeNOC shows only what an agent on your network measures. Install it on your Windows PC and values appear here within a minute.</p><Link to="/agent" className="btn btn-main">Set up the agent</Link></div></Panel>}
      <div className="grid items-start gap-3.5 md:gap-[18px] xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5 md:gap-[18px]"><Hero live={live} value={live ? bps(wan.rx_bps!) : ilat == null ? null : ms(ilat)} id={wan?.id} inet={inet} facts={facts} />
          <dl className="grid grid-cols-4 gap-2 md:gap-3">{([['Devices', real.length], ['Online', n('online')], ['Warnings', n('warning'), 'warn'], ['Offline', n('offline'), 'crit']] as [string, number, string?][]).map(([l, v, tone]) => <Link key={l} to="/devices" className="panel block px-1.5 py-3 text-center"><dt className="text-xs font-semibold text-dim">{l}</dt><dd className="num mt-0.5 text-lg font-bold tracking-tight" style={v && tone ? { color: `var(--${tone})` } : undefined}>{v}</dd></Link>)}</dl><SpeedRow /></div>
        <Health inet={inet} list={list} st={st} agent={state} router={router} />
      </div>
      <div className="grid items-start gap-3.5 md:gap-[18px] xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Traffic wanName={wan?.name} id={wan?.id} hasWan={!!wan} why={router?.metric_status.traffic?.reason} />
        <Panel title={router?.name ?? 'Main router'} note={old ? 'Last known values' : undefined} actions={<Link className="link text-[15px]" to={router ? `/devices/${router.id}` : '/devices'}>Details</Link>}>
          {router?.cpu_pct == null && mem == null ? <p className="text-dim">CPU and memory are not available. {m.cpu?.reason ?? (router ? 'No reading yet.' : 'There is no router in the inventory.')}</p> : <><Load1 label="CPU" value={router?.cpu_pct ?? null} st={m.cpu} old={old} /><Load1 label="Memory" value={mem} st={m.memory} old={old} /></>}
          <dl className="mt-4 divide-y border-t">{([['Router uptime', router?.uptime_s != null ? duration(router.uptime_s) + (old ? ', as last seen' : '') : 'Not available'], [`Device latency, average of ${lat.length}`, lat.length ? ms(lat.reduce((a, b) => a + b, 0) / lat.length) : 'Not available']]).map(([l, v]) => <div key={l} className="flex justify-between gap-4 pt-2.5 [&:not(:last-child)]:pb-2.5"><dt className="text-dim">{l}</dt><dd className="num font-semibold">{v}</dd></div>)}</dl></Panel>
      </div>
      <Recent />
    </Page>
  }}</Load>
}
function Load1({ label, value, st, old }: { label: string; value: number | null; st?: MetricState; old: boolean }) {
  return <div className="mb-4 last-of-type:mb-0"><div className="mb-1.5 flex items-baseline justify-between"><span className="font-semibold">{label}</span><span className="num font-bold">{value == null ? 'Not available' : pct(value)}</span></div>{value != null ? <Bar label={label} value={value} tone={old ? 'idle' : value > 90 ? 'crit' : value > 75 ? 'warn' : 'accent'} /> : <p className="text-[13px] text-dim">{st?.reason ?? 'No reading yet'}</p>}</div>
}
/** The bold card: download speed when the router can be read, otherwise what ping alone can tell. */
function Hero({ live, value, id, inet, facts }: { live: boolean; value: string | null; id?: string; inet: ViewStatus; facts: [string, string | null][] }) {
  const t = useTraffic(live ? id : null, 1), l = useInternetSeries(1), now = useNow()
  const tr = live ? withGaps(t.data ?? [], 1) : [], pts = <T extends { t: string }>(rows: (T | { t: string })[], f: (r: T) => number | null): Pt[] => rows.map((r) => [Date.parse(r.t), Object.keys(r).length > 1 ? f(r as T) : null])
  const main = live ? pts(tr, (r: Traffic1) => r.rx_bps) : pts(withGaps(l.data ?? [], 1), (r: Net1) => r.latency_ms), second = pts(tr, (r: Traffic1) => r.tx_bps)
  const peak = Math.max(0, ...main.map((r) => r[1] ?? 0))
  const word = { online: 'Internet online', offline: 'Internet offline', warning: 'Internet unstable', stale: 'Internet reading is old', unknown: 'Internet not checked', unavailable: 'Internet not checked' }[inet]
  return <section className="hero" aria-label="Internet"><p className="text-[15px] font-semibold">{live ? 'Download now' : 'Internet latency now'}</p><p className="hero-v num mb-2 mt-0.5">{value == null ? <span className="text-[2rem]">No reading</span> : <Num>{value}</Num>}</p>
    <div className="flex flex-wrap gap-[7px]"><span className="chip">{inet === 'online' ? <Check size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />}{word}</span>{peak > 0 && <span className="chip"><TrendingUp size={14} aria-hidden />Up to {live ? bps(peak) : ms(peak)} this hour</span>}</div>
    {main.length > 1 ? <Spark main={main} second={second} now={now} current={value != null} /> : <div className="h-4" />}
    <dl className="grid grid-cols-2 gap-[9px] sm:grid-cols-4">{facts.map(([k, v]) => <div key={k}><dt className="text-[13px] font-medium">{k}</dt><dd className={v ? 'num mt-px text-lg font-bold tracking-tight' : 'mt-1 text-sm font-semibold'}>{v ?? 'Not available'}</dd></div>)}</dl></section>
}
type Traffic1 = { t: string; rx_bps: number | null; tx_bps: number | null }; type Net1 = { t: string; latency_ms: number | null }
type Pt = readonly [number, number | null]
/** Last hour as a line. A missing reading breaks the line instead of being drawn over. */
function Spark({ main, second, now, current }: { main: Pt[]; second: Pt[]; now: number; current: boolean }) {
  const from = Math.min(now - 3.6e6, main[0]![0]), top = Math.max(1e-9, ...[...main, ...second].map((r) => r[1] ?? 0)) * 1.12, x = (t: number) => (100 * (t - from)) / (now - from), y = (v: number) => 100 - (100 * v) / top
  const runs = (r: Pt[]) => r.reduce<[number, number][][]>((a, [t, v]) => { if (v == null) a.push([]); else a.at(-1)!.push([x(t), y(v)]); return a }, [[]]).filter((g) => g.length > 1), d = (g: [number, number][]) => 'M' + g.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L')
  const end = main.at(-1)!
  return <div className="spark" aria-hidden><svg viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="spark" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff" stopOpacity=".3" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>
    {runs(main).map((g, i) => <path key={i} d={`${d(g)}L${g.at(-1)![0]} 100L${g[0]![0]} 100Z`} style={{ fill: 'url(#spark)' }} />)}{runs(second).map((g, i) => <path key={i} d={d(g)} stroke="rgb(255 255 255 / .5)" strokeWidth="2" strokeDasharray="2 6" />)}{runs(main).map((g, i) => <path key={i} d={d(g)} stroke="#fff" strokeWidth="3" />)}</svg>
    {current && end[1] != null && <b style={{ left: `${Math.min(98.5, x(end[0]))}%`, top: `${y(end[1])}%` }} />}</div>
}
/** Health from the provider inwards, in the order a packet travels. */
function Health({ inet, list, st, agent, router }: { inet: ViewStatus; list: Device[]; st: Map<string, ViewStatus>; agent?: string; router?: Device }) {
  const worst = (ds: Device[]): ViewStatus => { const v = ds.map((d) => st.get(d.id)!); return (['offline', 'warning', 'stale', 'unknown', 'unavailable'] as const).find((x) => v.includes(x)) ?? 'online' }
  const word: Record<ViewStatus, string> = { online: 'Online', offline: 'Offline', warning: 'Unstable', stale: 'Stale data', unknown: 'Not checked', unavailable: 'Unavailable' }
  type Row = { label: string; kind: string; to: string; s: ViewStatus; text: string }
  const group = (label: string, kind: string, to: string): Row => { const ds = list.filter((d) => d.is_monitored && d.category === kind), up = ds.filter((d) => UP.includes(st.get(d.id)!)).length, w = worst(ds); return { label, kind, to, s: ds.length ? w : 'unknown', text: !ds.length ? 'None' : w === 'stale' || w === 'unknown' ? word[w] : `${up} of ${ds.length}` } }
  const rst = router ? st.get(router.id)! : 'unknown', ast: ViewStatus = agent === 'online' ? 'online' : agent === 'offline' ? 'offline' : 'unknown'
  const rows: Row[] = [{ label: 'Internet', kind: 'isp', to: '/bandwidth', s: inet, text: word[inet] }, { label: 'Main router', kind: 'router', to: router ? `/devices/${router.id}` : '/devices', s: rst, text: router ? word[rst] : 'None' }, group('Switches', 'switch', '/interfaces'), group('Access points', 'access_point', '/devices'), group('Cameras', 'camera', '/cctv'), group('Recorder', 'nvr', '/cctv'), { label: 'Monitoring agent', kind: 'computer', to: '/agent', s: ast, text: agent === 'online' ? 'Live' : agent === 'offline' ? 'Offline' : 'Not connected' }]
  return <Panel title="Network" flush><div className="rows" style={{ '--inset': '66px' } as CSSProperties}>{rows.map((x) => <Link key={x.label} to={x.to} className="row"><Tile I={ICONS[x.kind]!} color={KIND[x.kind]!} size={38} /><span className="flex-1 font-semibold">{x.label}</span><span className="num flex items-center gap-2 text-[15px] text-dim"><i className="size-2 rounded-full" style={{ background: `var(--${TONE[x.s]}-dot)` }} aria-hidden />{x.text}{x.s === 'offline' && x.text !== 'Offline' && <span className="sr-only">, some offline</span>}</span><Chev /></Link>)}</div></Panel>
}
function Traffic({ id, wanName, hasWan, why }: { id?: string; wanName?: string; hasWan: boolean; why?: string }) {
  const [h, setH] = useState('24'), q = useTraffic(id, Number(h))
  return <Panel title="Internet traffic" note={wanName && `Measured on ${wanName}, your internet port`} actions={<Tabs label="Time range" value={h} onChange={setH} items={RANGES} />}>
    {!hasWan ? <Empty title="No internet port identified yet">{why ?? 'Traffic appears once the agent can read your main router through the RouterOS API. You can also choose the port in Settings.'}</Empty> : <TimeChart q={q} area rows={q.data ?? []} hours={Number(h)} fmt={bps} series={TRAFFIC} height={232} />}
  </Panel>
}
function Recent() {
  const a = useAlerts(), now = useNow(), open = a.data?.filter((x) => x.status === 'open').slice(0, 5) ?? []
  return <Panel title="Open alerts" flush actions={<Link className="link text-[15px]" to="/alerts">See all</Link>}>{open.length ? <div className="rows" style={{ '--inset': '16px' } as CSSProperties}>{open.map((x) => <Link key={x.id} to="/alerts" className="row"><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{x.title}</span><span className="block text-[13px]" style={{ color: `var(--${x.severity === 'critical' ? 'crit' : x.severity === 'warning' ? 'warn' : 'dim'})` }}>{x.severity === 'critical' ? 'Critical' : x.severity === 'warning' ? 'Warning' : 'Information'}</span></span><span className="shrink-0 text-sm text-dim">{ago(x.started_at, now)}</span><Chev /></Link>)}</div> : <p className="px-5 py-6 text-dim">{a.data ? 'Nothing needs your attention.' : a.error ? 'Alerts could not be loaded.' : 'Loading alerts.'}</p>}</Panel>
}
