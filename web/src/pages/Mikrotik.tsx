import { useState } from 'react'
import { useFirewall, useLeases, useNow, useSettings } from '../lib/data'
import type { Device, FwRule } from '../lib/types'
import { bytes } from '../lib/format'
import { viewStatus } from '../lib/status'
import { Badge, Empty, Load, Metric, Mono, None, Panel, StatusPill, Table, Tabs } from '../components/ui'
import { DeviceMetrics } from '../components/DevicePanel'
import { InterfaceTable } from '../components/tables'
import { LeaseTable } from './Ipam'

/** Everything the RouterOS API reports about one device. Read-only. */
export function RouterDetails({ d }: { d: Device }) {
  const s = useSettings().data, now = useNow(), [tab, setTab] = useState<'if' | 'dhcp' | 'fw'>('if'), fw = useFirewall(), leases = useLeases()
  return <><Panel title="Health" note={[d.model, d.firmware, d.ip].filter(Boolean).join(', ')} actions={<StatusPill status={viewStatus(d, s, now)} title={d.status_reason} />}>{d.status_reason && <p className="mb-4 max-w-[75ch] text-sm text-dim">{d.status_reason}</p>}<DeviceMetrics d={d} /></Panel>
    <Tabs label="Details" value={tab} onChange={setTab} items={[['if', 'Interfaces'], ['dhcp', 'DHCP leases'], ['fw', 'Firewall and NAT']]} />
    {tab === 'if' && <Panel flush><InterfaceTable deviceId={d.id} poe={d.metric_status.poe?.state === 'live'} /></Panel>}
    {tab === 'dhcp' && <Panel flush><Load q={leases}>{(l) => <LeaseTable rows={l.filter((x) => x.device_id === d.id)} why={d.metric_status.dhcp?.reason} />}</Load></Panel>}
    {tab === 'fw' && <Load q={fw}>{(r) => <Firewall d={d} rules={r.filter((x) => x.device_id === d.id)} />}</Load>}</>
}
export function Firewall({ d, rules }: { d: Device; rules: FwRule[] }) {
  const blocked = rules.filter((r) => r.table_name === 'filter' && /drop|reject|tarpit/.test(r.action ?? '')), sum = blocked.reduce((a, r) => a + (r.packets ?? 0), 0), max = d.details.connection_limit as number | undefined, s = useSettings().data, now = useNow(), stale = !['online', 'warning'].includes(viewStatus(d, s, now))
  const table = (t: 'filter' | 'nat', title: string) => <Panel title={title} flush><Table rows={rules.filter((r) => r.table_name === t)} id={(r) => `${r.position}`} initial={['pos', 1]} search="Search rules" empty={<Empty title="No rules to show">{d.metric_status[t === 'nat' ? 'nat' : 'firewall']?.reason ?? 'This device has none, or it has not been read yet.'}</Empty>} cols={[
    { key: 'pos', head: '#', sort: (r) => r.position, cell: (r) => r.position }, { key: 'chain', head: 'Chain', sort: (r) => r.chain ?? '', text: (r) => r.chain ?? '', cell: (r) => r.chain }, { key: 'act', head: 'Action', sort: (r) => r.action ?? '', text: (r) => r.action ?? '', cell: (r) => <span className="inline-flex gap-1.5"><Badge tone={/drop|reject/.test(r.action ?? '') ? 'crit' : 'idle'}>{r.action}</Badge>{r.disabled && <Badge>Disabled</Badge>}</span> },
    { key: 'sum', head: 'Matches', text: (r) => `${r.summary} ${r.comment}`, cell: (r) => <div className="max-w-md">{r.comment && <div>{r.comment}</div>}<Mono><span className="whitespace-normal break-words text-dim">{r.summary || 'everything'}</span></Mono></div> }, { key: 'pk', head: 'Packets', num: true, sort: (r) => -(r.packets ?? 0), cell: (r) => (r.packets == null ? <None /> : r.packets.toLocaleString()) }, { key: 'by', head: 'Data', num: true, sort: (r) => -(r.bytes ?? 0), cell: (r) => bytes(r.bytes) }]} /></Panel>
  return <div className="space-y-5"><Panel title="Counters" note="Totals since the router last reset its counters."><div className="grid grid-cols-2 gap-5 sm:grid-cols-4"><Metric stale={stale} label="Tracked connections" value={d.active_connections?.toLocaleString() ?? null} state={d.metric_status.connections} sub={max ? `Limit ${max.toLocaleString()}` : undefined} /><Metric stale={stale} label="Packets blocked" value={blocked.length ? sum.toLocaleString() : null} state={blocked.length ? undefined : d.metric_status.firewall?.state === 'live' ? { state: 'unavailable', source: '', reason: 'No drop or reject rules' } : d.metric_status.firewall} sub="A counter, not a count of attacks" /></div></Panel>{table('filter', 'Filter rules')}{table('nat', 'NAT rules')}</div>
}
