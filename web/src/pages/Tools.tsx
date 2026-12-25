import { useId, useRef, useState, type ReactNode } from 'react'
import { AppWindow, BookSearch, Copy, Globe, Radar, Route, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAgentState, useNet, useNow, useOnline, useToolRuns, useWrite } from '../lib/data'
import { ago, ms, when } from '../lib/format'
import { supabase } from '../lib/supabase'
import { canUseTools, cleanTarget, hopNote, siteWords, TOOLS_SINCE, toolView, type DnsAnswer, type ToolName, type ToolRun } from '../lib/tools'
import { Badge, Chev, cx, Load, Page, Panel, Stat, Tabs, Tile } from '../components/ui'
import { toast } from '../components/toast'

const TOOL: Record<ToolName, { title: string; icon: LucideIcon; color: string; does: string; button: string; quick: string[] }> = {
  ping: { title: 'Ping', icon: Radar, color: '#0a6fe0', does: 'Sends 4 small packets and times each reply. Shows whether something answers and how quickly.', button: 'Ping', quick: ['8.8.8.8', '1.1.1.1', 'google.com'] },
  trace: { title: 'Trace route', icon: Route, color: '#4b4acb', does: 'Lists every router between your home and the target, so you can see where a connection slows down or stops.', button: 'Trace route', quick: ['8.8.8.8', '1.1.1.1', 'google.com'] },
  dns: { title: 'DNS lookup', icon: BookSearch, color: '#1f8f93', does: 'Finds the address behind a name, and shows whether Pi-hole blocks it.', button: 'Look up', quick: ['google.com', 'facebook.com', 'youtube.com'] },
  website: { title: 'Website', icon: AppWindow, color: '#c2560a', does: 'Checks whether a website works from your home, how fast it answers and whether its security certificate is valid.', button: 'Check website', quick: ['google.com', 'facebook.com', 'youtube.com'] },
  public_ip: { title: 'Public IP', icon: Globe, color: '#23803f', does: 'Shows the address the internet sees for your home.', button: 'Show public IP', quick: [] },
}
const NAMES = Object.keys(TOOL) as ToolName[]

export default function Tools() {
  const q = useToolRuns(), { net } = useNet(), { state, online, failed } = useAgentState(), now = useNow(), linked = useOnline() && !q.isError
  const result = useRef<HTMLDivElement>(null), [watched, setWatched] = useState<string>()
  const [tool, setTool] = useState<ToolName>('ping'), [text, setText] = useState('8.8.8.8'), [bad, setBad] = useState(false), [picked, setPicked] = useState<string>(), why = useId(), field = useId(), wrong = useId()
  const ask = useWrite((a: { tool: ToolName; target: string | null }) => supabase.rpc('request_tool', { p_network: net.id, p_tool: a.tool, p_target: a.target }), ['tool_runs'])
  const runs = q.data ?? [], newest = runs[0], busy = !!newest && !!toolView(newest, q.dataUpdatedAt).step, t = TOOL[tool]
  const shown = runs.find((r) => r.id === picked) ?? runs.find((r) => r.tool === tool), agent = online?.[0], old = state === 'online' && !online?.some((a) => canUseTools(a.version))
  if (busy && watched !== newest.id) setWatched(newest.id)
  const ended = newest && !busy && watched === newest.id ? toolView(newest, q.dataUpdatedAt).error ?? summary(newest) : undefined, other = busy && newest.tool !== tool ? `${TOOL[newest.tool].title} is still running.` : undefined
  const reason = !linked ? 'HomeNOC cannot be reached. These are the last results received.' : failed && !state ? 'Cannot check whether the agent is running.' : state === 'offline' ? 'Monitoring Agent Offline. Start the agent to use the tools.' : old ? `The agent "${agent?.name}" is version ${agent?.version ?? 'unknown'}. Update it to ${TOOLS_SINCE} or newer to use the tools.` : undefined
  const off = !linked || state !== 'online' || old || busy || ask.isPending || !q.data
  const run = (value = text) => {
    const target = tool === 'public_ip' ? null : cleanTarget(value)
    if (tool !== 'public_ip' && !target) return setBad(true)
    setBad(false); setPicked(undefined); if (target) setText(target)
    ask.mutate({ tool, target })
  }
  return <Page title="Tools" intro="Every tool runs from your home network, so the result is the same wherever you are.">
    {/* Stays in place while tabs change, so the end of a run is always announced. */}
    <p role="status" className="sr-only">{busy ? `${TOOL[newest.tool].title} is running` : ended && `${TOOL[newest!.tool].title} finished: ${ended}`}</p>
    <Panel>
      <Tabs label="Tool" value={tool} onChange={(k) => { setTool(k); setBad(false); setPicked(undefined) }} items={NAMES.map((k) => [k, TOOL[k].title])} />
      <p className="mt-4 max-w-[62ch] text-dim">{t.does}</p>
      <form className="mt-4 grid gap-3" noValidate onSubmit={(e) => { e.preventDefault(); if (!off) run() }}>
        {tool !== 'public_ip' && <div><label htmlFor={field} className="mb-1 block text-sm font-medium">Address or name</label>
          <input id={field} className="field" value={text} maxLength={300} onChange={(e) => { setText(e.target.value); setBad(false) }} inputMode="url" enterKeyHint="go" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} aria-invalid={bad} aria-describedby={bad ? wrong : undefined} />
          {bad && <p id={wrong} role="alert" className="mt-1 text-[13px] text-crit">Enter one address, such as 8.8.8.8 or google.com.</p>}
          <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label="Fill in">{t.quick.map((x) => <button key={x} type="button" className="btn num" aria-pressed={text === x} onClick={() => { setText(x); setBad(false) }}>{x}</button>)}</div></div>}
        <button className="btn btn-main w-full sm:w-fit" disabled={off} aria-describedby={why}><t.icon size={18} aria-hidden />{busy ? 'Working' : t.button}</button>
      </form>
      <p id={why} className={reason ? 'mt-3 text-warn' : state === 'none' || other ? 'mt-3 text-dim' : 'hidden'}>{reason ?? (state === 'none' && <>The agent runs the tools, so <Link className="link" to="/agent">connect one</Link> first.</>)}{!reason && state !== 'none' && other}</p>
    </Panel>
    <Load q={q} h={140}>{() => <>
      {shown && <div ref={result} tabIndex={-1} className="scroll-mt-20 outline-none"><Result r={shown} at={q.dataUpdatedAt} now={now} /></div>}
      {runs.length > 0 && <Panel title="Recent results" note="Kept for 7 days" flush><ul className="rows border-t">{runs.map((r) => { const v = toolView(r, q.dataUpdatedAt), T = TOOL[r.tool]
        return <li key={r.id}><button className="row" aria-current={r.id === shown?.id || undefined} onClick={() => { setTool(r.tool); setPicked(r.id); setBad(false); if (r.target) setText(r.target); requestAnimationFrame(() => { result.current?.focus({ preventScroll: true }); result.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }) }}><Tile I={T.icon} color={T.color} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{T.title}{r.target && ` ${r.target}`}</span><span className={cx('num block truncate text-[13px]', v.error ? 'text-crit' : 'text-dim')}>{v.error ?? (v.step ? 'Working' : summary(r))}</span></span><span className="num shrink-0 text-right text-[13px] text-dim">{since(r, now)}</span><Chev /></button></li> })}</ul></Panel>}
    </>}</Load>
  </Page>
}

