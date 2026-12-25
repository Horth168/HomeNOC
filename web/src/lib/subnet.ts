export const toInt = (ip: string): number | null => {
  const p = ip.trim().split('.')
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null
  return p.reduce((a, x) => a * 256 + Number(x), 0)
}
export const toIp = (n: number) => [16777216, 65536, 256, 1].map((d) => Math.floor(n / d) % 256).join('.')
export interface Subnet { prefix: number; network: string; broadcast: string; mask: string; wildcard: string; first: string; last: string; usable: number; total: number; base: number; isPrivate: boolean; note?: string }
export function parseSubnet(text: string): Subnet | null {
  const m = /^\s*([\d.]+)\s*\/\s*(\d{1,2})\s*$/.exec(text), ip = m && toInt(m[1]!), prefix = m ? Number(m[2]) : NaN
  if (ip == null || !(prefix >= 0 && prefix <= 32)) return null
  const total = 2 ** (32 - prefix), base = Math.floor(ip / total) * total, end = base + total - 1, mask = 2 ** 32 - total
  const within = (b: string, p: number) => prefix >= p && Math.floor(base / 2 ** (32 - p)) === Math.floor(toInt(b)! / 2 ** (32 - p))
  const small = prefix >= 31
  return {
    prefix, base, total, network: toIp(base), broadcast: small ? 'None' : toIp(end), mask: toIp(mask), wildcard: toIp(total - 1), first: toIp(small ? base : base + 1), last: toIp(small ? end : end - 1), usable: small ? total : total - 2,
    isPrivate: within('10.0.0.0', 8) || within('172.16.0.0', 12) || within('192.168.0.0', 16),
    note: prefix === 31 ? 'A /31 has no network or broadcast address; both addresses are usable on a point-to-point link (RFC 3021).' : prefix === 32 ? 'A /32 describes exactly one address.' : undefined,
  }
}
export const inSubnet = (ip: string, s: Subnet) => { const n = toInt(ip); return n != null && n >= s.base && n < s.base + s.total }
