import type { Connection, Device } from './types'
import { ipSort } from './format'
export type Positions = Record<string, { x: number; y: number }>
/** `port` is the port on the parent; `total` counts every device below this one. */
export interface TreeNode { d: Device; port: string | null; provenance?: Connection['provenance']; children: TreeNode[]; total: number }

const plain = (p: string) => p.trim().toLowerCase().replace(/^gigabitethernet/, 'gi')
/** Switches print "Gi3" on screen and report "GigabitEthernet3" over SNMP. */
export const samePort = (a?: string | null, b?: string | null) => !!a && !!b && plain(a) === plain(b)

const ROOT = ['isp', 'router', 'switch']
const order = (a: TreeNode, b: TreeNode) => Number(!a.children.length) - Number(!b.children.length) || (ipSort(a.d.ip) < ipSort(b.d.ip) ? -1 : ipSort(a.d.ip) > ipSort(b.d.ip) ? 1 : a.d.name.localeCompare(b.d.name))
/** Turns cables into "what hangs under what". Suggested cables are followed only where no checked cable leads, so a guess never moves a device. */
export function buildTree(devices: Device[], links: Connection[], main?: string): { roots: TreeNode[]; loose: Device[] } {
  const nodes = new Map<string, TreeNode>(devices.map((d) => [d.id, { d, port: null, children: [], total: 0 }])), adj = new Map<string, { to: string; port: string | null; p: Connection['provenance'] }[]>()
  const add = (a: string, b: string, port: string | null, p: Connection['provenance']) => adj.set(a, [...(adj.get(a) ?? []), { to: b, port, p }])
  for (const l of links) if (nodes.has(l.source_device_id) && nodes.has(l.target_device_id)) { add(l.source_device_id, l.target_device_id, l.source_port, l.provenance); add(l.target_device_id, l.source_device_id, l.target_port, l.provenance) }
  const fed = new Set(links.map((l) => l.target_device_id)), rank = (d: Device) => (d.id === main ? 3.5 : (ROOT.indexOf(d.category) + 1 || 9) * 2 + Number(d.category === 'isp' && fed.has(d.id)))
  const seen = new Set<string>(), roots: TreeNode[] = []
  for (const d of [...devices].sort((a, b) => rank(a) - rank(b))) {
    if (seen.has(d.id) || !adj.has(d.id)) continue
    const root = nodes.get(d.id)!, sure = [d.id], guess: { from: string; to: string; port: string | null; p: Connection['provenance'] }[] = []
    seen.add(d.id); roots.push(root)
    const attach = (from: string, e: { to: string; port: string | null; p: Connection['provenance'] }) => { if (seen.has(e.to)) return; const n = nodes.get(e.to)!; seen.add(e.to); n.port = e.port; n.provenance = e.p; nodes.get(from)!.children.push(n); sure.push(e.to) }
    while (sure.length || guess.length) {
      if (sure.length) { const id = sure.shift()!; for (const e of adj.get(id)!) { if (e.p === 'inferred') guess.push({ from: id, ...e }); else attach(id, e) } } else { const g = guess.shift()!; attach(g.from, g) }
    }
    finish(root)
  }
  return { roots, loose: devices.filter((d) => !seen.has(d.id)) }
}
function finish(n: TreeNode): number { n.total = n.children.reduce((a, c) => a + 1 + finish(c), 0); n.children.sort(order); return n.total }
/** The provider's side has nothing to open, so the tree at home starts below it. */
export function homeTree({ roots, loose }: { roots: TreeNode[]; loose: Device[] }): { roots: TreeNode[]; internet: Device[]; loose: Device[] } {
  const internet: Device[] = [], lift = (n: TreeNode): TreeNode[] => (n.d.category === 'isp' ? (internet.push(n.d), n.children.flatMap(lift).map((c) => ({ ...c, port: null }))) : [n])
  const home = roots.flatMap(lift)
  return { roots: home, internet: [...internet, ...loose.filter((d) => d.category === 'isp')], loose: loose.filter((d) => d.category !== 'isp') }
}
/** Only the devices that match, plus the ones on the way to them. */
export function keepMatches(nodes: TreeNode[], hit: (d: Device) => boolean): TreeNode[] {
  return nodes.flatMap((n) => { const children = keepMatches(n.children, hit); return children.length || hit(n.d) ? [{ ...n, children, total: children.reduce((a, c) => a + 1 + c.total, 0) }] : [] })
}

const W = 225, H = 165, ROW = 135
/** Tidy starting layout: every device sits below the one it plugs into, and end devices share rows of up to four. Saved positions always win. */
export function autoLayout(devices: Device[], links: Connection[], saved: Positions, main?: string): Positions {
  const { roots, loose } = buildTree(devices, links, main), out: Positions = {}
  const cols = (n: number) => (n <= 4 ? n : Math.max(3, Math.ceil(Math.sqrt(n))))
  const split = (n: TreeNode) => { const leaves = n.children.filter((c) => !c.children.length), c = cols(leaves.length); return { branches: n.children.filter((x) => x.children.length), leaves, c, lw: c + (leaves.length > c ? 0.5 : 0) } }
  const width = (n: TreeNode): number => { const s = split(n); return Math.max(1, s.branches.reduce((a, b) => a + width(b), 0) + s.lw) }
  const place = (n: TreeNode, left: number, y: number) => {
    const s = split(n), w = width(n); out[n.d.id] = { x: (left + (w - 1) / 2) * W, y }
    let x = left + (w - s.branches.reduce((a, b) => a + width(b), 0) - s.lw) / 2
    for (const b of s.branches) { place(b, x, y + H); x += width(b) }
    // Every second line is shifted half a step so its cables pass between the devices above.
    s.leaves.forEach((l, i) => { const r = Math.floor(i / s.c); out[l.d.id] = { x: (x + (i % s.c) + (r % 2 ? 0.5 : 0)) * W, y: y + H + r * ROW } })
  }
  let left = 0
  for (const r of roots) { place(r, left, 0); left += width(r) + 0.5 }
  const bottom = Math.max(-150, ...Object.values(out).map((p) => p.y)) + 150
  loose.forEach((d, i) => { out[d.id] = { x: (i % 5) * W, y: bottom + Math.floor(i / 5) * 110 } })
  for (const [id, p] of Object.entries(saved)) if (out[id] && Number.isFinite(p?.x) && Number.isFinite(p?.y)) out[id] = p
  return out
}
