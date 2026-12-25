export const ipToInt = (ip: string): number => {
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) throw new Error(`Invalid IPv4 address: ${ip}`)
  return p.reduce((a, n) => a * 256 + n, 0)
}
export const intToIp = (n: number): string => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.')
const RANGES = [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const
export const isPrivateIp = (ip: string): boolean => {
  try { const n = ipToInt(ip); return RANGES.some(([b, m]) => Math.floor(n / 2 ** (32 - m)) === Math.floor(ipToInt(b) / 2 ** (32 - m))) } catch { return false }
}
export function parseCidr(cidr: string): { base: number; size: number; prefix: number } {
  const [ip = '', m = ''] = cidr.split('/')
  const prefix = Number(m)
  if (m === '' || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) throw new Error(`Invalid CIDR: ${cidr}`)
  const size = 2 ** (32 - prefix)
  return { base: Math.floor(ipToInt(ip) / size) * size, size, prefix }
}
/** Second line of defence behind the database constraint: the agent itself refuses public or huge ranges. */
export function scanHosts(cidr: string): string[] {
  const { base, size, prefix } = parseCidr(cidr)
  if (prefix < 20) throw new Error(`Refusing to scan ${cidr}: larger than /20`)
  if (!isPrivateIp(intToIp(base)) || !isPrivateIp(intToIp(base + size - 1))) throw new Error(`Refusing to scan ${cidr}: not a private range`)
  const from = prefix >= 31 ? base : base + 1, to = prefix >= 31 ? base + size - 1 : base + size - 2
  return Array.from({ length: to - from + 1 }, (_, i) => intToIp(from + i))
}
export const normalizeMac = (m?: string): string | undefined => {
  const h = (m ?? '').replace(/[^0-9a-f]/gi, '').toLowerCase()
  return h.length === 12 && h !== '000000000000' && h !== 'ffffffffffff' ? h.match(/../g)!.join(':') : undefined
}
/** Locally administered bit: set on the randomised MACs phones use. */
export const isRandomizedMac = (mac: string): boolean => (parseInt(mac.slice(0, 2), 16) & 2) === 2
export async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []; let i = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]!) }
  }))
  return out
}
