import { useNow, useSettings } from '../lib/data'
import { bytes } from '../lib/format'
import { diskUse, recorderView, recordingSummary, type Channel, type Disk } from '../lib/status'
import type { Device } from '../lib/types'
import { Badge, Bar, Empty, Mono, Panel } from './ui'

const DISK: Record<string, string> = { ok: 'Healthy', online: 'Healthy', idle: 'Healthy, sleeping', error: 'Error', unformatted: 'Not formatted', offline: 'Offline', smartfailed: 'Failing its health check', formating: 'Being formatted', formatting: 'Being formatted' }
const MB = 1048576
function DiskRow({ k }: { k: Disk }) {
  const u = diskUse(k)
  return <li className="border-b px-5 py-3 last:border-0"><div className="flex items-center justify-between gap-4"><span className="min-w-0 truncate font-semibold">{k.name}</span>{k.ok == null ? <Badge>Not reported</Badge> : <Badge tone={k.ok ? 'ok' : 'crit'}>{DISK[String(k.status).toLowerCase()] ?? String(k.status)}</Badge>}</div>
    {u ? <><p className="num mb-2 mt-1 text-sm">{bytes(u.used * MB)} of {bytes(u.total * MB)} used ({u.pct}%)</p><Bar value={u.pct} label={`Space used on ${k.name}`} /><p className="num mt-2 text-sm text-dim">{u.free ? `${bytes(u.free * MB)} free` : 'No free space left. A recorder normally reuses the oldest space.'}</p></> : k.capacity_mb != null && <p className="num mt-1 text-sm text-dim">{bytes(k.capacity_mb * MB)}. Used space not reported.</p>}</li>
}
export const recordingWord = (c: Channel) => (c.online === false ? 'No signal' : c.recording == null ? 'Not reported' : c.recording ? 'Recording' : 'Not recording')
export const RecordingBadge = ({ c }: { c: Channel }) => <Badge tone={c.online === false ? 'crit' : c.recording == null ? undefined : c.recording ? 'ok' : 'warn'}>{recordingWord(c)}</Badge>

/** What a Hikvision recorder says about its disks and cameras. An old reading is never shown as the current state. */
export function RecorderPanels({ d }: { d: Device }) {
  const v = recorderView(d, useSettings().data, useNow()), sum = recordingSummary([v]), unknown = v.channels?.filter((c) => c.recording == null).length
  return <><Panel title="Disks" note={d.name} flush>{!v.disks ? <Empty title="Disk status not available">{v.why.disks}</Empty> : !v.disks.length ? <Empty title="No disk found">The recorder reports no disk, so nothing is being recorded.</Empty> : <ul>{v.disks.map((k, i) => <DiskRow key={i} k={k} />)}</ul>}</Panel>
    <Panel title="Recording" note={sum.value ? `${sum.value} cameras are recording now${unknown ? `, ${unknown} not reported` : ''}` : d.name} flush>{!v.channels ? <Empty title="Recording status not available">{v.why.recording}</Empty> : !v.channels.length ? <Empty title="No cameras on this recorder" /> : <ul className="md:grid md:grid-cols-2">{v.channels.map((c) => <li key={c.no} className="flex items-center justify-between gap-4 border-b px-5 py-3"><span className="min-w-0"><span className="block truncate font-semibold">{c.name}</span>{c.ip && <span className="block text-sm text-dim"><Mono>{c.ip}</Mono></span>}</span><RecordingBadge c={c} /></li>)}</ul>}</Panel></>
}
