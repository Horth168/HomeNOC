import { execFile } from 'node:child_process'
import { reverse } from 'node:dns/promises'
import { createRequire } from 'node:module'
import { networkInterfaces } from 'node:os'
import type { Discovered, Lease } from './types.js'
import { ping } from './ping.js'
import { isPrivateIp, isRandomizedMac, normalizeMac, pool, scanHosts } from './net.js'

let oui: Record<string, string> | undefined
export function vendorOf(mac?: string): string | undefined {
  if (!mac || isRandomizedMac(mac)) return undefined
  oui ??= createRequire(import.meta.url)('oui-data') as Record<string, string>
  return oui[mac.replaceAll(':', '').slice(0, 6).toUpperCase()]?.split('\n')[0]?.trim().slice(0, 80)
}
/** Conservative guess from vendor and hostname; anything unclear stays "unknown". */
export function classify(vendor = '', host = ''): string | undefined {
  const v = vendor.toLowerCase(), h = host.toLowerCase()
  if (/hikvision|dahua|reolink|uniview/.test(v)) return /nvr|dvr/.test(h) ? 'nvr' : 'camera'
  if (/iphone|android|galaxy|redmi|oppo|vivo|pixel|huawei-p/.test(h)) return 'smartphone'
  if (/macbook|laptop|notebook|thinkpad/.test(h)) return 'laptop'
  if (/desktop-|-pc$|^pc-|imac/.test(h)) return 'computer'
  if (/raspberry/.test(v) || /server|nas|raspberrypi/.test(h)) return 'server'
  if (/espressif|tuya|shelly|sonoff|broadlink/.test(v)) return 'iot'
  return undefined
}
export function parseArp(out: string): { ip: string; mac: string }[] {
  const r: { ip: string; mac: string }[] = []
  for (const m of out.matchAll(/(\d{1,3}(?:\.\d{1,3}){3})\)?\s+(?:at\s+)?([0-9a-f]{2}(?:[-:][0-9a-f]{2}){5})/gi)) {
    const mac = normalizeMac(m[2]); if (mac && isPrivateIp(m[1]!) && !(parseInt(mac.slice(0, 2), 16) & 1)) r.push({ ip: m[1]!, mac })
  }
  return r
}
interface Neighbour { ip: string; mac: string; /** The device answered a moment ago, even if it ignores ping. */ seen: boolean }
/** Linux keeps the address of a device long after it left, so only an entry it has just confirmed counts as seen. */
export function parseNeigh(out: string): Neighbour[] {
  return [...out.matchAll(/^(\S+) dev \S+ lladdr (\S+)(?: \S+)*? (\S+)[ \t]*$/gm)].flatMap((m) => { const mac = normalizeMac(m[2]); return mac && isPrivateIp(m[1]!) ? [{ ip: m[1]!, mac, seen: m[3] === 'REACHABLE' }] : [] })
}
const run = (cmd: string, args: string[]) => new Promise<string>((ok) => execFile(cmd, args, { windowsHide: true, encoding: 'latin1', timeout: 10000 }, (_e, out) => ok(out ?? '')))
/** Starts before a sweep; the returned function gives the result after it. */
function watchNeighbours(): () => Promise<Neighbour[]> {
  if (process.platform === 'win32') return async () => parseArp(await run('arp', ['-a'])).map((a) => ({ ...a, seen: true }))
  // Linux calls an entry confirmed for as little as 15 seconds, less than a large sweep takes, so it is read along the way.
  const found = new Map<string, Neighbour>()
  const read = async () => { for (const n of parseNeigh(await run('ip', ['-4', 'neigh', 'show']))) if (n.seen || !found.get(n.ip)?.seen) found.set(n.ip, n) }
  const timer = setInterval(() => void read(), 5000)
  return async () => {
    await new Promise((ok) => setTimeout(ok, 8000)) // it takes up to eight seconds to confirm or drop an older entry
    clearInterval(timer); await read()
    return [...found.values()]
  }
}
const own = () => Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => ({ ip: a!.address, mac: normalizeMac(a!.mac) }))

export interface Hints { leases: Lease[]; arp: { ip: string; mac: string }[] }
export async function discover(cidrs: string[], hints: Hints): Promise<Discovered[]> {
  const hosts = [...new Set(cidrs.flatMap(scanHosts))], inRange = new Set(hosts), neighbours = watchNeighbours()
  const alive = (await pool(hosts, 48, async (ip) => ((await ping(ip, 1, 700)).alive ? ip : undefined))).filter((x): x is string => !!x)
  const macs = new Map<string, Set<string>>()
  const add = (ip: string, mac?: string) => { if (mac && inRange.has(ip)) macs.set(ip, (macs.get(ip) ?? new Set()).add(mac)) }
  // The sweep has just refreshed this computer's address table, so it also proves presence of hosts that ignore ping.
  const local = await neighbours(); local.forEach((a) => add(a.ip, a.mac)); own().forEach((a) => add(a.ip, a.mac))
  const present = new Set([...alive, ...local.filter((a) => a.seen && inRange.has(a.ip)).map((a) => a.ip)])
  // Router ARP can hold old entries: use it only to name hosts we already saw.
  for (const a of hints.arp) if (present.has(a.ip) && !macs.has(a.ip)) add(a.ip, a.mac)
  const lease = new Map(hints.leases.map((l) => [l.ip, l]))
  return (await pool([...present], 16, async (ip) => {
    const l = lease.get(ip)
    let hostname = l?.hostname || l?.comment
    if (!hostname) { try { hostname = (await Promise.race([reverse(ip), new Promise<string[]>((_, no) => setTimeout(() => no(new Error('timeout')), 1500).unref())]))[0]?.replace(/\.(lan|local|home)$/i, '') } catch { /* no name published */ } }
    return [...(macs.get(ip) ?? [undefined])].map((mac): Discovered => { const vendor = vendorOf(mac); return { ip, mac, hostname, vendor, category: classify(vendor, hostname), randomized: mac ? isRandomizedMac(mac) : false } })
  })).flat()
}
