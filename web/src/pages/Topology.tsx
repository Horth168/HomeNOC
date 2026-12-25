import { useEffect, useMemo, useRef, useState } from 'react'
import { Background, BaseEdge, Controls, EdgeLabelRenderer, getBezierPath, Handle, Position, ReactFlow, useNodesState, type Connection as RfConn, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Expand, LayoutGrid, Move, Plus, Save } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useConnections, useDevices, useInterfaces, useMain, useNet, useNow, useSettings, useWrite } from '../lib/data'
import { check, supabase } from '../lib/supabase'
import type { Connection, Device, Iface, ViewStatus } from '../lib/types'
import { isFresh, STATUS_LABEL, viewStatus } from '../lib/status'
import { autoLayout, samePort, type Positions } from '../lib/topology'
import { bps } from '../lib/format'
import { DeviceTile, Dialog, Empty, Field, Page, Panel, Problem, Skeleton, TONE } from '../components/ui'
import { DeviceForm, DevicePanel } from '../components/DevicePanel'
import { Select } from '../components/Select'

type DN = Node<{ d: Device; st: ViewStatus }, 'device'>
function DeviceNode({ data: { d, st }, selected }: NodeProps<DN>) {
  const c = `var(--${TONE[st]}-dot)`, h = '!size-2.5 !border-2 !border-[var(--surface)] !bg-accent'
  return <div className="node w-52 p-3 transition-shadow duration-200" style={selected ? { boxShadow: '0 0 0 2px var(--accent)' } : undefined}>
    <Handle type="target" position={Position.Top} className={h} /><div className="flex items-center gap-2.5"><DeviceTile d={d} size={36} /><div className="min-w-0 leading-tight"><b className="block truncate text-sm font-semibold">{d.name}</b><span className="block truncate num text-xs text-dim">{d.ip ?? 'No address'}</span></div></div>
    <div className="mt-1.5 flex justify-between gap-2 text-xs"><span className="truncate text-dim">{[d.vendor, d.model].filter(Boolean).join(' ') || 'Unknown model'}</span><span className="inline-flex shrink-0 items-center gap-1.5"><i className="size-2 rounded-full" style={{ background: c }} />{STATUS_LABEL[st].replace('Monitoring unavailable', 'Not monitored')}</span></div><Handle type="source" position={Position.Bottom} className={h} /></div>
}
/** The label sits just above the lower device, so cables leaving one port row do not stack their labels. */
function Cable(p: EdgeProps<Edge<{ label?: string }>>) {
  const [path] = getBezierPath(p), low = p.targetY >= p.sourceY
  return <><BaseEdge id={p.id} path={path} style={p.style} interactionWidth={p.interactionWidth} />{p.data?.label && <EdgeLabelRenderer><span className="pointer-events-none absolute rounded bg-[var(--fill)] px-1.5 text-[11px] text-dim" style={{ transform: `translate(-50%, ${low ? '-100%' : '0'}) translate(${p.targetX}px, ${p.targetY + (low ? -9 : 9)}px)` }}>{p.data.label}</span></EdgeLabelRenderer>}</>
}
/** In pixels. */
const FIT = { padding: 28 }
const nodeTypes = { device: DeviceNode }, edgeTypes = { cable: Cable }
/** On a touch screen a swipe must not move devices by accident, so moving is switched on first. */
const TOUCH = matchMedia('(pointer: coarse)').matches
const PROV = { confirmed: 'Confirmed', manual: 'Added by you', inferred: 'Suggested, not confirmed' }, DASH = { confirmed: undefined, manual: '10 5', inferred: '2 6' }

