import { inSubnet, parseSubnet } from '../lib/subnet'
/** A teaching model of one switch and one router. It never touches a real network. */
export interface Host { id: string; name: string; ip: string; prefix: number; gateway: string; vlan: number; on: boolean }
export interface Sim { hosts: Host[]; gateways: { vlan: number; ip: string; prefix: number }[]; routerOn: boolean; interVlan: boolean; nat: boolean; wan: boolean }
export interface Step { ok: boolean; at: string; text: string }
export const START: Sim = {
  hosts: [{ id: 'pc1', name: 'PC 1', ip: '10.0.10.11', prefix: 24, gateway: '10.0.10.1', vlan: 10, on: true }, { id: 'pc2', name: 'PC 2', ip: '10.0.10.12', prefix: 24, gateway: '10.0.10.1', vlan: 10, on: true }, { id: 'cam', name: 'Camera', ip: '10.0.20.21', prefix: 24, gateway: '10.0.20.1', vlan: 20, on: true }, { id: 'nvr', name: 'Recorder', ip: '10.0.20.22', prefix: 24, gateway: '10.0.20.1', vlan: 20, on: true }],
  gateways: [{ vlan: 10, ip: '10.0.10.1', prefix: 24 }, { vlan: 20, ip: '10.0.20.1', prefix: 24 }], routerOn: true, interVlan: true, nat: true, wan: true,
}
export function trace(s: Sim, from: string, to: string): Step[] {
  const out: Step[] = [], ok = (at: string, text: string) => out.push({ ok: true, at, text }), fail = (at: string, text: string) => { out.push({ ok: false, at, text }); return out }
  const a = s.hosts.find((h) => h.id === from)!, b = to === 'internet' ? undefined : s.hosts.find((h) => h.id === to)!, dst = b?.ip ?? '198.51.100.10', name = b?.name ?? 'Internet'
  if (!a.on) return fail(a.name, `${a.name} is switched off.`)
  const net = parseSubnet(`${a.ip}/${a.prefix}`)
  if (!net) return fail(a.name, `${a.ip} is not a valid address.`)
  if (a.prefix < 31 && (a.ip === net.network || a.ip === net.broadcast)) return fail(a.name, `${a.ip} is the ${a.ip === net.network ? 'network' : 'broadcast'} address of its own subnet, so a device cannot use it.`)
  const twin = s.hosts.find((h) => h.id !== a.id && h.on && h.ip === a.ip && h.vlan === a.vlan)
  if (twin) return fail('Switch', `${a.name} and ${twin.name} both use ${a.ip}. Replies reach whichever answered last, so neither works reliably.`)
  const leg = forward(s, a, b, dst, name, net, ok, fail)
  if (leg) return leg
  // The answer has to find its way back, too.
  if (b) {
    const bn = parseSubnet(`${b.ip}/${b.prefix}`)
    if (!bn) return fail(b.name, `${b.ip} is not a valid address.`)
    if (!inSubnet(a.ip, bn)) {
      const g = s.gateways.find((x) => x.vlan === b.vlan)
      if (!inSubnet(b.gateway, bn) || b.gateway !== g?.ip || !s.routerOn || !s.interVlan) return fail(b.name, `The request arrived, but ${b.name} cannot answer: ${a.ip} is outside its subnet and its gateway ${b.gateway || '(none)'} does not lead back.`)
    } else if (a.vlan !== b.vlan) return fail(b.name, `The request arrived, but ${b.name} believes ${a.ip} is local because of its /${b.prefix} mask. It looks for it in VLAN ${b.vlan} and finds nothing.`)
  }
  ok(name, 'The reply returns the same way. Ping succeeds.')
  return out
}
type F = (at: string, t: string) => Step[]
function forward(s: Sim, a: Host, b: Host | undefined, dst: string, name: string, net: NonNullable<ReturnType<typeof parseSubnet>>, ok: (at: string, t: string) => unknown, fail: F): Step[] | undefined {
  if (inSubnet(dst, net)) {
    ok(a.name, `${dst} is inside ${net.network}/${net.prefix}, so ${a.name} asks the local network for its MAC address (ARP).`)
    if (!b || b.vlan !== a.vlan) return fail('Switch', `${name} is in VLAN ${b?.vlan ?? '?'} and ${a.name} is in VLAN ${a.vlan}. The switch keeps them apart, so nobody answers the ARP request.`)
    if (!b.on) return fail('Switch', `${name} is switched off, so nobody answers the ARP request.`)
    ok('Switch', `Both ports are in VLAN ${a.vlan}. The switch delivers the frame by MAC address. No router is involved.`)
    return undefined
  }
  ok(a.name, `${dst} is outside ${net.network}/${net.prefix}, so the packet must go to the gateway.`)
  if (!a.gateway) return fail(a.name, 'No gateway is set, so there is nowhere to send it.')
  if (!inSubnet(a.gateway, net)) return fail(a.name, `The gateway ${a.gateway} is not inside its own subnet, so it cannot be reached.`)
  const g = s.gateways.find((x) => x.vlan === a.vlan)
  if (!s.routerOn) return fail('Switch', 'The router is switched off. Local traffic still works, but nothing leaves the VLAN.')
  if (g?.ip !== a.gateway) return fail('Switch', `Nobody in VLAN ${a.vlan} owns ${a.gateway}. ${g ? `The router uses ${g.ip} there.` : 'The router has no address in this VLAN.'}`)
  ok('Router', `The router receives the packet on VLAN ${a.vlan} and looks up ${dst} in its routing table.`)
  if (!b) {
    if (!s.wan) return fail('Router', 'The internet link is down. Everything inside the house still works.')
    if (!s.nat) return fail('Internet', `Without NAT the packet leaves with the private source ${a.ip}. No reply can come back, because private addresses are not routed on the internet.`)
    ok('Router', 'The default route matches. NAT replaces the private source address with the public one.')
    return undefined
  }
  const out = s.gateways.find((x) => { const n = parseSubnet(`${x.ip}/${x.prefix}`); return n && inSubnet(dst, n) })
  if (!out) return fail('Router', `No connected network contains ${dst}. It would go to the internet and be lost.`)
  if (out.vlan !== a.vlan && !s.interVlan) return fail('Router', `The firewall drops traffic from VLAN ${a.vlan} to VLAN ${out.vlan}.`)
  ok('Router', `${dst} belongs to VLAN ${out.vlan}, which is directly connected. The firewall allows it.`)
  if (b.vlan !== out.vlan) return fail('Switch', `${name} has an address for VLAN ${out.vlan}, but its port is in VLAN ${b.vlan}. The router cannot find it.`)
  if (!b.on) return fail('Switch', `${name} is switched off.`)
  ok('Switch', `The switch delivers the frame to ${name}.`)
  return undefined
}
export const CHALLENGES: { title: string; goal: string; from: string; to: string; setup: (s: Sim) => Sim; hint: string }[] = [
  { title: 'Wrong gateway', goal: 'PC 1 cannot reach the internet. Fix it.', from: 'pc1', to: 'internet', hint: 'Compare the gateways of PC 1 and PC 2.', setup: (s) => ({ ...s, hosts: s.hosts.map((h) => (h.id === 'pc1' ? { ...h, gateway: '10.0.10.254' } : h)) }) },
  { title: 'Wrong port', goal: 'The camera cannot reach the recorder. Fix it.', from: 'cam', to: 'nvr', hint: 'Do both ports belong to the same VLAN?', setup: (s) => ({ ...s, hosts: s.hosts.map((h) => (h.id === 'cam' ? { ...h, vlan: 10 } : h)) }) },
  { title: 'Mask mix-up', goal: 'PC 2 reaches the internet but not the camera. Fix it.', from: 'pc2', to: 'cam', hint: 'Which addresses does PC 2 believe are local?', setup: (s) => ({ ...s, hosts: s.hosts.map((h) => (h.id === 'pc2' ? { ...h, prefix: 16 } : h)) }) },
  { title: 'No way out', goal: 'Nobody can reach the internet although the link is up. Fix it.', from: 'pc1', to: 'internet', hint: 'Can the internet reply to a private address?', setup: (s) => ({ ...s, nat: false }) },
]
