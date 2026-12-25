import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { useAgents, useNet, useNow, useSettings, useWrite, friendly } from '../lib/data'
import { check, supabase } from '../lib/supabase'
import type { Agent } from '../lib/types'
import { ago, when } from '../lib/format'
import { staleAfterMs } from '../lib/status'
import { Badge, Load, Page, Panel, StatusPill } from '../components/ui'
import { toast } from '../components/toast'

const CAP: Record<string, [string, string]> = { ok: ['ok', 'Reading details'], not_configured: ['warn', 'No login configured in .env'], auth: ['crit', 'Username or password rejected'], forbidden: ['crit', 'Login lacks read permission'], unreachable: ['crit', 'Management interface not reachable'], unsupported: ['warn', 'Not supported by this version'], other: ['warn', 'Unexpected reply'] }
export default function AgentPage() {
  const q = useAgents(), { net } = useNet()
  return <Page title="Monitoring Agent" intro="The agent runs on a Windows PC or a Raspberry Pi inside your network. It reads your devices and sends results out over HTTPS. Nothing on your network is opened to the internet."><Load q={q}>{(l) => { const a = l.filter((x) => !x.revoked_at); return <>{a.map((x) => <One key={x.id} a={x} />)}<Pair first={!a.length} demo={net.is_demo} /></> }}</Load></Page>
}
function One({ a }: { a: Agent }) {
  const s = useSettings().data, now = useNow(), on = !!a.last_seen_at && now - Date.parse(a.last_seen_at) < staleAfterMs(s), [sure, setSure] = useState(false), rev = useWrite(() => supabase.rpc('revoke_agent', { p_agent: a.id }), ['agents', 'alerts'], 'Agent revoked')
  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-4 border-b py-2 text-sm"><dt className="text-dim">{k}</dt><dd className="text-right">{v}</dd></div>
  return <Panel title={a.name} actions={<StatusPill status={!a.last_seen_at ? 'unknown' : on ? 'online' : 'offline'} />}>{a.mode === 'mock' && <p className="mb-3 text-warn">Simulation mode: this agent sends made-up values.</p>}<div className="grid gap-x-10 lg:grid-cols-2"><dl>{row('Last upload', a.last_seen_at ? `${when(a.last_seen_at)} (${ago(a.last_seen_at, now)})` : 'Not yet')}{row('Newest measurement', ago(a.last_collected_at, now))}{row('Waiting to upload', a.queue_depth ? `${a.queue_depth} at the last upload` : 'Nothing')}{row('Version', a.version ?? 'Unknown')}{row('System', a.platform ?? 'Unknown')}{row('Paired', when(a.created_at))}</dl><div><h3 className="mb-1 mt-4 text-lg lg:mt-0">Device access</h3>{Object.keys(a.capabilities).length ? <ul>{Object.entries(a.capabilities).sort().map(([ip, c]) => { const [t, x] = CAP[c] ?? ['idle', c]; return <li key={ip} className="flex justify-between gap-3 border-b py-2 text-sm"><span className="num">{ip}</span><Badge tone={t}>{x}</Badge></li> })}</ul> : <p className="text-sm text-dim">Reported after the first polling cycle.</p>}</div></div>{a.last_error && <p className="mt-4 text-sm text-crit">Last problem: {a.last_error}</p>}
    <div className="mt-5">{sure ? <button className="btn btn-danger" disabled={rev.isPending} onClick={() => rev.mutate(undefined)}>Revoke access for this agent</button> : <button className="btn" onClick={() => setSure(true)}>Revoke</button>}</div></Panel>
}
function Pair({ first, demo }: { first: boolean; demo: boolean }) {
  const { net } = useNet(), [c, setC] = useState<{ code: string; expires_at: string }>(), [busy, setBusy] = useState(false), [now, setNow] = useState(Date.now)
  useEffect(() => { if (!c) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [c])
  const left = c ? Math.max(0, Math.round((Date.parse(c.expires_at) - now) / 1000)) : 0
  async function make() { setBusy(true); try { setC((check(await supabase.rpc('create_pairing_code', { p_network: net.id })) as { code: string; expires_at: string }[])[0]); setNow(Date.now()) } catch (e) { toast(friendly(e), 'crit') } finally { setBusy(false) } }
  return <Panel title={first ? 'Connect your first agent' : 'Connect another agent'}><ol className="list-decimal space-y-2 pl-5"><li>On a Windows PC, install Node.js 22 or newer and download the HomeNOC repository. For a Raspberry Pi, follow <code className="font-mono text-sm">docs/RASPBERRY-PI.md</code> in the repository.</li><li>Open the <code className="font-mono text-sm">agent</code> folder and run <code className="font-mono text-sm">install.bat</code>. The installer asks for your settings, then for a pairing code.</li><li>Create a code here and type it in. It works once and expires after 15 minutes.</li>{demo && <li>This is a demo network, so pair and run with <code className="font-mono text-sm">--mock</code>. Real agents are refused here.</li>}</ol>
    <div className="mt-5 flex flex-wrap items-center gap-4">{c && left > 0 && <><output className="num rounded-2xl border border-accent bg-[var(--fill)] px-5 py-3 font-mono text-2xl tracking-wider">{c.code}</output><button className="btn" onClick={() => void navigator.clipboard.writeText(c.code).then(() => toast('Code copied', 'ok'), () => toast('Copy failed. Type the code instead.', 'warn'))}><Copy size={16} />Copy</button><span className="num text-sm text-dim">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span></>}<button className={c && left > 0 ? 'btn' : 'btn btn-main'} disabled={busy} onClick={() => void make()}>{c ? 'Create a new code' : 'Create pairing code'}</button></div></Panel>
}
