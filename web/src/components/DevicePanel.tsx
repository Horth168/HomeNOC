import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useDeviceSeries, useInterfaces, useIps, useNet, useNow, useSettings, useWrite } from '../lib/data'
import { check, supabase } from '../lib/supabase'
import { CATEGORIES, CATEGORY_LABEL, type Device } from '../lib/types'
import { ago, bps, bytes, duration, memPct, ms, pct, when } from '../lib/format'
import { isFresh, isRuijie, viewStatus } from '../lib/status'
import { Badge, Dialog, Field, ICONS, Metric, Mono, None, RANGES, StatusPill, Tabs } from './ui'
import { TimeChart } from './charts'
import { Select } from './Select'

const DRIVER = { ping: 'Ping only', routeros: 'RouterOS API', snmp: 'SNMP', hikvision: 'Hikvision recorder', pihole: 'Pi-hole', none: 'Not monitored' }
export function DevicePanel({ d, onClose }: { d: Device; onClose: () => void }) {
  const [tab, setTab] = useState<'info' | 'edit'>('info')
  return <Dialog side title={d.name} onClose={onClose}><Tabs label="Device view" value={tab} onChange={setTab} items={[['info', 'Details'], ['edit', 'Edit']]} /><div className="mt-5">{tab === 'info' ? <Info d={d} /> : <DeviceForm d={d} done={() => setTab('info')} removed={onClose} />}</div></Dialog>
}
export function DeviceMetrics({ d }: { d: Device }) {
  const s = useSettings().data, now = useNow(), st = viewStatus(d, s, now), stale = st === 'stale' || st === 'offline', m = d.metric_status, mem = memPct(d)
  return <div className="grid grid-cols-2 gap-x-5 gap-y-5 sm:grid-cols-3">
    <Metric label="Latency" value={d.latency_ms == null ? null : ms(d.latency_ms)} state={m.latency} stale={stale} sub={d.loss_pct != null ? `${d.loss_pct}% loss, ping` : undefined} />
    <Metric label="CPU" value={d.cpu_pct == null ? null : pct(d.cpu_pct)} state={m.cpu} stale={stale} />
    <Metric label="Memory" value={mem == null ? null : pct(mem)} state={m.memory} stale={stale} sub={mem != null ? `${bytes(d.mem_total_bytes! - d.mem_used_bytes!)} free` : undefined} />
    <Metric label="Uptime" value={d.uptime_s == null ? null : duration(d.uptime_s)} state={m.uptime} stale={stale} />
    <Metric label="Temperature" value={d.temperature_c == null ? null : `${d.temperature_c} °C`} state={m.temperature} stale={stale} />
    {d.driver === 'routeros' ? <Metric label="Connections" value={d.active_connections == null ? null : d.active_connections.toLocaleString()} state={m.connections} stale={stale} /> : d.category === 'switch' && <Metric label="PoE power" value={d.poe_used_w == null ? null : `${d.poe_used_w} W`} state={m.poe} stale={stale} />}
    {d.driver === 'routeros' && <Metric label="Voltage" value={d.voltage_v == null ? null : `${d.voltage_v} V`} state={m.voltage} stale={stale} />}
  </div>
}
function Info({ d }: { d: Device }) {
  const s = useSettings().data, now = useNow(), [h, setH] = useState('24'), series = useDeviceSeries(d.is_monitored ? d.id : undefined, Number(h)), ifs = useInterfaces().data?.filter((i) => i.device_id === d.id && i.running) ?? [], ips = useIps().data?.filter((i) => i.device_id === d.id && i.assignment === 'observed') ?? []
  const known = useWrite(() => supabase.from('devices').update({ is_known: true }).eq('id', d.id), ['devices', 'alerts', 'events'], `${d.name} marked as known`)
  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-4 border-b py-2 text-sm"><dt className="text-dim">{k}</dt><dd className="min-w-0 break-words text-right">{v || <None />}</dd></div>
  return <div className="space-y-3.5 md:space-y-[18px]">
    <div className="flex flex-wrap items-center gap-2"><StatusPill status={viewStatus(d, s, now)} />{d.status_since && <span className="text-sm text-dim">since {when(d.status_since)}</span>}{!d.is_known && <><Badge tone="warn">Not yet recognised</Badge><button className="btn" disabled={known.isPending} onClick={() => known.mutate(undefined)}>Mark as known</button></>}</div>
    {d.status_reason && <p className="text-sm text-dim">{d.status_reason}</p>}
    {d.is_monitored && <DeviceMetrics d={d} />}
    {(['routeros', 'snmp', 'hikvision', 'pihole'].includes(d.driver) || (isRuijie(d) && ['switch', 'access_point'].includes(d.category))) && <Link to={`/devices/${d.id}`} className="btn btn-main w-full">{d.driver === 'routeros' ? 'Ports, DHCP and firewall' : d.driver === 'hikvision' ? 'Disks and recording' : d.driver === 'pihole' ? 'Blocking and totals' : d.category === 'access_point' ? 'Wireless and all details' : 'Ports and all details'}</Link>}
    <dl>{row('IP address', d.ip && <Mono>{d.ip}</Mono>)}{row('MAC address', d.mac && <Mono>{d.mac}</Mono>)}{row('Type', CATEGORY_LABEL[d.category])}{row('Manufacturer', d.vendor)}{row('Model', d.model)}{row('Firmware', d.firmware)}{row('Hostname', d.hostname)}{row('Location', d.location)}{row('Monitoring', d.is_monitored ? DRIVER[d.driver] : 'Seen in scans only')}{row('Last seen', ago(d.last_seen_at, now))}{row('Last checked', d.is_monitored ? ago(d.last_checked_at, now) : 'By scan')}{row('Notes', d.notes)}</dl>
    {d.is_monitored && <div><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg">Latency</h3><Tabs label="Time range" value={h} onChange={setH} items={RANGES} /></div><TimeChart q={series} rows={series.data ?? []} hours={Number(h)} height={180} fmt={ms} series={[{ key: 'latency_ms', name: 'Latency', color: 'var(--down)' }]} />{series.data?.some((x) => x.cpu_pct != null) && <><h3 className="mb-2 mt-6 text-lg">CPU and memory</h3><TimeChart rows={series.data} hours={Number(h)} height={180} max={100} fmt={(v) => `${Math.round(v)}%`} series={[{ key: 'cpu_pct', name: 'CPU', color: 'var(--down)' }, { key: 'mem_pct', name: 'Memory', color: 'var(--third)' }]} /></>}</div>}
    {ifs.length > 0 && <div><h3 className="mb-2 text-lg">Active interfaces</h3><ul className="text-sm">{ifs.map((i) => <li key={i.id} className="num flex flex-wrap justify-between gap-x-3 border-b py-1.5"><Mono>{i.name}</Mono><span className="text-dim">{!isFresh(i.collected_at, s, now) ? 'Stale' : i.rx_bps == null ? 'Measuring' : `${bps(i.rx_bps)} in, ${bps(i.tx_bps)} out`}</span></li>)}</ul></div>}
    {ips.length > 0 && <div><h3 className="mb-2 text-lg">Address history</h3><ul className="text-sm">{ips.map((i) => <li key={i.id} className="flex justify-between gap-3 border-b py-1.5"><Mono>{i.ip}</Mono><span className="text-dim">{when(i.first_seen_at)} to {when(i.last_seen_at)}</span></li>)}</ul></div>}
  </div>
}
export function DeviceForm({ d, done, removed, preset }: { d?: Device; done: () => void; removed?: () => void; preset?: Partial<Device> }) {
  const { net } = useNet(), init = { name: '', category: 'unknown', driver: 'ping', is_monitored: true, ...preset, ...d }, [sure, setSure] = useState(false)
  const save = useWrite((v: Record<string, unknown>) => (d ? supabase.from('devices').update(v).eq('id', d.id) : supabase.from('devices').insert({ ...v, network_id: net.id, is_known: true })), ['devices', 'alerts'], 'Device saved')
  const del = useWrite(async () => { check(await supabase.from('devices').delete().eq('id', d!.id).select('id')); return { error: null } }, ['devices', 'device_connections', 'device_interfaces'], 'Device deleted')
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), t = (k: string) => String(f.get(k) ?? '').trim() || null; save.mutate({ name: t('name'), category: t('category'), icon: t('icon'), ip: t('ip'), mac: t('mac'), vendor: t('vendor'), model: t('model'), location: t('location'), notes: t('notes'), driver: t('driver'), is_monitored: f.get('mon') === 'on', name_locked: true }, { onSuccess: done }) }}>
    <Field label="Name">{(id) => <input id={id} name="name" className="field" defaultValue={init.name} required maxLength={120} />}</Field>
    <div className="grid grid-cols-2 gap-4"><Field label="Type">{(id) => <Select id={id} name="category" label="Type" defaultValue={init.category} options={CATEGORIES.map((c) => [c, CATEGORY_LABEL[c] ?? c] as const)} />}</Field><Field label="Icon">{(id) => <Select id={id} name="icon" label="Icon" defaultValue={init.icon ?? ''} options={[['', 'Match type'], ...Object.keys(ICONS).map((c) => [c, CATEGORY_LABEL[c as keyof typeof CATEGORY_LABEL] ?? 'Cloud'] as const)]} />}</Field>
      <Field label="IP address">{(id) => <input id={id} name="ip" className="field num" defaultValue={init.ip ?? ''} placeholder="192.168.88.10" pattern="\d{1,3}(\.\d{1,3}){3}" title="IPv4 address" />}</Field><Field label="MAC address">{(id) => <input id={id} name="mac" className="field num" defaultValue={init.mac ?? ''} pattern="([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}" title="aa:bb:cc:dd:ee:ff" />}</Field>
      <Field label="Manufacturer">{(id) => <input id={id} name="vendor" className="field" defaultValue={init.vendor ?? ''} />}</Field><Field label="Model">{(id) => <input id={id} name="model" className="field" defaultValue={init.model ?? ''} />}</Field></div>
    <Field label="Location">{(id) => <input id={id} name="location" className="field" defaultValue={init.location ?? ''} placeholder="Front gate" />}</Field><Field label="Notes">{(id) => <textarea id={id} name="notes" rows={2} className="field" defaultValue={init.notes ?? ''} />}</Field>
    <Field label="Read details with" hint="Logins for RouterOS, SNMP, recorders and Pi-hole are kept only in the agent's .env file.">{(id) => <Select id={id} name="driver" label="Read details with" defaultValue={init.driver} options={Object.entries(DRIVER)} />}</Field>
    <label className="flex items-center gap-2"><input type="checkbox" name="mon" className="switch" defaultChecked={init.is_monitored} />Check this device every polling cycle</label>
    <div className="flex flex-wrap gap-2 pt-2"><button className="btn btn-main" disabled={save.isPending}>{d ? 'Save device' : 'Add device'}</button>{d && (sure ? <button type="button" className="btn btn-danger" disabled={del.isPending} onClick={() => del.mutate(undefined, { onSuccess: removed })}>Delete device and its history</button> : <button type="button" className="btn btn-danger" onClick={() => setSure(true)}>Delete</button>)}</div>
  </form>
}
