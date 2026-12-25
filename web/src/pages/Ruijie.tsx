import { useNow, useSettings } from '../lib/data'
import type { Device } from '../lib/types'
import { radiosOf, viewStatus } from '../lib/status'
import { Bar, Metric, Panel, StatusPill } from '../components/ui'
import { DeviceMetrics } from '../components/DevicePanel'
import { InterfaceTable } from '../components/tables'

const Head = ({ d }: { d: Device }) => { const s = useSettings().data, now = useNow(); return <StatusPill status={viewStatus(d, s, now)} title={d.status_reason} /> }
const why = (d: Device, k: string) => d.metric_status[k] ?? { state: 'unavailable' as const, source: 'snmp', reason: d.metric_status.cpu?.reason ?? 'No SNMP reading received yet' }
export function SwitchDetails({ d }: { d: Device }) {
  const b = d.poe_budget_w, u = d.poe_used_w, has = b != null && u != null && b > 0, s = useSettings().data, now = useNow(), stale = !['online', 'warning'].includes(viewStatus(d, s, now))
  return <><Panel title="Health" note={[d.model, d.ip].filter(Boolean).join(', ')} actions={<Head d={d} />}>{d.status_reason && <p className="mb-4 max-w-[75ch] text-sm text-dim">{d.status_reason}</p>}<DeviceMetrics d={d} />
    <h3 className="mb-3 mt-7 text-lg">Power over Ethernet</h3><div className="grid grid-cols-2 gap-5 sm:grid-cols-3"><Metric stale={stale} label="Power budget" value={b == null ? null : `${b} W`} state={why(d, 'poe')} /><Metric stale={stale} label="Power used" value={u == null ? null : `${u} W`} state={why(d, 'poe')} /><Metric stale={stale} label="Remaining" value={has ? `${Math.round(b - u)} W` : null} state={why(d, 'poe')} /></div>{has && !stale && <div className="mt-4 max-w-md"><Bar label="PoE budget used" value={u} max={b} tone={u / b > 0.9 ? 'crit' : u / b > 0.75 ? 'warn' : 'accent'} /></div>}</Panel>
    <Panel title="Ports" flush><InterfaceTable deviceId={d.id} poe /></Panel></>
}
export function ApDetails({ d }: { d: Device }) {
  const radios = radiosOf(d, useSettings().data, useNow())
  const none = (k: string, r: string) => ({ ...why(d, k), state: 'unavailable' as const, reason: r })
  const R = 'Shown on the Ruijie web page; HomeNOC does not read it'
  return <Panel title="Health" note={[d.model, d.ip].filter(Boolean).join(', ')} actions={<Head d={d} />}>{d.status_reason && <p className="mb-4 text-sm text-dim">{d.status_reason}</p>}<DeviceMetrics d={d} /><h3 className="mb-3 mt-7 text-lg">Wireless</h3><div className="grid grid-cols-2 gap-5 sm:grid-cols-3">{[['Connected clients', 'clients'], ['Network names (SSID)', 'radio'], ['Signal quality', 'radio']].map(([l, k]) => <Metric key={l} label={l!} value={null} state={none(k!, R)} />)}{['2.4 GHz', '5 GHz'].map((b) => { const r = radios?.find((x) => x.band === b); return <Metric key={b} label={`${b} channel`} value={r ? String(r.channel) : null} sub={r?.width_mhz ? `${r.width_mhz} MHz wide` : undefined} state={!radios && d.metric_status.radio?.state === 'live' ? none('radio', 'The last reading is too old') : why(d, 'radio')} /> })}<Metric label="Firmware" value={d.firmware} sub={d.firmware && d.metric_status.firmware?.state !== 'live' ? 'From your inventory, not read live' : undefined} state={none('firmware', R)} /></div></Panel>
}
