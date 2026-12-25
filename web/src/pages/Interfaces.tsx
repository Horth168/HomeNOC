import { useState } from 'react'
import { useDevices, useInterfaces } from '../lib/data'
import type { Iface } from '../lib/types'
import { Page, Panel, Stat } from '../components/ui'
import { InterfaceTable } from '../components/tables'
import { Select } from '../components/Select'
export default function Interfaces() {
  const q = useInterfaces(), ifs = q.data ?? [], devs = useDevices().data ?? [], [dev, setDev] = useState(''), [f, setF] = useState('up'), phys = ifs.filter((i) => i.if_type === 'ether'), have = new Set(ifs.map((i) => i.device_id)), n = (f: (i: Iface) => unknown) => ({ value: !q.data ? (q.error ? 'Not available' : 'Loading') : ifs.length ? phys.filter(f).length : 'Not available', missing: !ifs.length })
  return <Page title="Interfaces & Ports" intro="Every port the agent can read, on every router and switch."><Panel><div className="grid grid-cols-2 gap-5 sm:grid-cols-4"><Stat label="Physical ports" {...n(() => true)} /><Stat label="Links up" {...n((i) => i.running)} /><Stat label="Ports with errors" {...n((i) => (i.rx_errors ?? 0) + (i.tx_errors ?? 0) > 0)} sub="Since the last counter reset" /><Stat label="Running below 1 Gbps" {...n((i) => i.running && i.speed_bps && i.speed_bps < 1e9)} sub="Often a cable or an older device" /></div></Panel>
    <Panel flush className="pt-1"><InterfaceTable withDevice poe deviceId={dev || undefined} only={(i) => f === 'all' || (f === 'up' ? !!i.running : (i.rx_errors ?? 0) + (i.tx_errors ?? 0) > 0)} filters={<><Select label="Device" className="flex-1 basis-32 sm:w-48 sm:flex-none" value={dev} onChange={setDev} options={[['', 'All devices'], ...devs.filter((d) => have.has(d.id)).map((d) => [d.id, d.name] as const)]} /><Select label="Show" className="flex-1 basis-32 sm:w-48 sm:flex-none" value={f} onChange={setF} options={[['up', 'Links that are up'], ['all', 'All interfaces'], ['err', 'With errors']]} /></>} /></Panel></Page>
}
