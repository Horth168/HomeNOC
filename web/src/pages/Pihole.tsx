import { Link } from 'react-router-dom'
import { useDevices } from '../lib/data'
import { Empty, Load, Page, Panel } from '../components/ui'
import { PiholePanel } from '../components/PiholePanel'

export default function PiholePage() {
  const q = useDevices()
  return <Page title="Pi-hole" intro="Ad and scam blocking for your whole home. HomeNOC shows totals only, never which websites were visited."><Load q={q}>{(all) => {
    const list = all.filter((d) => d.driver === 'pihole' && d.is_monitored)
    return list.length ? <>{list.map((d) => <PiholePanel key={d.id} d={d} />)}</> : <Panel><Empty title="No Pi-hole connected yet" action={<Link to="/devices" className="btn mt-2">Open Devices</Link>}>Save its app password for the agent first. Then open the device that runs Pi-hole, choose Edit, and set Read details with to Pi-hole.</Empty></Panel>
  }}</Load></Page>
}