/** The page's clock ticks only now and then, so a new result can look as if it came from the future. */
const since = (r: ToolRun, now: number) => ago(r.requested_at, Math.max(now, Date.parse(r.requested_at)))
function summary(r: ToolRun): string {
  if (!r.result) return 'No result'
  switch (r.tool) {
    case 'ping': return r.result.received ? `${ms(r.result.avg)}, ${r.result.received} of ${r.result.sent} answered` : 'No answer'
    case 'trace': return `${r.result.reached ? 'Reached' : 'Not reached'}, ${r.result.hops.length} ${r.result.hops.length === 1 ? 'step' : 'steps'}`
    case 'dns': return 'reverse' in r.result ? r.result.reverse ?? 'No name' : DNS[r.result.verdict][0]
    case 'website': return siteWords(r.result)[0]
    case 'public_ip': return r.result.ip
  }
}
const DNS = {
  ok: ['Found', 'ok', 'Your home DNS answers this name.'], blocked: ['Blocked at home', 'warn', 'This name exists, but your home DNS blocks it. If you need it, allow it in Pi-hole.'], missing: ['Does not exist', 'crit', 'No address was found for this name, at home or outside. Check the spelling.'],
  home_down: ['Home DNS not answering', 'crit', 'Cloudflare answered, but your home DNS did not. Check that Pi-hole is running.'], no_answer: ['No answer', 'crit', 'Neither your home DNS nor Cloudflare answered. The internet may be down.'],
} as const

function Result({ r, at, now }: { r: ToolRun; at: number; now: number }) {
  const v = toolView(r, at)
  return <Panel title={`${TOOL[r.tool].title}${r.target ? ` ${r.target}` : ''}`} note={`${when(r.requested_at)} (${since(r, now)})`}>
    {v.step && <p className="mb-3 animate-pulse font-semibold motion-reduce:animate-none">{v.step === 'waiting' ? 'Waiting for the agent' : 'Working'}</p>}
    {v.error && <p className="text-crit">{v.error}</p>}
    {!v.error && r.result && <Body r={r} working={!!v.step} />}
  </Panel>
}
const Stats = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">{children}</div>
const Verdict = ({ tone, title, children }: { tone: 'ok' | 'warn' | 'crit'; title: string; children?: ReactNode }) => <div className="mb-5"><Badge tone={tone}>{title}</Badge>{children && <p className="mt-2 max-w-[62ch] text-dim">{children}</p>}</div>

