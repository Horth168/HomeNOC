import { useMemo, useState } from 'react'
import { Plus, Radar, Search } from 'lucide-react'
import { useAgentState, useConnections, useDevices, useMain, useNet, useNow, useSettings, useWrite } from '../lib/data'
import { supabase } from '../lib/supabase'
import { CATEGORIES, CATEGORY_LABEL, type Device } from '../lib/types'
import { viewStatus } from '../lib/status'
import { buildTree, homeTree, keepMatches } from '../lib/topology'
import { Dialog, Empty, Load, Page, Panel, Problem, Tabs } from '../components/ui'
import { DeviceTable } from '../components/tables'
import { DeviceTree } from '../components/DeviceTree'
import { DeviceForm } from '../components/DevicePanel'
import { Select } from '../components/Select'

export default function Devices() {
  const q = useDevices(), links = useConnections(), main = useMain().router?.id, s = useSettings().data, { net } = useNet(), { state } = useAgentState(), now = useNow(), [view, setView] = useState<'tree' | 'list'>('tree'), [text, setText] = useState(''), [cat, setCat] = useState(''), [st, setSt] = useState(''), [add, setAdd] = useState(false)
  const scan = useWrite(() => supabase.from('monitoring_settings').update({ scan_requested_at: new Date().toISOString() }).eq('network_id', net.id), ['monitoring_settings'], 'Scan requested. New results appear within two polling cycles.')
  const tree = useMemo(() => homeTree(buildTree(q.data ?? [], links.data ?? [], main)), [q.data, links.data, main])
  const picked = (d: Device) => (!cat || d.category === cat) && (!st || (st === 'new' ? !d.is_known : viewStatus(d, s, now) === st))
  const word = text.trim().toLowerCase(), hit = (d: Device) => picked(d) && (!word || [d.name, d.hostname, d.ip, d.mac, d.vendor, d.model, d.location].some((v) => v?.toLowerCase().includes(word)))
  const filters = <><Select label="Type" className="flex-1 basis-32 sm:w-40 sm:flex-none" value={cat} onChange={setCat} options={[['', 'All types'], ...CATEGORIES.map((c) => [c, CATEGORY_LABEL[c] ?? c] as const)]} /><Select label="Status" className="flex-1 basis-32 sm:w-44 sm:flex-none" value={st} onChange={setSt} options={[['', 'Any status'], ['online', 'Online'], ['offline', 'Offline'], ['warning', 'Warning'], ['stale', 'Stale data'], ['new', 'Not yet recognised']]} /></>
  const none = <Empty title="No devices here">Change the filters, start a scan, or add a device by hand.</Empty>
  return <Page title="Devices" intro={s?.scan_cidrs.length ? `Scanning ${s.scan_cidrs.join(', ')} every ${s.scan_interval_min} minutes.` : 'No subnet is set for scanning. Add one in Settings.'} actions={<><button className="btn" disabled={state !== 'online' || !s?.scan_cidrs.length || !s.scan_enabled || scan.isPending} title={state !== 'online' ? 'Needs a running agent' : undefined} onClick={() => scan.mutate(undefined)}><Radar size={16} />Scan now</button><button className="btn btn-main" onClick={() => setAdd(true)}><Plus size={16} />Add device</button></>}>
    <Tabs label="View" value={view} onChange={setView} items={[['tree', 'By connection'], ['list', 'Full list']]} />
    <Panel flush className="pt-1"><Load q={q} h={400}>{(rows) => {
      if (view === 'list') return <DeviceTable rows={rows.filter(picked)} empty={none} filters={filters} />
      if (links.error && !links.data) return <div className="p-4"><Problem error={links.error} retry={() => void links.refetch()} /></div>
      const roots = keepMatches(tree.roots, hit), loose = tree.loose.filter(hit), internet = tree.internet.filter(hit)
      return <><div className="flex flex-wrap items-center gap-2 p-4"><label className="relative min-w-full flex-1 sm:min-w-48 sm:max-w-sm"><Search size={16} className="absolute left-3.5 top-3.5 text-dim" /><span className="sr-only">Search devices</span><input className="field pl-10" placeholder="Search devices" value={text} onChange={(e) => setText(e.target.value)} /></label>{filters}</div>
        {!links.data ? <div className="px-4 pb-4"><div className="sk" style={{ height: 300 }} role="status" aria-label="Loading" /></div> : <DeviceTree roots={roots} loose={loose} internet={internet} empty={none} force={!!(word || cat || st)} />}</>
    }}</Load></Panel>
    {add && <Dialog title="Add device" onClose={() => setAdd(false)}><DeviceForm done={() => setAdd(false)} /></Dialog>}
  </Page>
}
