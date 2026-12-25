import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useDevices, useNow, useSettings } from '../lib/data'
import type { Device } from '../lib/types'
import { isFresh, recorderView, recordingSummary, viewStatus } from '../lib/status'
import { Dialog, Empty, Load, None, Page, Panel, Stat, type Col } from '../components/ui'
import { DeviceTable } from '../components/tables'
import { RecorderPanels, RecordingBadge, recordingWord } from '../components/Recorder'
import { DeviceForm } from '../components/DevicePanel'
const extra: Col<Device>[] = [{ key: 'loc', head: 'Location', sort: (d) => d.location ?? '~', text: (d) => d.location ?? '', cell: (d) => d.location ?? <span className="text-dim">Not set</span> }, { key: 'loss', head: 'Packet loss', num: true, sort: (d) => -(d.loss_pct ?? -1), cell: (d) => <Loss d={d} /> }]
function Loss({ d }: { d: Device }) { const s = useSettings().data, now = useNow(); return d.loss_pct == null || !isFresh(d.last_checked_at, s, now) ? <None why="No current reading" /> : <>{d.loss_pct}%</> }
export default function Cctv() {
  const q = useDevices(), s = useSettings().data, now = useNow(), [add, setAdd] = useState(false)
  return <Page title="CCTV & NVR" intro="Your cameras, recorder, disks and recordings. HomeNOC never asks for camera passwords and does not show video." actions={<button className="btn btn-main" onClick={() => setAdd(true)}><Plus size={16} />Add camera</button>}><Load q={q}>{(all) => {
    const cams = all.filter((d) => d.category === 'camera'), nvr = all.filter((d) => d.category === 'nvr'), read = nvr.filter((d) => d.driver === 'hikvision' && d.is_monitored), views = read.map((d) => recorderView(d, s, now)), chans = views.flatMap((v) => v.channels ?? []), sum = recordingSummary(views), on = (d: Device) => chans.find((c) => c.ip && c.ip === d.ip), gap = views.some((v) => !v.channels) ? 'A recorder could not be read' : 'Not on a recorder that HomeNOC reads', up = (l: Device[]) => l.filter((d) => ['online', 'warning'].includes(viewStatus(d, s, now))).length
    return <><Panel><div className="grid grid-cols-2 gap-5 sm:grid-cols-4"><Stat label="Cameras online" value={`${up(cams)} of ${cams.length}`} /><Stat label="Recorders online" value={`${up(nvr)} of ${nvr.length}`} /><Stat label="Cameras losing packets" value={cams.filter((d) => (d.loss_pct ?? 0) > 0 && viewStatus(d, s, now) === 'warning').length} /><Stat label="Being recorded" value={sum.value ?? 'Not available'} missing={!sum.value} sub={sum.note} /></div></Panel><Panel title="Recorder" flush><DeviceTable rows={nvr} extra={extra} search="" empty={<Empty title="No recorder in the inventory" />} /></Panel>{read.map((d) => <RecorderPanels key={d.id} d={d} />)}<Panel title="Cameras" flush><DeviceTable rows={cams} mark={(d) => { const c = on(d); return c && recordingWord(c) }} extra={chans.length ? [{ key: 'rec', head: 'On the recorder', text: (d) => on(d)?.name ?? '', cell: (d) => { const c = on(d); return c ? <span className="inline-flex items-center gap-2">{c.name}<RecordingBadge c={c} /></span> : <None why={gap} /> } }, ...extra] : extra} search="Search cameras" empty={<Empty title="No cameras in the inventory">Add one by its IP address.</Empty>} /></Panel></>
  }}</Load>{add && <Dialog title="Add camera" onClose={() => setAdd(false)}><DeviceForm preset={{ category: 'camera', vendor: 'Hikvision' }} done={() => setAdd(false)} /></Dialog>}</Page>
}
