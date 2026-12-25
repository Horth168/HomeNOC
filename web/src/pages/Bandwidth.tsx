import { useState } from 'react'
import { useDaily, useDevices, useInterfaces, useMain, useNow, useSettings, useTraffic, useUsage } from '../lib/data'
import { bps, bytes } from '../lib/format'
import { isFresh } from '../lib/status'
import { Bar, Empty, Load, Page, Panel, Problem, RANGES, Skeleton, Stat, Tabs } from '../components/ui'
import { DailyBars, TimeChart, TRAFFIC } from '../components/charts'
import { SpeedTests } from '../components/SpeedTest'
import { Select } from '../components/Select'

export default function Bandwidth() {
  const { wan } = useMain(), ifs = useInterfaces(), devs = useDevices().data, s = useSettings().data, now = useNow(), [pick, setPick] = useState(''), [h, setH] = useState('24'), id = pick || wan?.id, cur = ifs.data?.find((i) => i.id === id), isWan = !!cur && cur.id === wan?.id
  const q = useTraffic(id, Number(h)), usage = useUsage(Number(h)), daily = useDaily(id, 30), u = usage.data?.find((x) => x.interface_id === id), dev = (x: string) => devs?.find((d) => d.id === x)?.name ?? ''
  const since = (n: number) => new Date(Date.now() - (n - 1) * 864e5).toLocaleDateString('en-CA')
  const fresh = cur && isFresh(cur.collected_at, s, now), sum = (n: number) => { const from = since(n); return (daily.data ?? []).filter((d) => d.day >= from).reduce((a, d) => a + d.rx_bytes + d.tx_bytes, 0) }
  const used = (n: number) => daily.data && !daily.data.some((d) => d.day >= since(n)) ? { value: 'Not available', missing: true } : daily.data ? { value: bytes(sum(n)) } : { value: daily.error ? 'Not available' : 'Loading', missing: true }
  const rank = (usage.data ?? []).map((x) => ({ ...x, i: ifs.data?.find((i) => i.id === x.interface_id) })).filter((x) => x.i && !['bridge', 'vlan', 'lag', 'bond'].includes(x.i.if_type ?? '')).sort((a, b) => b.rx_bytes + b.tx_bytes - a.rx_bytes - a.tx_bytes)
  const perDev = [...rank.reduce((m, x) => m.set(x.i!.device_id, (m.get(x.i!.device_id) ?? 0) + x.rx_bytes), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  const names: [string, string] = isWan ? ['Download', 'Upload'] : ['Received', 'Sent'], ser = TRAFFIC.map((x, i) => ({ ...x, name: names[i]! }))
  return <Page title="Bandwidth Analytics" intro="Rates come from interface byte counters: the change between two readings divided by the time between them." actions={<Tabs label="Time range" value={h} onChange={setH} items={RANGES} />}>
    <SpeedTests />
    {ifs.isPending ? <Skeleton h={400} /> : ifs.error && !ifs.data ? <Problem error={ifs.error} retry={() => void ifs.refetch()} /> : !ifs.data?.length ? <Panel><Empty title="No interface counters yet">Traffic appears once the agent can read a device through the RouterOS API or SNMP. Ping alone cannot measure bandwidth.</Empty></Panel> : <>
      <Panel title={cur ? `${dev(cur.device_id)} ${cur.name}` : 'Choose an interface'} note={cur ? (isWan ? 'Internet port: this is your real internet traffic.' : 'Local port: includes traffic between your own devices, so it is not internet usage.') : undefined} actions={<Select label="Interface" className="w-full sm:w-72" value={id ?? ''} onChange={setPick} options={ifs.data.filter((i) => i.running).map((i) => [i.id, `${dev(i.device_id)} ${i.name}${i.id === wan?.id ? ' (internet)' : ''}`] as const)} />}>
        <div className="mb-5 grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">{names.map((n, k) => { const v = fresh ? (k ? cur.tx_bps : cur.rx_bps) : null; return <Stat key={n} label={`${n} now`} value={v == null ? 'Not available' : bps(v)} missing={v == null} /> })}{([[`Average ${names[0].toLowerCase()}`, u?.rx_avg_bps], [`Average ${names[1].toLowerCase()}`, u?.tx_avg_bps], [`Peak ${names[0].toLowerCase()}`, u?.rx_peak_bps], [`Peak ${names[1].toLowerCase()}`, u?.tx_peak_bps]] as const).map(([l, v]) => <Stat key={l} label={l} value={v == null ? 'Not available' : bps(v)} missing={v == null} />)}</div>
        <TimeChart q={q} area rows={q.data ?? []} hours={Number(h)} fmt={bps} series={ser} height={280} /><div className="mt-6 grid gap-6 lg:grid-cols-2">{ser.map((x) => <div key={x.key}><h3 className="mb-2 text-lg">{x.name}</h3><TimeChart q={q} area rows={q.data ?? []} hours={Number(h)} fmt={bps} series={[x]} height={170} /></div>)}</div></Panel>
      <Panel title="Data used" note="Counted only while the agent was running, so totals can be lower than your provider's figure."><div className="mb-5 grid grid-cols-3 gap-5"><Stat label="Today" {...used(1)} /><Stat label="Last 7 days" {...used(7)} /><Stat label="Last 30 days" {...used(30)} /></div><DailyBars q={daily} rows={daily.data ?? []} /></Panel>
      <div className="grid gap-5 lg:grid-cols-2"><Panel title="Busiest interfaces" note="Physical ports only, received plus sent"><Load q={usage}>{() => <Rank rows={rank.slice(0, 8).map((x) => [x.interface_id, `${dev(x.i!.device_id)} ${x.i!.name}`, x.rx_bytes + x.tx_bytes])} />}</Load></Panel><Panel title="Busiest network equipment" note="Data received across all physical ports"><Load q={usage}>{() => <Rank rows={perDev.slice(0, 8).map(([k, v]) => [k, dev(k), v])} />}</Load><p className="mt-4 text-sm text-dim">Usage per phone, laptop or camera is not shown: port counters add up everything behind a port, so HomeNOC cannot tell which device used it.</p></Panel></div></>}
  </Page>
}
const Rank = ({ rows }: { rows: [string, string, number][] }) => rows.length ? <ol className="space-y-3">{rows.map(([k, n, v]) => <li key={k}><div className="mb-1 flex justify-between gap-3 text-sm"><span className="truncate">{n}</span><span className="num">{bytes(v)}</span></div><Bar label={n} value={v} max={rows[0]![2] || 1} tone="down" /></li>)}</ol> : <p className="text-dim">Nothing recorded in this period.</p>
