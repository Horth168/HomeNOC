import { ExternalLink } from 'lucide-react'
import { useNow, useSettings } from '../lib/data'
import { ago } from '../lib/format'
import { piholeView, type Pihole } from '../lib/status'
import type { Device } from '../lib/types'
import { Badge, Bar, Empty, Panel, Stat } from './ui'

const n = (v?: number) => ({ value: v == null ? 'Not available' : v.toLocaleString(), missing: v == null })
function Blocking({ p }: { p: Pihole }) {
  if (p.blocking === 'enabled') return <Badge tone="ok">Blocking is on</Badge>
  if (p.blocking === 'disabled') return <Badge tone="warn">{p.resumes_in_s ? 'Blocking is paused' : 'Blocking is off'}</Badge>
  return p.blocking === 'failed' ? <Badge tone="crit">Blocking failed</Badge> : <Badge>Blocking not reported</Badge>
}
/** Totals only. Which websites were visited, and by whom, never leaves the Pi-hole. */
export function PiholePanel({ d }: { d: Device }) {
  const now = useNow(), { data: p, dns, why } = piholeView(d, useSettings().data, now)
  return <Panel title={d.name} note={d.ip} actions={p && <Blocking p={p} />}>
    <div className="flex items-center justify-between gap-4 border-b pb-3.5"><div><div className="font-semibold">Finding websites</div><div className="text-sm text-dim">Every device asks the Pi-hole where a website is.</div></div>{dns == null ? <Badge>Not known</Badge> : dns ? <Badge tone="ok">Answering</Badge> : <Badge tone="crit">Not answering</Badge>}</div>
    {!p ? <Empty title="Pi-hole totals not available">{why}</Empty> : <>
      {p.blocking === 'disabled' && <p className="mt-3.5 text-sm text-dim">{p.resumes_in_s ? 'It turns on again by itself.' : 'Ads and scam sites are not blocked. Turn blocking on again on the Pi-hole page.'}</p>}
      <div className="grid grid-cols-2 gap-5 pt-4 sm:grid-cols-3">
        <Stat label="Lookups, last 24 hours" {...n(p.queries)} /><Stat label="Blocked" {...n(p.blocked)} /><Stat label="Active devices" {...n(p.clients)} />
        <Stat label="Addresses on blocklists" {...n(p.domains)} /><Stat label="Lists updated" value={p.lists_updated ? ago(new Date(p.lists_updated * 1000).toISOString(), now) : 'Not available'} missing={!p.lists_updated} /><Stat label="Pi-hole messages" {...n(p.messages)} sub={p.messages ? 'See Tools, Pi-hole diagnosis' : undefined} />
      </div>
      {p.percent != null && <div className="mt-5"><p className="num mb-2 text-sm">{p.percent}% of lookups blocked</p><Bar value={p.percent} label="Share of lookups blocked" /></div>}
    </>}
    {d.ip && <div className="mt-5"><a className="btn" href={`http://${d.ip}/admin`} target="_blank" rel="noreferrer">Open Pi-hole<ExternalLink size={15} aria-hidden /><span className="sr-only"> in a new tab</span></a><p className="mt-1.5 text-[13px] text-dim">Opens only while you are on your home network.</p></div>}
  </Panel>
}
