import { execFile } from 'node:child_process'
import type { PingResult } from './types.js'

/** Reads only the numbers, so it works on any Windows display language. A reply line always has TTL=. */
const replyLines = (out: string) => out.split(/\r?\n/).filter((l) => /ttl[=:]\s*\d/i.test(l))
/** The time of each reply, in ms. */
export function replyTimes(out: string): number[] {
  return replyLines(out).flatMap((line) => {
    // "ms" is translated on some systems, so the number just before TTL is accepted too.
    const m = /[=<]\s*([\d.]+)\s*ms/i.exec(line) ?? /[=<]\s*([\d.]+)\s*[^\s\d=:]{1,6}\s+TTL/i.exec(line)
    return m ? [line.includes('<1') ? 0.5 : Number(m[1])] : []
  })
}
export const mean = (n: number[]): number | null => (n.length ? Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 10) / 10 : null)
export function parsePing(out: string, count: number): PingResult {
  const got = Math.min(replyLines(out).length, count)
  return { alive: got > 0, loss_pct: Math.round((100 * (count - got)) / count), latency_ms: mean(replyTimes(out)) }
}
export interface Hop { ip: string; kind: 'hop' | 'target' | 'refused' }
/** Who answered one ping with a limited life: a router on the way, the target itself, or a router that refuses to pass it on. */
export function parseHop(out: string): Hop | null {
  const reply = /(\d{1,3}(?:\.\d{1,3}){3})/.exec(replyLines(out)[0] ?? '')
  if (reply) return { ip: reply[1]!, kind: 'target' }
  // Windows translates the words after the address, so a trace there needs English Windows. On a Raspberry Pi the language is set below.
  const m = /^(?:From|Reply from) (\d{1,3}(?:\.\d{1,3}){3})[: ](.*)$/im.exec(out)
  return m ? { ip: m[1]!, kind: /ttl|time to live/i.test(m[2]!) ? 'hop' : 'refused' } : null
}
/** The text that the system's ping command prints. `ttl` limits how many routers the packet may pass. */
export function pingText(ip: string, count: number, timeoutMs: number, ttl?: number): Promise<string> {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return Promise.reject(new Error(`Invalid address ${ip}`))
  const win = process.platform === 'win32', life = ttl ? [win ? '-i' : '-t', String(ttl)] : []
  const args = win ? ['-n', String(count), '-w', String(timeoutMs), ...life, ip] : ['-n', '-c', String(count), '-W', String(Math.ceil(timeoutMs / 1000)), ...life, ip]
  return new Promise((resolve, reject) => {
    execFile('ping', args, { timeout: count * (timeoutMs + 1200), windowsHide: true, encoding: 'latin1', env: { ...process.env, LC_ALL: 'C' } }, (err, stdout) => {
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error('ping command not found'))
      resolve(stdout)
    })
  })
}
export const ping = async (ip: string, count = 3, timeoutMs = 1000): Promise<PingResult> => parsePing(await pingText(ip, count, timeoutMs), count)
