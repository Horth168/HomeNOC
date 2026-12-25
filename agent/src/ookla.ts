import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { Measure, SpeedUpdate } from './speedtest.js'

export const WINDOWS_SETUP = 'Run setup-local-speedtest.bat in the agent folder on your PC.'
export const PI_SETUP = 'On the Raspberry Pi, run: sudo bash /opt/homenoc-agent/setup-local-speedtest.sh'
interface Options { exe: string; /** A command that starts the tool, with its arguments. */ via?: string[]; /** Written by the setup once the owner has run the tool and accepted Ookla's licence. */ ready: string; args?: string[]; server?: string; /** Only Windows and the Raspberry Pi have a setup for this tool. */ supported?: boolean; /** What to do when it is not set up. */ setup?: string; timeoutMs?: number }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const round1 = (n: number) => Math.round(n * 10) / 10
const bits = (v: unknown) => { const n = num(v); return n ? Math.round(n * 8) : undefined } // Ookla reports bytes per second
const part = (o: any) => ({ ...(num(o?.latency) !== undefined && { latency_ms: round1(o.latency) }), ...(num(o?.jitter) !== undefined && { jitter_ms: round1(o.jitter) }) })
const place = (s: any) => [text(s?.name), text(s?.location)].filter(Boolean).join(', ').slice(0, 80) || undefined
/** Messages can name addresses, and those stay on this computer. */
const clean = (s: string) => s.replace(/https?:\/\/\S+/g, '(link)').replace(/(?<![\w:])(?=[\da-f:]*:[\da-f]*:)[\da-f:]{3,}(\.\d+)*/gi, '(address)').replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '(address)').replace(/\s+/g, ' ').trim().slice(0, 200)

const cannotStart = (e: unknown, setup: string) => new Error(`Ookla's tool could not start (${(e as NodeJS.ErrnoException).code ?? 'unknown error'}). ${setup}`, { cause: e })
/** Windows reports some failures at once and others through an event. Neither message is passed on, because it names the folder. */
const start = (exe: string, args: string[], setup: string) => { try { return spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }) } catch (e) { throw cannotStart(e, setup) } }

/**
 * Speed to a server near home, measured by Ookla's own command-line tool. The tool also prints the public address, the MAC address
 * and a result link; only the figures and the name of the test server are taken from its output.
 */
export const ooklaSpeed = ({ exe, via = [], ready, args = ['--format=jsonl', '--progress=yes', '--progress-update-interval=500'], server, supported = true, setup = WINDOWS_SETUP, timeoutMs = 120_000 }: Options): Measure => async (report) => {
  if (!supported) throw new Error('The local speed test runs only when the agent is on a Windows PC or a Raspberry Pi.')
  if (!existsSync(exe) || !existsSync(ready)) throw new Error(`The local speed test is not set up. ${setup}`)
  const [cmd = exe, ...rest] = [...via, exe, ...args, ...(server ? [`--server-id=${server}`] : [])]
  const child = start(cmd, rest, setup)
  const kill = () => { child.kill() }
  process.once('exit', kill) // the tool must not go on testing after the agent has stopped
  let phase: SpeedUpdate['phase'], ping: SpeedUpdate = {}, down: number | undefined, end: any, complaint = '', late = false
  let sent = Promise.resolve()
  const enter = (p: NonNullable<SpeedUpdate['phase']>, u: SpeedUpdate = {}) => { if (phase === p) return; phase = p; sent = sent.then(async () => { await report({ phase: p, ...u }) }) }
  const timer = setTimeout(() => { late = true; kill() }, timeoutMs)
  const read = (l: string) => {
    let m: any
    try { m = JSON.parse(l) } catch { if (!l.startsWith('{')) complaint = `${complaint} ${l}`.slice(-2000); return } // a cut-off JSON line holds addresses
    if (m?.type === 'testStart') { ping = { server: place(m.server) }; enter('latency') }
    else if (m?.type === 'ping') ping = { ...ping, ...part(m.ping) }
    else if (m?.type === 'download') { enter('download', ping); down = bits(m.download?.bandwidth) ?? down }
    else if (m?.type === 'upload') enter('upload', { ...ping, download_bps: down })
    else if (m?.type === 'result') end = m
    else if (m?.level === 'error') complaint = text(m.message)
  }
  const ended = [child.stdout, child.stderr].map((input) => new Promise<void>((ok) => { createInterface({ input }).on('line', read).on('close', ok) }))
  try {
    await Promise.all([new Promise<void>((ok, no) => { child.on('error', no).on('close', () => ok()) }), ...ended])
  } catch (e) { throw cannotStart(e, setup) } finally { clearTimeout(timer); process.off('exit', kill) }
  await sent
  const d = bits(end?.download?.bandwidth), u = bits(end?.upload?.bandwidth), p = part(end?.ping)
  if (d && u && p.latency_ms !== undefined) return { download_bps: d, upload_bps: u, latency_ms: p.latency_ms, jitter_ms: p.jitter_ms ?? 0, bytes_used: (num(end.download.bytes) ?? 0) + (num(end.upload.bytes) ?? 0), server: place(end.server) }
  if (late) throw new Error('The local speed test took too long and was stopped.')
  if (/licen[sc]e/i.test(complaint)) throw new Error(`Ookla's licence has not been accepted for the agent. ${setup}`)
  throw new Error(clean(complaint) ? `The local speed test failed: ${clean(complaint)}` : 'The local speed test ended without a result.')
}
