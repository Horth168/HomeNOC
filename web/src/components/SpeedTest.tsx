import { useId, useState, type ReactNode } from 'react'
import { Gauge } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAgentState, useNet, useNow, useOnline, useSpeedTests, useWrite } from '../lib/data'
import { ago, bps, bytes, ms, when } from '../lib/format'
import { canSpeedTest, speedSince, speedView } from '../lib/status'
import { supabase } from '../lib/supabase'
import type { SpeedKind, SpeedTest as Test } from '../lib/types'
import { Bar, Load, Panel, Stat } from './ui'

const STEP = { waiting: ['Waiting for the agent to start', 6], latency: ['Measuring latency', 16], download: ['Testing download', 45], upload: ['Testing upload', 80] } as const

const KIND: Record<SpeedKind, { title: string; button: string; note: string; hint: string }> = {
  local: { title: 'Local speed', button: 'Test local speed', note: 'To a server near your home, usually in your country', hint: 'Uses Speedtest by Ookla on the PC or Raspberry Pi that runs the agent. A test takes about 30 seconds and can use several hundred MB or more on a fast line.' },
  international: { title: 'International speed', button: 'Test international speed', note: "To Cloudflare's nearest server, which is often abroad", hint: 'Measured from the PC or Raspberry Pi that runs the agent. A test takes about 20 seconds and can use up to 600 MB on a fast line.' },
}

/** Many providers sell far more speed inside the country than to the rest of the world, so the two are never mixed. */
export const SpeedTests = () => <div className="grid items-start gap-3.5 md:gap-[18px] lg:grid-cols-2"><SpeedTest kind="local" /><SpeedTest kind="international" /></div>

function SpeedTest({ kind }: { kind: SpeedKind }) {
  const q = useSpeedTests(), { net } = useNet(), { state, online, failed } = useAgentState(), now = useNow(), linked = useOnline() && !q.isError, why = useId()
  const run = useWrite(() => supabase.rpc('request_speed_test', { p_network: net.id, p_kind: kind }), ['speed_tests'])
  const tests = (q.data ?? []).filter((t) => t.kind === kind), newest = tests[0], view = newest && speedView(newest, q.dataUpdatedAt), step = view?.step, k = KIND[kind]
  const other = !step && !!q.data?.[0] && !!speedView(q.data[0], q.dataUpdatedAt).step // they share the line, so only one runs at a time
  const agent = online?.[0], able = !!online?.some((a) => canSpeedTest(a.version, kind, a.platform)), old = state === 'online' && !able
  const reason = !linked ? (step ? 'Cannot check the test right now. This is the last data received.' : 'HomeNOC cannot be reached. This is the last data received.') : failed && !state ? 'Cannot check whether the agent is running.' : state === 'offline' ? 'Monitoring Agent Offline. Start the agent to run a test.' : old ? `The agent "${agent?.name}" is version ${agent?.version ?? 'unknown'}. Update it to ${speedSince(kind, agent?.platform)} or newer to run this test.` : undefined
  return <Panel title={k.title} note={k.note}
    actions={<button className="btn btn-main max-sm:w-full" aria-describedby={why} disabled={!linked || state !== 'online' || old || run.isPending || !!step || other || !q.data} onClick={() => run.mutate(undefined)}><Gauge size={18} aria-hidden />{step ? 'Testing' : k.button}</button>}>
    <p id={why} className={reason ? 'mb-4 text-warn' : state === 'none' || other ? 'mb-4 text-dim' : 'hidden'}>{reason ?? (state === 'none' ? <>The agent runs the test, so <Link className="link" to="/agent">connect one</Link> first.</> : other ? 'The other speed test is running.' : null)}</p>
    <Load q={q} h={120}>{() => <Body all={tests} view={view} now={now} kind={kind} />}</Load>
  </Panel>
}