export default function Topology() {
  const { net } = useNet(), devices = useDevices(), links = useConnections(), ifs = useInterfaces(), s = useSettings().data, now = useNow(), main = useMain().router?.id
  const layout = useQuery({ queryKey: ['topology_layouts', net.id], staleTime: Infinity, queryFn: async () => (check(await supabase.from('topology_layouts').select('*').eq('network_id', net.id)) as { positions: Positions }[])[0]?.positions ?? {} })
  const [nodes, setNodes, onNodesChange] = useNodesState<DN>([]), [pos, setPos] = useState<Positions>(), [dirty, setDirty] = useState(false), [all, setAll] = useState(false), [open, setOpen] = useState<string>(), [edge, setEdge] = useState<Connection>(), [draft, setDraft] = useState<{ source: string; target: string }>(), [adding, setAdding] = useState(false), [move, setMove] = useState(!TOUCH), box = useRef<HTMLDivElement>(null)
  const save = useWrite((p: Positions) => supabase.from('topology_layouts').upsert({ network_id: net.id, positions: p }), ['topology_layouts'], 'Layout saved')
  const shown = useMemo(() => { const linked = new Set(links.data?.flatMap((l) => [l.source_device_id, l.target_device_id])); return devices.data?.filter((d) => all || linked.has(d.id) || d.is_monitored || d.category === 'isp') }, [devices.data, links.data, all])
  useEffect(() => { setPos(undefined); setDirty(false) }, [net.id])
  useEffect(() => { if (!pos && layout.data) setPos(layout.data) }, [layout.data, pos])
  useEffect(() => {
    if (!shown || !links.data || !pos) return
    const p = autoLayout(shown, links.data, pos, main)
    // Keep the node being dragged where it is while status refreshes underneath it.
    setNodes((old) => { const m = new Map(old.map((n) => [n.id, n])); return shown.map((d) => ({ ...m.get(d.id), id: d.id, type: 'device' as const, position: m.get(d.id)?.dragging ? m.get(d.id)!.position : p[d.id]!, data: { d, st: d.category === 'isp' && d.vendor && net.internet_status !== 'unknown' ? (isFresh(net.internet_checked_at, s, now) ? net.internet_status : 'stale') : viewStatus(d, s, now) } })) })
  }, [shown, links.data, pos, main, s, now, net, setNodes])
  const edges = useMemo<Edge[]>(() => {
    const port = (id: string, name: string | null) => ifs.data?.find((i) => i.device_id === id && samePort(i.name, name)), st = new Map(nodes.map((n) => [n.id, n.data.st]))
    return (links.data ?? []).filter((l) => st.has(l.source_device_id) && st.has(l.target_device_id)).map((l) => {
      const i: Iface | undefined = port(l.source_device_id, l.source_port) ?? port(l.target_device_id, l.target_port), fresh = i && isFresh(i.collected_at, s, now), use = fresh && i.speed_bps && i.rx_bps != null ? Math.max(i.rx_bps, i.tx_bps ?? 0) / i.speed_bps : null
      const ends = [st.get(l.source_device_id), st.get(l.target_device_id)], down = ends.includes('offline')
      const label = [l.source_port ?? l.target_port, fresh && i.speed_bps ? bps(i.speed_bps) : null, use != null ? `${use < 0.01 ? '<1' : Math.round(use * 100)}% used` : null].filter(Boolean).join(', ')
      return { id: l.id, type: 'cable', source: l.source_device_id, target: l.target_device_id, data: { label }, interactionWidth: 24, style: { stroke: down ? 'var(--crit)' : l.provenance === 'inferred' ? 'var(--idle)' : 'var(--accent)', strokeWidth: 2, strokeDasharray: DASH[l.provenance] }, ariaLabel: `Connection, ${PROV[l.provenance]}` } as Edge
    })
  }, [links.data, ifs.data, nodes, s, now])
  const keep = (l: (readonly [string, { x: number; y: number }])[]) => { if (l.length) { setPos((p) => ({ ...p, ...Object.fromEntries(l) })); setDirty(true) } }
  const cur = devices.data?.find((d) => d.id === open), name = (id: string) => devices.data?.find((d) => d.id === id)?.name ?? '?', err = devices.error ?? links.error ?? layout.error
  const connect = (c: RfConn) => { if (c.source && c.target && c.source !== c.target) setDraft({ source: c.source, target: c.target }) }
  return <Page title="Network Topology" intro={TOUCH && !move ? 'Drag to look around, pinch to zoom. Tap a device or a line for details.' : 'Drag a device to arrange it. Drag between dots to add a cable. Select a line to confirm or edit it.'} actions={<><button className="btn" onClick={() => setAdding(true)}><Plus size={16} />Add device</button><button className="btn" onClick={() => { setPos({}); setDirty(true) }}><LayoutGrid size={16} />Arrange</button>{TOUCH && <button className="btn" aria-pressed={move} onClick={() => setMove(!move)}><Move size={16} />{move ? 'Done moving' : 'Move devices'}</button>}{document.fullscreenEnabled && <button className="btn" onClick={() => void box.current?.requestFullscreen()}><Expand size={16} />Full screen</button>}<button className="btn btn-main" disabled={!dirty || save.isPending} onClick={() => save.mutate(pos ?? {}, { onSuccess: () => setDirty(false) })}><Save size={16} />Save layout</button></>}>
    {err && !nodes.length ? <Problem error={err} /> : shown && !shown.length ? <Panel><Empty title="No devices to draw yet">Add a device, or let the agent scan your network.</Empty></Panel> : !nodes.length ? <Skeleton h={560} /> : <div ref={box} onKeyDown={(e) => { const el = e.target as HTMLElement, id = el.dataset.id; if (e.key !== 'Enter' || !id) return; e.preventDefault(); if (el.matches('.react-flow__node')) setOpen(id); else if (el.matches('.react-flow__edge')) setEdge(links.data?.find((l) => l.id === id)) }} className="panel relative h-[max(420px,calc(100dvh-300px))] overflow-hidden">
      <ReactFlow key={net.id} nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={FIT} minZoom={0.15} maxZoom={2} deleteKeyCode={null} nodesDraggable={move} nodesConnectable={move} onNodesChange={(ch) => { onNodesChange(ch); const moved: [string, { x: number; y: number }][] = []; for (const c of ch) if (c.type === 'position' && c.position && !c.dragging) moved.push([c.id, c.position]); keep(moved) }} onNodeDragStop={(_, __, moved) => keep(moved.map((n) => [n.id, n.position]))} onNodeClick={(_, n) => setOpen(n.id)} onEdgeClick={(_, e) => setEdge(links.data?.find((l) => l.id === e.id))} onConnect={connect}><Background color="var(--line)" gap={26} /><Controls showInteractive={false} /></ReactFlow></div>}
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">{(['confirmed', 'manual', 'inferred'] as const).map((k) => <span key={k} className="inline-flex items-center gap-2"><svg width="38" height="4"><line x2="38" y1="2" y2="2" stroke={k === 'inferred' ? 'var(--idle)' : 'var(--accent)'} strokeWidth="2.5" strokeDasharray={DASH[k]} /></svg>{PROV[k]}</span>)}<label className="flex items-center gap-2 sm:ml-auto"><input type="checkbox" className="switch" checked={all} onChange={(e) => setAll(e.target.checked)} />Show every discovered device</label></div><p className="hidden text-[13px] text-dim lg:block">Keyboard: Tab to a device, Enter opens it, Space selects it so the arrow keys can move it.</p>
    {cur && <DevicePanel key={cur.id} d={cur} onClose={() => setOpen(undefined)} />}{adding && <Dialog title="Add device" onClose={() => setAdding(false)}><DeviceForm done={() => setAdding(false)} /></Dialog>}
    {(edge || draft) && <LinkDialog link={edge} a={edge?.source_device_id ?? draft!.source} b={edge?.target_device_id ?? draft!.target} name={name} ifs={ifs.data ?? []} onClose={() => { setEdge(undefined); setDraft(undefined) }} />}
  </Page>
}
function LinkDialog({ link, a, b, name, ifs, onClose }: { link?: Connection; a: string; b: string; name: (id: string) => string; ifs: Iface[]; onClose: () => void }) {
  const { net } = useNet(), T = ['device_connections']
  const save = useWrite((v: object) => (link ? supabase.from('device_connections').update(v).eq('id', link.id) : supabase.from('device_connections').insert({ ...v, network_id: net.id, source_device_id: a, target_device_id: b })), T, 'Connection saved')
  const del = useWrite(() => supabase.from('device_connections').delete().eq('id', link!.id), T, 'Connection removed')
  const port = (n: string, id: string, v?: string | null) => <Field label={`Port on ${name(id)}`}>{(x) => { const names = ifs.filter((i) => i.device_id === id).map((i) => i.name); const now = names.find((k) => samePort(k, v)) ?? v; if (now && !names.includes(now)) names.unshift(now); return names.length ? <Select id={x} name={n} label={`Port on ${name(id)}`} defaultValue={now ?? ''} options={[['', 'Not set'], ...names.map((k) => [k, k] as const)]} /> : <input id={x} name={n} className="field num" defaultValue={v ?? ''} placeholder="ether1" /> }}</Field>
  return <Dialog title={link ? 'Edit connection' : 'New connection'} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); save.mutate({ source_port: f.get('sp') || null, target_port: f.get('tp') || null, provenance: f.get('p') }, { onSuccess: onClose }) }}>
    <p>{name(a)} to {name(b)}</p>{link?.evidence && <p className="text-sm text-dim">{link.evidence}</p>}{port('sp', a, link?.source_port)}{port('tp', b, link?.target_port)}
    <Field label="How sure are you?">{(id) => <Select id={id} name="p" label="How sure are you?" defaultValue={link?.provenance ?? 'manual'} options={[['confirmed', 'Confirmed: I checked the cable'], ['manual', 'Added by me, not checked'], ['inferred', 'Suggested, not confirmed']]} />}</Field>
    <div className="flex gap-2"><button className="btn btn-main" disabled={save.isPending}>Save connection</button>{link && <button type="button" className="btn btn-danger" disabled={del.isPending} onClick={() => del.mutate(undefined, { onSuccess: onClose })}>Remove</button>}</div></form></Dialog>
}
