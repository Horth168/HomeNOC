import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline/promises'
import { loadEnv, loadIdentity, saveIdentity, VERSION } from './env.js'
import { Cloud, CloudError } from './cloud.js'
import { Queue } from './queue.js'
import { ScanSchedule } from './schedule.js'
import { Collector, realProbe } from './collector.js'
import { mockProbe } from './mock.js'
import { ooklaSpeed, PI_SETUP, WINDOWS_SETUP } from './ookla.js'
import { measureSpeed, simulatedSpeed, SpeedJobs } from './speedtest.js'
import { realTools, simulatedTools, ToolJobs } from './tools.js'
import { errText, initLog, log } from './log.js'
import { isPrivateIp, pool } from './net.js'
import type { AgentConfig, Reading } from './types.js'

const root = process.env.HOMENOC_AGENT_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..')
const [cmd = 'help', ...args] = process.argv.slice(2)
const mock = args.includes('--mock')

const windows = process.platform === 'win32', linux = process.platform === 'linux'
/** On the Raspberry Pi the tool is outside the folder that the agent may write to, and it does not get the agent's right to raw network access. */
const ookla = linux ? { exe: process.env.HOMENOC_SPEEDTEST || '/opt/homenoc-agent/tools/speedtest', via: ['setpriv', '--inh-caps=-all', '--ambient-caps=-all', '--'], ready: join(root, 'data', 'speedtest-ready'), setup: PI_SETUP } : { exe: join(root, 'tools', 'speedtest.exe'), ready: join(root, 'tools', 'ready'), setup: WINDOWS_SETUP }
class NeedsAttention extends Error {}

async function main() {
  if (cmd === 'help' || cmd === '--help') return console.log(`HomeNOC agent ${VERSION}
  pair [CODE] [--mock]  join a network with the code from the dashboard
  check                 test every device in .env and explain any problem (nothing is uploaded)
  run                   monitor continuously
  --mock                simulated devices; only accepted by a demo network`)
  if (cmd === 'run') initLog(join(root, 'data', 'logs'))
  let env: ReturnType<typeof loadEnv>
  try { env = loadEnv(root) } catch (e) { throw new NeedsAttention(errText(e)) }
  if (cmd === 'check') return check(env)
  if (!env.supabaseUrl || !env.supabaseKey) throw new NeedsAttention(`Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in ${join(root, '.env')}`)
  const cloud = new Cloud(env.supabaseUrl, env.supabaseKey)
  if (cmd === 'pair') {
    let code = args.find((a) => !a.startsWith('--'))
    if (!code) { const rl = createInterface({ input: process.stdin, output: process.stdout }); code = await rl.question('Pairing code from the HomeNOC dashboard (Monitoring Agent page): '); rl.close() }
    const mode = mock ? 'mock' : 'real', id = await cloud.pair(code.trim(), env.agentName, mode, VERSION)
    saveIdentity(env.dataDir, { ...id, mode })
    return console.log(`Paired${mock ? ' in simulation mode' : ''}.${windows ? ' Start the agent with start.bat' : ''}`)
  }
  if (cmd !== 'run') throw new Error(`Unknown command "${cmd}". Try: help`)
  await run(env, cloud)
  process.exit() // a scan still in progress must not hold up a stop
}

