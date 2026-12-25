import { Link, useParams } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { useDevices, useNow, useSettings } from '../lib/data'
import { isRuijie, viewStatus } from '../lib/status'
import { Empty, Load, Page, Panel, StatusPill } from '../components/ui'
import { DeviceMetrics } from '../components/DevicePanel'
import { RecorderPanels } from '../components/Recorder'
import { PiholePanel } from '../components/PiholePanel'
import { InterfaceTable } from '../components/tables'
import { RouterDetails } from './Mikrotik'
import { ApDetails, SwitchDetails } from './Ruijie'

/** One device in full. MikroTik and Ruijie equipment get their own sections here instead of their own pages. */
export default function DevicePage() {
  const { id } = useParams(), q = useDevices(), s = useSettings().data, now = useNow(), d = q.data?.find((x) => x.id === id)
  return <Page title={d?.name ?? 'Device'} intro={<Link to="/devices" className="link inline-flex min-h-11 items-center gap-1 font-semibold"><ChevronLeft size={17} aria-hidden />All devices</Link>}><Load q={q}>{() => {
    if (!d) return <Panel><Empty title="Device not found">It was deleted, or it belongs to another network.</Empty></Panel>
    if (d.driver === 'routeros') return <RouterDetails key={d.id} d={d} />
    if (isRuijie(d) && d.category === 'switch') return <SwitchDetails d={d} />
    if (isRuijie(d) && d.category === 'access_point') return <ApDetails d={d} />
    return <><Panel title="Health" note={[d.vendor, d.model, d.ip].filter(Boolean).join(', ')} actions={<StatusPill status={viewStatus(d, s, now)} title={d.status_reason} />}>{d.status_reason && <p className="mb-4 max-w-[75ch] text-sm text-dim">{d.status_reason}</p>}<DeviceMetrics d={d} /></Panel>{d.driver === 'hikvision' && <RecorderPanels d={d} />}{d.driver === 'pihole' && <PiholePanel d={d} />}{d.driver === 'snmp' && <Panel title="Ports" flush><InterfaceTable deviceId={d.id} poe={d.metric_status.poe?.state === 'live'} /></Panel>}</>
  }}</Load></Page>
}