function Body({ r, working }: { r: ToolRun; working: boolean }) {
  if (!r.result) return null
  switch (r.tool) {
    case 'ping': { const p = r.result, lost = p.sent - p.received
      return <><Verdict tone={!p.received ? 'crit' : lost ? 'warn' : 'ok'} title={!p.received ? 'No answer' : lost ? `${lost} of ${p.sent} lost` : 'All answered'}>{!p.received && 'It may be off, or it may ignore pings. Many devices and websites do.'}</Verdict>
        {p.received > 0 && <><Stats><Stat label="Average" value={ms(p.avg)} /><Stat label="Fastest" value={ms(p.min)} /><Stat label="Slowest" value={ms(p.max)} /><Stat label="Answered" value={`${p.received} of ${p.sent}`} /></Stats><p className="num mt-4 text-[13px] text-dim">Each reply: {p.times.map((x) => ms(x)).join(', ')}{p.ip !== r.target && `. Address ${p.ip}`}</p></>}</> }
    case 'trace': { const t = r.result
      return <>{!working && <Verdict tone={t.reached ? 'ok' : 'warn'} title={t.reached ? `Reached in ${t.hops.length} ${t.hops.length === 1 ? 'step' : 'steps'}` : 'Not reached'}>{t.refused ? 'A router on the way said it cannot pass this on.' : !t.reached && 'Nothing answered after the last step. The target may ignore these packets.'}</Verdict>}
        <ol className="grid">{t.hops.map((h) => <li key={h.n} className="flex items-center gap-3.5 border-b py-2.5 last:border-0"><span className="num w-6 shrink-0 text-right text-[13px] text-dim">{h.n}</span><span className="min-w-0 flex-1"><span className={cx('num block truncate', h.ip ? 'font-semibold' : 'text-dim')}>{h.ip ?? 'No answer'}</span>{h.ip && <span className="block truncate text-[13px] text-dim">{hopNote(h)}</span>}</span><span className="num shrink-0 text-dim">{h.ip ? (h.ms == null ? 'Not timed' : ms(h.ms)) : ''}</span></li>)}</ol>
        {!working && t.hops.some((h) => !h.ip || h.ms == null) && <p className="mt-3 max-w-[62ch] text-[13px] text-dim">Some routers never answer or do not allow timing. That is normal when later steps do answer.</p>}</> }
    case 'dns': { const d = r.result
      if ('reverse' in d) return <Stat label="Name of this address" value={d.reverse ?? 'No name'} missing={!d.reverse} />
      const [title, tone, text] = DNS[d.verdict]
      return <><Verdict tone={tone} title={title}>{text}</Verdict><div className="grid gap-5 sm:grid-cols-2"><Answer label={d.via === 'pihole' ? 'Your Pi-hole' : 'Your home DNS'} a={d.home} />{d.outside && <Answer label="Cloudflare, for comparison" a={d.outside} />}</div></> }
    case 'website': { const s = r.result, [title, tone] = siteWords(s), days = s.expires ? Math.floor((Date.parse(s.expires) - Date.parse(r.requested_at)) / 86_400_000) : undefined
      return <><Verdict tone={tone} title={title}>{s.why}</Verdict>{s.up && <Stats><Stat label="Answered in" value={ms(s.ms ?? null)} /><Stat label="Answer code" value={String(s.status)} sub={s.status! >= 300 && s.status! < 400 ? 'Leads to another address' : undefined} /><Stat label="Connection" value={s.secure ? 'Encrypted' : 'Not encrypted'} missing={!s.secure} /><Stat label="Certificate" value={!s.secure ? 'None' : s.trusted ? 'Valid' : 'Not trusted'} missing={!s.trusted} sub={days === undefined ? undefined : days < 0 ? 'Expired' : `${days} days left`} /></Stats>}
        {s.up && s.secure && !s.trusted && <p className="mt-4 max-w-[62ch] text-[13px] text-dim">Equipment at home often signs its own certificate, and that is fine there. On a public website it is a warning sign.</p>}</> }
    case 'public_ip': { const p = r.result
      return <><div className="flex flex-wrap items-center gap-3"><span className="num break-all text-[1.6rem] font-semibold leading-tight tracking-tight">{p.ip}</span><button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(p.ip).then(() => toast('Address copied', 'ok'), () => toast('This browser did not allow copying.', 'crit'))}><Copy size={16} aria-hidden />Copy</button></div>
        <p className="mt-3 max-w-[62ch] text-[13px] text-dim">{p.country && `Country: ${COUNTRY(p.country)}. `}{p.name && `Name: ${p.name}. `}Your provider can change this address at any time. Share it only with people you trust.</p></> }
  }
}
const COUNTRY = (c: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c } catch { return c } }
const Answer = ({ label, a }: { label: string; a: DnsAnswer }) => <div className="min-w-0"><div className="text-[13px] text-dim">{label}</div>{a.addresses.length ? <ul className="num mt-1 font-semibold">{a.addresses.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="mt-1 text-dim">{a.code === 'ENOTFOUND' || a.code === 'ENODATA' ? 'No such name' : 'No answer'}</p>}<p className="num mt-1 text-[13px] text-dim">{ms(a.ms)}</p></div>