async function check(env: ReturnType<typeof loadEnv>) {
  const probe = realProbe(env), text = existsSync(join(root, '.env')) ? readFileSync(join(root, '.env'), 'utf8') : ''
  const hosts = (k: string) => (new RegExp(`^${k}=(.*)$`, 'm').exec(text)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const targets = [...hosts('ROUTEROS_HOSTS').map((ip) => ({ ip, driver: 'routeros' as const })), ...hosts('SNMP_HOSTS').map((ip) => ({ ip, driver: 'snmp' as const })), ...hosts('NVR_HOST').map((ip) => ({ ip, driver: 'hikvision' as const })), ...hosts('PIHOLE_HOST').map((ip) => ({ ip, driver: 'pihole' as const }))]
  if (!targets.length) return console.log('No hosts in ROUTEROS_HOSTS, SNMP_HOSTS, NVR_HOST or PIHOLE_HOST yet.')
  const count = (r: Reading) => { if (r.source === 'pihole-api') return `names ${r.details.dns_ok ? 'answered' : 'NOT answered'}, blocking ${(r.details.pihole as { blocking?: string } | undefined)?.blocking ?? 'not reported'}`; const n = (k: string) => (r.details[k] as unknown[] | undefined)?.length ?? 0; return r.source === 'hikvision-isapi' ? `${n('disks')} disks, ${n('channels')} cameras` : `${r.interfaces.length} interfaces` }
  await pool(targets, 6, async (t) => {
    const p = await probe.ping(t.ip)
    try {
      const r = (await probe.read({ id: t.ip, name: t.ip, category: 'unknown', ...t }))!
      const missing = Object.entries(r.metric_status).filter(([, v]) => v.state === 'unavailable').map(([k, v]) => `${k} (${v.reason})`)
      console.log(`OK    ${t.ip}  ${r.facts.identity ?? ''}  ${r.facts.model ?? ''}  ${r.facts.firmware ?? ''}  ${count(r)}${missing.length ? `\n      Not available: ${missing.join('; ')}` : ''}`)
    } catch (e) { console.log(`FAIL  ${t.ip}  ping ${p.alive ? 'ok' : 'failed'}; ${t.driver}: ${errText(e)}`) }
  })
}

async function run(env: ReturnType<typeof loadEnv>, cloud: Cloud) {
  initLog(join(env.dataDir, 'logs'))
  const id = loadIdentity(env.dataDir)
  if (!id) throw new NeedsAttention(`This agent is not paired yet. Run ${windows ? 'install.bat' : 'install.sh'} or: node dist/index.js pair`)
  if (mock && id.mode !== 'mock') throw new NeedsAttention('This agent is paired as a real agent; --mock is refused')
  const pidFile = join(env.dataDir, 'agent.pid'), stopFile = join(env.dataDir, 'stop')
  // A running agent refreshes this file, so one left by a power cut (whose number Windows may reuse) is not trusted.
  if (existsSync(pidFile) && Date.now() - statSync(pidFile).mtimeMs < 15_000) {
    const old = Number(readFileSync(pidFile, 'utf8'))
    if (old !== process.pid && alive(old)) throw new NeedsAttention(`The agent is already running (process ${old})`)
  }
  mkdirSync(env.dataDir, { recursive: true }); rmSync(stopFile, { force: true }); writeFileSync(pidFile, String(process.pid))
  let stopping = false, wake: (() => void) | undefined
  const stop = () => { stopping = true; wake?.() }
  process.on('SIGINT', stop); process.on('SIGTERM', stop)
  // stop.bat creates this file: a clean stop without killing processes.
  const watcher = setInterval(() => {
    if (existsSync(stopFile)) stop()
    try { const n = new Date(); utimesSync(pidFile, n, n) } catch { /* recreated on next start */ }
  }, 1000)
  const sleep = (ms: number) => new Promise<void>((ok) => { if (stopping) return ok(); const t = setTimeout(ok, ms); wake = () => { clearTimeout(t); ok() } })

  log.info(`HomeNOC agent ${VERSION} started (${id.mode} mode, process ${process.pid})`)
  const cachePath = join(env.dataDir, 'config.json'), queue = new Queue(env.dataDir), collector = new Collector(id.mode === 'mock' ? mockProbe() : realProbe(env))
  let cfg: AgentConfig | undefined = readCache(cachePath)
  let cfgAt = -Infinity, lastError: string | undefined, scanning = false, offline = false, revoked = false
  const schedule = new ScanSchedule(cfg)
  // Used after every check and after every scan. If an upload is already running it sends the new files too.
  const upload = async (enough: () => boolean) => {
    const r = await queue.flush((b) => cloud.ingest(id, b), enough)
    if (r.busy) return
    if (r.error?.unauthorized) { revoked = true; wake?.(); return }
    if (r.error && !offline) log.warn(`Upload paused, data is kept locally: ${r.error.message}`)
    if (!r.error && offline) log.info(`Connection restored; ${r.sent} queued batch(es) uploaded`)
    offline = !!r.error
    if (r.last && (r.last.scan_requested_at ?? null) !== (cfg?.scan_requested_at ?? null)) cfgAt = -Infinity
  }
  // Someone is waiting in the app for this one, so it is checked more often than the devices are.
  const speed = new SpeedJobs({ next: () => cloud.nextSpeedTest(id, windows || linux || id.mode === 'mock'), update: (t, u) => cloud.speedUpdate(id, t, u) }, id.mode === 'mock' ? { international: simulatedSpeed, local: simulatedSpeed } : { international: measureSpeed, local: ooklaSpeed({ ...ookla, server: env.speedServer, supported: windows || linux }) })
  const speedTimer = setInterval(() => { if (!stopping && !revoked) void speed.poll() }, 10_000)
  const tools = new ToolJobs({ next: () => cloud.nextTool(id), update: (r, u) => cloud.toolUpdate(id, r, u) }, id.mode === 'mock' ? simulatedTools : realTools(env.piholeHost))
  const toolTimer = setInterval(() => { if (!stopping && !revoked) void tools.poll() }, 5000)
  try {
    while (!stopping) {
      if (revoked) throw new NeedsAttention('This agent was revoked in the dashboard. Pair it again to continue.')
      const started = performance.now()
      if (started - cfgAt > 300_000 || !cfg) {
        try { cfg = safe(await cloud.config(id)); cfgAt = started; writeFileSync(cachePath + '.tmp', JSON.stringify(cfg)); renameSync(cachePath + '.tmp', cachePath) } catch (e) {
          if (e instanceof CloudError && e.unauthorized) throw new NeedsAttention('This agent was revoked in the dashboard. Pair it again to continue.')
          log.warn(`Using saved settings: ${errText(e)}`)
        }
      }
      if (cfg) {
        try { queue.push(await collector.collect(cfg, { queue_depth: queue.depth, last_error: lastError })); lastError = undefined } catch (e) { lastError = errText(e); log.error(`Collection failed: ${lastError}`) }
        if (schedule.due(cfg, scanning)) {
          scanning = true
          collector.scan(cfg).then((b) => { queue.push(b); log.info(`Scan found ${(b.discovered as unknown[]).length} addresses`) })
            .catch((e) => { lastError = `Scan failed: ${errText(e)}`; log.error(lastError) })
            .then(() => { scanning = false; return upload(() => stopping) }).catch((e) => log.error(`Upload failed: ${errText(e)}`))
        }
        await upload(() => stopping || performance.now() - started > 45_000)
      }
      if (revoked) throw new NeedsAttention('This agent was revoked in the dashboard. Pair it again to continue.')
      await sleep(Math.max(1000, (cfg?.poll_interval_s ?? 60) * 1000 - (performance.now() - started)))
    }
  } finally { clearInterval(watcher); clearInterval(speedTimer); clearInterval(toolTimer); rmSync(pidFile, { force: true }); rmSync(stopFile, { force: true }); log.info('Agent stopped') }
}
/** The cloud only suggests targets. Whatever it says, this computer contacts private devices and at most four internet test addresses. */
const safe = (c: AgentConfig): AgentConfig => ({ ...c, devices: c.devices.filter((d) => isPrivateIp(d.ip)), internet_targets: c.internet_targets.slice(0, 4) })
function readCache(path: string): AgentConfig | undefined {
  if (!existsSync(path)) return undefined
  try { return safe(JSON.parse(readFileSync(path, 'utf8'))) } catch { log.warn('Saved settings were damaged and will be downloaded again'); return undefined }
}
function alive(pid: number) { try { process.kill(pid, 0); return true } catch { return false } }

/** 2 tells run-hidden.vbs not to retry: a person has to act first. */
main().catch((e) => { log.error(errText(e)); process.exit(e instanceof NeedsAttention ? 2 : 1) })
