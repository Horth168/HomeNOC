import { useState } from 'react'
import { useDevices, useInterfaces, useNow, useSettings, useTraffic } from '../lib/data'
import type { Device, Iface } from '../lib/types'
import { ago, bps, ipSort, ms, when } from '../lib/format'
import { isFresh, viewStatus } from '../lib/status'
import { Badge, DeviceTile, Dialog, Empty, Load, Mono, None, RANGES, Stat, StatusPill, Table, Tabs, type Col } from './ui'
import { CATEGORY_LABEL } from '../lib/types'
import { DevicePanel } from './DevicePanel'
import { TimeChart, TRAFFIC } from './charts'

export function DeviceTable({ rows, empty, search = 'Search devices', extra, filters, mark }: { /** Extra words on the phone card, where the extra columns do not fit. */ mark?: (d: Device) => string | undefined; rows: Device[]; empty: React.ReactNode; search?: string; extra?: Col<Device>[]; filters?: React.ReactNode }) {
  const s = useSettings().data, now = useNow(), [open, setOpen] = useState<string>(), all = useDevices().data, cur = open ? all?.find((d) => d.id === open) : undefined
  const cols: Col<Device>[] = [
    { key: 'name', head: 'Device', sort: (d) => d.name.toLowerCase(), text: (d) => `${d.name} ${d.hostname ?? ''} ${d.vendor ?? ''} ${d.model ?? ''} ${d.location ?? ''}`, cell: (d) => <span className="inline-flex items-center gap-3"><DeviceTile d={d} size={28} />{d.name}{!d.is_known && <Badge tone="warn">New</Badge>}</span> },
    { key: 'status', head: 'Status', sort: (d) => viewStatus(d, s, now), text: (d) => viewStatus(d, s, now), cell: (d) => <StatusPill status={viewStatus(d, s, now)} title={d.status_reason} /> },
    { key: 'ip', head: 'IP address', sort: (d) => ipSort(d.ip), text: (d) => d.ip ?? '', cell: (d) => (d.ip ? <Mono>{d.ip}</Mono> : <None />) },
    ...(extra ?? [{ key: 'mac', head: 'MAC address', text: (d: Device) => d.mac ?? '', cell: (d: Device) => (d.mac ? <Mono>{d.mac}</Mono> : <None />) }, { key: 'cat', head: 'Type', sort: (d: Device) => d.category, text: (d: Device) => CATEGORY_LABEL[d.category] ?? '', cell: (d: Device) => CATEGORY_LABEL[d.category] }, { key: 'vendor', head: 'Manufacturer', sort: (d: Device) => d.vendor ?? '~', cell: (d: Device) => d.vendor ?? <None /> }]),
    { key: 'lat', head: 'Latency', num: true, sort: (d) => d.latency_ms ?? 1e9, cell: (d) => (d.is_monitored && isFresh(d.last_checked_at, s, now) && d.latency_ms != null ? ms(d.latency_ms) : <None why={d.is_monitored ? 'No current reading' : 'Not checked every cycle'} />) },
    { key: 'seen', head: 'Last seen', sort: (d) => -Date.parse(d.last_seen_at ?? '1970'), cell: (d) => <span title={when(d.last_seen_at)} className="whitespace-nowrap">{ago(d.last_seen_at, now)}</span> },
  ]
  return <>{<Table rows={rows} cols={cols} id={(d) => d.id} onRow={(d) => setOpen(d.id)} mobile={(d) => ({ icon: <DeviceTile d={d} />, title: <>{d.name}{!d.is_known && <> <Badge tone="warn">New</Badge></>}</>, sub: [mark?.(d), d.ip, d.is_monitored && isFresh(d.last_checked_at, s, now) && d.latency_ms != null ? ms(d.latency_ms) : null].filter(Boolean).join(' · '), end: <StatusPill status={viewStatus(d, s, now)} /> })} search={search} empty={empty} filters={filters} />}{cur && <DevicePanel key={cur.id} d={cur} onClose={() => setOpen(undefined)} />}</>
}
export function InterfaceTable({ deviceId, withDevice, poe, filters, only }: { deviceId?: string; withDevice?: boolean; poe?: boolean; filters?: React.ReactNode; only?: (i: Iface) => boolean }) {
  const q = useInterfaces(), devs = useDevices().data, s = useSettings().data, now = useNow(), [open, setOpen] = useState<string>(), name = (id: string) => devs?.find((d) => d.id === id)?.name ?? '', dev = devs?.find((d) => d.id === deviceId)
  const rate = (i: Iface, v: number | null) => (!isFresh(i.collected_at, s, now) ? <None why="Stale" /> : i.running == null ? <None why="Not reported" /> : !i.running ? <span className="text-dim">Down</span> : v == null ? <span className="text-dim" title="A rate needs two readings">Measuring</span> : bps(v))
  const cols: Col<Iface>[] = [
    { key: 'name', head: 'Interface', sort: (i) => i.name.replace(/\d+/g, (n) => n.padStart(4, '0')), text: (i) => `${i.name} ${i.comment ?? ''} ${i.neighbor ?? ''} ${name(i.device_id)}`, cell: (i) => <span className="inline-flex items-center gap-2"><Mono>{i.name}</Mono>{i.is_wan && <Badge tone="accent">WAN</Badge>}</span> },
    ...(withDevice ? [{ key: 'dev', head: 'Device', sort: (i: Iface) => name(i.device_id), cell: (i: Iface) => name(i.device_id) }] : []),
    { key: 'run', head: 'Link', sort: (i) => (i.running ? 0 : i.disabled ? 2 : 1), cell: (i) => (!isFresh(i.collected_at, s, now) ? <StatusPill status="stale" /> : <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full" style={{ background: `var(--${i.running ? 'ok' : 'idle'})` }} />{i.running ? 'Up' : i.disabled ? 'Disabled' : i.running == null ? 'Not reported' : 'Down'}</span>) },
    { key: 'type', head: 'Type', sort: (i) => i.if_type ?? '', text: (i) => i.if_type ?? '', cell: (i) => i.if_type ?? <None /> },
    { key: 'speed', head: 'Speed', num: true, sort: (i) => -(i.speed_bps ?? 0), cell: (i) => (i.speed_bps ? bps(i.speed_bps) : <None />) },
    { key: 'dup', head: 'Duplex', cell: (i) => (i.full_duplex == null ? <None /> : i.full_duplex ? 'Full' : 'Half') },
    { key: 'rx', head: 'Receiving', num: true, sort: (i) => -(i.rx_bps ?? -1), cell: (i) => rate(i, i.rx_bps) }, { key: 'tx', head: 'Sending', num: true, sort: (i) => -(i.tx_bps ?? -1), cell: (i) => rate(i, i.tx_bps) },
    { key: 'err', head: 'Errors in / out', num: true, sort: (i) => -((i.rx_errors ?? 0) + (i.tx_errors ?? 0)), cell: (i) => (i.rx_errors == null && i.tx_errors == null ? <None why="Not reported" /> : `${i.rx_errors?.toLocaleString() ?? 'n/a'} / ${i.tx_errors?.toLocaleString() ?? 'n/a'}`) },
    ...(poe ? [{ key: 'poe', head: 'PoE', cell: (i: Iface) => (i.poe_enabled == null && !i.poe_status ? <None why="Not reported" /> : `${i.poe_enabled === false ? 'Off' : 'On'}${i.poe_status ? `, ${i.poe_status}` : ''}`) }, { key: 'pw', head: 'PoE power', num: true, sort: (i: Iface) => -(i.poe_power_w ?? 0), cell: (i: Iface) => (i.poe_power_w == null ? <None why="Per-port power is not in the standard MIB" /> : `${i.poe_power_w} W`) }] : []),
    { key: 'nb', head: 'Connected to', text: (i) => i.neighbor ?? '', cell: (i) => i.neighbor ?? <None /> },
  ]
  return <Load q={q} h={300}>{(all) => { const rows = all.filter((i) => (!deviceId || i.device_id === deviceId) && (!only || only(i))), cur = all.find((i) => i.id === open)
    return <><Table rows={rows} cols={cols} id={(i) => i.id} onRow={(i) => setOpen(i.id)} mobile={(i) => ({ title: <>{i.name}{i.is_wan && <> <Badge tone="accent">WAN</Badge></>}</>, sub: [withDevice && name(i.device_id), i.running && i.speed_bps ? bps(i.speed_bps) : null, i.neighbor].filter(Boolean).join(' · '), end: !isFresh(i.collected_at, s, now) ? 'Stale' : i.running == null ? 'Not reported' : !i.running ? 'Down' : i.rx_bps == null ? 'Measuring' : <><span className="block">↓ {bps(i.rx_bps)}</span><span className="block">↑ {bps(i.tx_bps)}</span></> })} search="Search interfaces" filters={filters} initial={['name', 1]} empty={<Empty title="No interface data yet">{dev?.metric_status.interfaces?.reason ?? dev?.status_reason ?? 'Interfaces appear once the agent can read a device through RouterOS or SNMP.'}</Empty>} />{cur && <InterfacePanel i={cur} device={name(cur.device_id)} onClose={() => setOpen(undefined)} />}</> }}</Load>
}
function InterfacePanel({ i, device, onClose }: { i: Iface; device: string; onClose: () => void }) {
  const [h, setH] = useState('1'), q = useTraffic(i.id, Number(h)), s = useSettings().data, now = useNow(), fresh = isFresh(i.collected_at, s, now), rate = (v: number | null) => fresh && v != null ? bps(v) : fresh ? 'Measuring' : 'No current reading'
  return <Dialog side title={`${device} ${i.name}`} onClose={onClose}><div className="space-y-6"><div className="grid grid-cols-2 gap-5"><Stat label="Receiving" value={rate(i.rx_bps)} missing={!fresh || i.rx_bps == null} /><Stat label="Sending" value={rate(i.tx_bps)} missing={!fresh || i.tx_bps == null} /></div>
    <div><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg">Traffic</h3><Tabs label="Time range" value={h} onChange={setH} items={RANGES} /></div><TimeChart q={q} area rows={q.data ?? []} hours={Number(h)} fmt={bps} height={220} series={i.is_wan ? TRAFFIC : [{ ...TRAFFIC[0]!, name: 'Received' }, { ...TRAFFIC[1]!, name: 'Sent' }]} />{!i.is_wan && <p className="mt-2 text-[13px] text-dim">Directions are from the port's point of view: received means coming into this device.</p>}</div>
    <dl className="text-sm">{([['Comment', i.comment], ['MAC address', i.mac], ['Link speed', i.speed_bps && bps(i.speed_bps)], ['Last link change', i.last_change_at && when(i.last_change_at)], ['Neighbour', i.neighbor], ['Collected', when(i.collected_at)], ['Source', i.source]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-b py-2"><dt className="text-dim">{k}</dt><dd className="text-right">{v || <None />}</dd></div>)}</dl></div></Dialog>
}
