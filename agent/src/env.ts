import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isPrivateIp } from './net.js'
import { redactSecret } from './log.js'

export const VERSION = '1.7.0'
export interface RouterOsCreds { user: string; password: string; scheme: 'http' | 'https'; port: number; ca?: string }
export interface SnmpCreds { port?: number; version: '1' | '2c' | '3'; community?: string; user?: string; authKey?: string; privKey?: string }
export interface HikvisionCreds { user: string; password: string }
export interface PiholeCreds { password: string }
export interface Env {
  root: string; dataDir: string; supabaseUrl: string; supabaseKey: string; agentName: string
  /** Ookla server for the local speed test. Without one the tool picks a different server each time. */
  speedServer?: string
  routeros: (ip: string) => RouterOsCreds | undefined; snmp: (ip: string) => SnmpCreds | undefined
  hikvision: (ip: string) => HikvisionCreds | undefined
  pihole: (ip: string) => PiholeCreds | undefined
  /** Where names are looked up at home, when a Pi-hole is set up. */
  piholeHost?: string
}
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw)
    if (m) out[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, '$2')
  }
  return out
}
export function loadEnv(root: string, source?: Record<string, string | undefined>): Env {
  const path = join(root, '.env')
  const e = source ?? { ...(existsSync(path) ? parseEnvFile(readFileSync(path, 'utf8')) : {}), ...process.env }
  const list = (k: string) => (e[k] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const per = (k: string, ip: string) => e[`${k}__${ip.replaceAll('.', '_')}`] || e[k] || undefined
  for (const [k, v] of Object.entries(e)) if (/PASSWORD|COMMUNITY|AUTH_KEY|PRIV_KEY/.test(k)) redactSecret(v)
  const rosHosts = list('ROUTEROS_HOSTS'), snmpHosts = list('SNMP_HOSTS'), nvrHosts = list('NVR_HOST'), piholeHosts = list('PIHOLE_HOST')
  for (const h of [...rosHosts, ...snmpHosts, ...nvrHosts, ...piholeHosts]) if (!isPrivateIp(h)) throw new Error(`${h} in .env is not a private IPv4 address`)
  const url = (e.SUPABASE_URL ?? '').replace(/\/+$/, '')
  if (url && !/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) throw new Error('SUPABASE_URL must start with https://')
  const key = e.SUPABASE_PUBLISHABLE_KEY || e.SUPABASE_ANON_KEY || ''
  if (key.startsWith('sb_secret_') || jwtRole(key) === 'service_role') throw new Error('SUPABASE_PUBLISHABLE_KEY holds a secret key. Use the publishable (anon) key instead.')
  if (e.LOCAL_SPEED_SERVER && !/^\d{1,9}$/.test(e.LOCAL_SPEED_SERVER)) throw new Error('LOCAL_SPEED_SERVER in .env must be a server number, for example 10574')
  const caPath = (ip: string) => per('ROUTEROS_CA_FILE', ip)
  return {
    root, supabaseUrl: url, supabaseKey: key, dataDir: resolve(root, e.HOMENOC_DATA_DIR || 'data'), agentName: e.AGENT_NAME || (process.platform === 'win32' ? 'Windows PC' : 'Linux'), speedServer: e.LOCAL_SPEED_SERVER || undefined,
    // Credentials are only ever sent to hosts listed locally, so editing a device in the cloud cannot redirect them.
    routeros: (ip) => {
      const user = per('ROUTEROS_USERNAME', ip), password = per('ROUTEROS_PASSWORD', ip)
      if (!rosHosts.includes(ip) || !user || password === undefined) return undefined
      const scheme = per('ROUTEROS_SCHEME', ip) === 'http' ? 'http' : 'https'
      const ca = caPath(ip)
      return { user, password, scheme, port: Number(per('ROUTEROS_PORT', ip)) || (scheme === 'https' ? 443 : 80), ca: ca ? readFileSync(resolve(root, ca), 'utf8') : undefined }
    },
    hikvision: (ip) => {
      const user = per('NVR_USERNAME', ip), password = per('NVR_PASSWORD', ip)
      if (!nvrHosts.includes(ip) || !user || !password) return undefined
      // The name travels inside quotes in the request.
      if (!/^[\w.@-]{1,64}$/.test(user)) throw new Error('NVR_USERNAME in .env may only contain letters, numbers and . _ @ -')
      return { user, password }
    },
    piholeHost: piholeHosts[0],
    pihole: (ip) => {
      const password = per('PIHOLE_PASSWORD', ip)
      return piholeHosts.includes(ip) && password ? { password } : undefined
    },
    snmp: (ip) => {
      if (!snmpHosts.includes(ip)) return undefined
      const v = per('SNMP_VERSION', ip) ?? '2c'
      if (v === '3') return { version: '3', user: per('SNMP_USER', ip), authKey: per('SNMP_AUTH_KEY', ip), privKey: per('SNMP_PRIV_KEY', ip) }
      const community = per('SNMP_COMMUNITY', ip)
      return community ? { version: v === '1' ? '1' : '2c', community } : undefined
    },
  }
}
function jwtRole(k: string): string | undefined {
  try { return JSON.parse(Buffer.from(k.split('.')[1] ?? '', 'base64url').toString()).role } catch { return undefined }
}
export interface Identity { agent_id: string; token: string; network_id: string; mode: 'real' | 'mock' }
export const loadIdentity = (dir: string): Identity | undefined => {
  const f = join(dir, 'identity.json')
  if (!existsSync(f)) return undefined
  const id = JSON.parse(readFileSync(f, 'utf8')) as Identity
  redactSecret(id.token)
  return id
}
export const saveIdentity = (dir: string, id: Identity) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'identity.json'), JSON.stringify(id), { mode: 0o600 })
}