function Body({ all, view, now, kind }: { kind: SpeedKind; all: Test[]; view?: ReturnType<typeof speedView>; now: number }) {
  const [more, setMore] = useState(false), [watched, setWatched] = useState<string>(), newest = all[0], step = view?.step, good = all.find((t) => t.status === 'done'), t = step ? newest! : good, rest = all.filter((x) => x.status === 'done' && x !== good)
  const wait = (is: boolean) => (is ? <span className="animate-pulse text-[15px] text-dim motion-reduce:animate-none">Testing</span> : <span className="text-dim">–</span>)
  if (step && watched !== newest!.id) setWatched(newest!.id)
  const live = !!newest && watched === newest.id // this page saw the test run, so its end is news
  return <>
    <p role="status" className={step ? 'mb-2 font-semibold' : 'sr-only'}>{step ? STEP[step][0] : live && newest.status === 'done' ? `${KIND[kind].title} test finished: ${bps(newest.download_bps)} down, ${bps(newest.upload_bps)} up` : ''}</p>
    {step && <div className="mb-5"><Bar label={`${KIND[kind].title} test progress`} value={STEP[step][1]} progress={STEP[step][0]} /></div>}
    {view?.error && <p role={live ? 'alert' : undefined} className="mb-4 text-crit">The test on {when(newest!.requested_at)} failed. {view.error}</p>}
    {t ? <><div className="grid grid-cols-2 gap-5 sm:grid-cols-4 lg:grid-cols-2 2xl:grid-cols-4">
      <Stat label="Download" value={t.download_bps == null ? wait(step === 'download') : bps(t.download_bps)} /><Stat label="Upload" value={t.upload_bps == null ? wait(step === 'upload') : bps(t.upload_bps)} />
      <Stat label="Latency" value={t.latency_ms == null ? wait(step === 'latency') : ms(t.latency_ms)} /><Stat label="Jitter" value={t.jitter_ms == null ? wait(step === 'latency') : ms(t.jitter_ms)} /></div>
      {!step && <p className="mt-4 text-[13px] text-dim">{view?.error ? 'Last completed test: ' : ''}{when(t.requested_at)} ({ago(t.requested_at, now)}){t.server && `, to ${t.server}`}{t.bytes_used ? `, used ${bytes(t.bytes_used)}` : ''}</p>}</>
      : !view?.error && <p className="text-dim">No test has been run yet.</p>}
    <p className="mt-2 max-w-[70ch] text-[13px] text-dim">{KIND[kind].hint} Wi-Fi or a slow network port on that device lowers the result, and so does anything else using the internet at the same time.</p>
    {rest.length > 0 && <div className="mt-4 border-t pt-3"><button className="link text-[15px]" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Hide earlier tests' : `Show ${rest.length} earlier ${rest.length === 1 ? 'test' : 'tests'}`}</button>
      {more && <div className="mt-2 overflow-x-auto"><table className="num w-full text-sm"><thead className="text-left text-dim"><tr><th className="py-2 font-medium">Date</th><th className="py-2 text-right font-medium">Download</th><th className="py-2 text-right font-medium">Upload</th><th className="py-2 text-right font-medium">Latency</th></tr></thead>
        <tbody>{rest.map((x) => <tr key={x.id} className="border-t"><td className="py-2.5 pr-2">{when(x.requested_at)}</td><td className="py-2.5 pl-2 text-right">{bps(x.download_bps)}</td><td className="py-2.5 pl-2 text-right">{bps(x.upload_bps)}</td><td className="py-2.5 pl-2 text-right">{ms(x.latency_ms)}</td></tr>)}</tbody></table></div>}</div>}
  </>
}

/** On the Overview: the last result of each kind, and the way to a new one. */
export function SpeedRow() {
  const q = useSpeedTests(), now = useNow(), rows = q.data ?? [], busy = !!rows[0] && !!speedView(rows[0], q.dataUpdatedAt).step
  const last = (['local', 'international'] as const).flatMap((kind) => { const mine = rows.filter((x) => x.kind === kind), t = mine.find((x) => x.status === 'done'), failed = !!mine[0] && !!speedView(mine[0], q.dataUpdatedAt).error; return t || failed ? [{ kind, t, failed }] : [] })
  return <Link to="/bandwidth" className="panel flex items-center gap-3.5 px-5 py-4"><Gauge size={22} className="shrink-0 text-accent" aria-hidden /><span className="min-w-0 flex-1"><span className="block font-semibold">Speed test</span>
    {busy ? <Line>A test is running</Line> : last.length ? last.map(({ kind, t, failed }) => <Line key={kind}>{KIND[kind].title}: {failed && (t ? 'last test failed. Earlier: ' : 'the last test failed')}{t && `${bps(t.download_bps)} down, ${bps(t.upload_bps)} up, ${ago(t.requested_at, now)}`}</Line>) : <Line>{q.error ? 'Results could not be loaded' : q.data ? 'Not run yet' : 'Loading'}</Line>}</span><span className="link shrink-0 text-[15px]" aria-hidden>Open</span></Link>
}
const Line = ({ children }: { children: ReactNode }) => <span className="num block text-[13px] text-dim">{children}</span>
