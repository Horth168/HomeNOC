import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import http from 'node:http'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import snmp from 'net-snmp'
import { readRouterOs } from '../src/routeros.js'
import { openSnmp, readSnmp } from '../src/snmp.js'
// @ts-expect-error plain JS development tool
import { startBackend } from '../../tools/local-backend/server.mjs'

const listen = (s: http.Server) => new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as any).port)))
const REPLIES: Record<string, unknown> = {
  'system/resource': { 'cpu-load': '7', 'total-memory': '1000', 'free-memory': '600', uptime: '9d1h1m42s', version: '7.20.1 (stable)', 'board-name': 'Example-Router' },
  'system/identity': { name: 'TEST-ROUTER' }, 'system/health': [{ name: 'cpu-temperature', value: '44', type: 'C' }],
  interface: [{ name: 'ether1', type: 'ether', running: 'true', disabled: 'false', 'rx-byte': '100', 'tx-byte': '50', 'rx-error': '2', 'mac-address': '02:00:00:00:00:01' }, { name: 'ether2', type: 'ether', running: 'false', 'rx-byte': '0', 'tx-byte': '0' }, { name: 'lo', type: 'loopback' }],
  'interface/ethernet': [{ name: 'ether1' }, { name: 'ether2' }], 'interface/ethernet/monitor': [{ name: 'ether1', rate: '1Gbps', 'full-duplex': 'true' }, { name: 'ether2' }],
  'ip/dhcp-server/lease': [{ address: '10.0.0.5', 'mac-address': '02:00:00:00:00:05', 'host-name': 'tv', status: 'bound', dynamic: 'true', 'expires-after': '10m' }],
  'ip/route': [{ 'dst-address': '0.0.0.0/0', active: 'true', gateway: '100.64.0.1', 'immediate-gw': '100.64.0.1%ether1' }],
  'ip/firewall/filter': [{ chain: 'input', action: 'drop', bytes: '99', packets: '3', protocol: 'tcp' }], 'ip/firewall/nat': [], 'ip/arp': [], 'ip/neighbor': [{ interface: 'ether2,bridge', identity: 'SW', address: '10.0.0.2' }], 'ip/dhcp-client': [],
  'ip/firewall/connection/tracking': { 'total-entries': '321', 'max-entries': '9999' }, log: [{ '.id': '*1', topics: 'system,error,critical', message: 'login failure for user x', time: '10:00:00' }, { '.id': '*2', topics: 'dhcp,info', message: 'noise' },
    { '.id': '*3', topics: 'system,info,account', message: 'user mon logged in from 10.0.0.9 via rest-api' }, { '.id': '*4', topics: 'system,error,critical', message: 'login failure for user admin from 10.0.0.66 via api' }],
}
describe('RouterOS REST', () => {
  let port = 0; const calls: string[] = []
  const srv = http.createServer((q, s) => {
    const p = q.url!.replace('/rest/', ''); calls.push(`${q.method} ${p}`)
    if (q.headers.authorization !== 'Basic ' + Buffer.from('mon:pw').toString('base64')) return s.writeHead(401).end('{"error":401}')
    if (!(p in REPLIES)) return s.writeHead(400).end('{"detail":"no such command prefix"}')
    s.end(JSON.stringify(REPLIES[p]))
  })
  beforeAll(async () => { port = await listen(srv) }); afterAll(() => { srv.close() })
  const c = (password: string) => ({ user: 'mon', password, scheme: 'http' as const, port })
  it('maps a full reading and marks missing features unavailable', async () => {
    const r = await readRouterOs('127.0.0.1', c('pw'), Date.UTC(2026, 0, 1))
    expect(r.facts).toMatchObject({ cpu_pct: 7, mem_used_bytes: 400, uptime_s: 781302, identity: 'TEST-ROUTER', temperature_c: 44, active_connections: 321 })
    expect(r.metric_status.poe).toMatchObject({ state: 'unavailable' }); expect(r.metric_status.voltage).toMatchObject({ state: 'unavailable', reason: 'This board has no such sensor' })
    expect(r.interfaces).toHaveLength(2)
    expect(r.interfaces[0]).toMatchObject({ speed_bps: 1e9, full_duplex: true, is_wan: true, rx_errors: 2 }); expect(r.interfaces[1]).toMatchObject({ is_wan: false, neighbor: 'SW', speed_bps: undefined })
    expect(r.leases![0]!.expires_at).toBe('2026-01-01T00:10:00.000Z'); expect(r.firewall![0]!.summary).toBe('protocol=tcp')
    expect(r.events!.map((e) => e.message)).toEqual([expect.stringContaining('login failure for user x'), expect.stringContaining('10.0.0.66 via api')])
    expect(calls.filter((x) => !x.startsWith('GET'))).toEqual(['POST interface/ethernet/monitor'])
  })
  it('reads PoE power with the read-only monitor call, and only for ports that supply power', async () => {
    REPLIES['interface/ethernet/poe'] = [{ name: 'ether1', 'poe-out': 'auto-on' }, { name: 'ether2', 'poe-out': 'off' }]
    REPLIES['interface/ethernet/poe/monitor'] = [{ name: 'ether1', 'poe-out-status': 'powered-on', 'poe-out-power': '4.2W' }]
    const r = await readRouterOs('127.0.0.1', c('pw')); delete REPLIES['interface/ethernet/poe']; delete REPLIES['interface/ethernet/poe/monitor']
    expect(r.interfaces[0]).toMatchObject({ poe_enabled: true, poe_status: 'powered-on', poe_power_w: 4.2 }); expect(r.interfaces[1]).toMatchObject({ poe_enabled: false, poe_power_w: undefined })
  })
  it('fails instead of hanging when the router drops the connection mid-reply', async () => {
    const cut = http.createServer((_, s) => { s.writeHead(200, { 'content-length': '500' }); s.write('{"cpu'); setTimeout(() => s.destroy(), 30) }), p = await listen(cut)
    await expect(readRouterOs('127.0.0.1', { ...c('pw'), port: p })).rejects.toMatchObject({ kind: 'unreachable' }); cut.close()
  }, 5000)
  it('reports a wrong password and an unreachable router clearly', async () => {
    await expect(readRouterOs('127.0.0.1', c('no'))).rejects.toMatchObject({ kind: 'auth' })
    await expect(readRouterOs('127.0.0.1', { ...c('pw'), port: 1 })).rejects.toMatchObject({ kind: 'unreachable' })
  })
})
describe('SNMP over UDP', () => {
  const port = 20000 + Math.floor(Math.random() * 20000); let agent: any
  beforeAll(() => {
    const S = snmp as any, T = S.ObjectType, RO = S.MaxAccess['read-only']
    agent = S.createAgent({ port, address: '127.0.0.1', disableAuthorization: false }, () => {}); agent.getAuthorizer().addCommunity('test-ro')
    const mib = agent.getMib()
    const scalar = (name: string, oid: string, type: number, v: unknown) => { mib.registerProvider({ name, type: S.MibProviderType.Scalar, oid, scalarType: type, maxAccess: RO }); mib.setScalarValue(name, v) }
    scalar('d', '1.3.6.1.2.1.1.1', T.OctetString, 'Test switch'); scalar('u', '1.3.6.1.2.1.1.3', T.TimeTicks, 360000); scalar('n', '1.3.6.1.2.1.1.5', T.OctetString, 'POE-SW')
    const table = (name: string, oid: string, cols: [number, number][], rows: unknown[][]) => {
      mib.registerProvider({ name, type: S.MibProviderType.Table, oid, maxAccess: S.MaxAccess['not-accessible'], tableColumns: cols.map(([number, type]) => ({ number, name: `c${number}`, type, maxAccess: RO })), tableIndex: [{ columnName: `c${cols[0]![0]}` }] })
      for (const r of rows) mib.addTableRow(name, r)
    }
    table('ifT', '1.3.6.1.2.1.2.2.1', [[1, T.Integer], [2, T.OctetString], [3, T.Integer], [5, T.Gauge], [7, T.Integer], [8, T.Integer], [10, T.Counter], [16, T.Counter]], [[1, 'Gi1', 6, 1000000000, 1, 1, 4000, 5000], [2, 'Gi2', 6, 0, 1, 2, 0, 0]])
  })
  afterAll(() => agent.close())
  it('reads standard tables and admits what is missing', async () => {
    const r = await readSnmp(openSnmp('127.0.0.1', { version: '2c', community: 'test-ro', port }))
    expect(r.facts).toMatchObject({ uptime_s: 3600, identity: 'POE-SW' }); expect(r.facts.cpu_pct).toBeUndefined()
    expect(r.interfaces.map((i) => [i.name, i.running, i.speed_bps, i.rx_bytes])).toEqual([['Gi1', true, 1e9, '4000'], ['Gi2', false, undefined, '0']])
    expect(r.metric_status.poe!.state).toBe('unavailable'); expect(r.metric_status.clients!.reason).toMatch(/vendor/)
  }, 30000)
  it('fails cleanly with a wrong community', async () => {
    await expect(readSnmp(openSnmp('127.0.0.1', { version: '2c', community: 'wrong', port }))).rejects.toThrow(/timed out/i)
  }, 15000)
})
describe('agent process against the real migrations', () => {
  let b: any
  const root = mkdtempSync(join(tmpdir(), 'nocagent-'))
  const cli = (...a: string[]) => spawn(process.execPath, ['--import', 'tsx', join(import.meta.dirname, '..', 'src', 'index.ts'), ...a], { env: { ...process.env, HOMENOC_AGENT_ROOT: root } })
  const done = (p: ReturnType<typeof cli>) => new Promise<{ code: number | null; out: string }>((ok) => { let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d)); p.on('close', (code) => ok({ code, out })) })
  const rpc = async (path: string, body: object, token?: string) => (await fetch(b.url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json() as any
  beforeAll(async () => { b = await startBackend({ port: 0, quiet: true }); writeFileSync(join(root, '.env'), `SUPABASE_URL=${b.url}\nSUPABASE_PUBLISHABLE_KEY=${b.key}\n`) }, 60000)
  afterAll(async () => { await b.close() })
  const until = async (f: () => Promise<boolean>, ms = 25000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)) } return false }
  it('pairs, uploads, survives an outage without loss or duplicates, and stops cleanly', async () => {
    const { access_token: t } = await rpc('/auth/v1/signup', { email: 'x@example.test', password: 'test-only-pw' })
    const net = await rpc('/rest/v1/rpc/create_network', { p_name: 'Demo', p_cidr: '192.168.88.0/24', p_starter: true, p_demo: true }, t)
    const [{ code }] = await rpc('/rest/v1/rpc/create_pairing_code', { p_network: net }, t)
    const real = await done(cli('pair', code)); expect(real.out).toMatch(/cannot join a demo/); expect(real.code).toBe(1)
    const paired = await done(cli('pair', code, '--mock')); expect(paired.out).toMatch(/Paired in simulation/)
    await b.db.query(`update monitoring_settings set poll_interval_s=30`)
    const p = cli('run', '--mock'), end = done(p)
    const n = async (sql: string) => Number(((await b.db.query(sql)).rows[0] as any).n)
    expect(await until(async () => (await n('select count(*) n from device_interfaces')) > 50 && (await n(`select count(*) n from ip_addresses`)) === 2)).toBe(true)
    writeFileSync(join(root, 'data', 'stop'), '')
    expect((await end).code).toBe(0); expect(existsSync(join(root, 'data', 'agent.pid'))).toBe(false)
    expect(readdirSync(join(root, 'data', 'queue'))).toHaveLength(0)
    expect(readFileSync(join(root, 'data', 'logs', 'agent.log'), 'utf8')).not.toContain(JSON.parse(readFileSync(join(root, 'data', 'identity.json'), 'utf8')).token)
    // Outage: point the agent at a dead port, collect once, then reconnect.
    const before = await n('select count(*) n from internet_metrics')
    writeFileSync(join(root, '.env'), `SUPABASE_URL=http://127.0.0.1:9\nSUPABASE_PUBLISHABLE_KEY=k\n`)
    const off = cli('run', '--mock'), offEnd = done(off)
    expect(await until(async () => existsSync(join(root, 'data', 'queue')) && readdirSync(join(root, 'data', 'queue')).filter((f) => f.endsWith('.json')).length >= 2)).toBe(true)
    writeFileSync(join(root, 'data', 'stop'), ''); expect((await offEnd).code).toBe(0)
    expect(await n('select count(*) n from internet_metrics')).toBe(before)
    writeFileSync(join(root, '.env'), `SUPABASE_URL=${b.url}\nSUPABASE_PUBLISHABLE_KEY=${b.key}\n`)
    const on = cli('run', '--mock'), onEnd = done(on)
    expect(await until(async () => (await n('select count(*) n from internet_metrics')) >= before + 2)).toBe(true)
    writeFileSync(join(root, 'data', 'stop'), ''); await onEnd
    expect(readdirSync(join(root, 'data', 'queue'))).toHaveLength(0)
    expect(await n('select count(*)-count(distinct collected_at) n from internet_metrics')).toBe(0)
  }, 120000)
})
