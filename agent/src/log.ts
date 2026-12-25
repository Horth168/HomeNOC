import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const LIMIT = 5 * 1024 * 1024
let file: string | undefined
const secrets = new Set<string>()
export const initLog = (dir: string) => { mkdirSync(dir, { recursive: true }); file = join(dir, 'agent.log') }
/** Registered values are masked in every log line and in errors sent to the cloud. */
export const redactSecret = (s?: string) => { if (s && s.length >= 3) secrets.add(s) }
export const redact = (t: string): string => { for (const s of secrets) t = t.split(s).join('***'); return t }
export const errText = (e: unknown): string => redact(e instanceof Error ? e.message || (e as NodeJS.ErrnoException).code || e.name : String(e))
function write(level: string, msg: string) {
  const line = `${new Date().toISOString()} ${level} ${redact(msg)}`
  console.log(line)
  if (!file) return
  try {
    if (existsSync(file) && statSync(file).size > LIMIT) renameSync(file, file + '.1')
    appendFileSync(file, line + '\n')
  } catch (e) { console.error('Cannot write log file:', e) }
}
export const log = { info: (m: string) => write('INFO ', m), warn: (m: string) => write('WARN ', m), error: (m: string) => write('ERROR', m) }
