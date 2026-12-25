import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { as, createDb } from './db'

let db: PGlite, alice: string, bob: string, net: string, bobNet: string, agent: { agent_id: string; token: string }
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString()
const newUser = async (e: string) => ((await db.query(`insert into auth.users(email,raw_user_meta_data) values($1,'{"display_name":"T"}') returning id`, [e])).rows[0] as any).id
const pair = async (uid: string, n: string, mode = 'real') => {
  const [{ code }] = await as(db, uid, (q) => q('select * from create_pairing_code($1)', [n]))
  return { code, r: (await as(db, null, (q) => q('select agent_pair($1,$2,$3,$4,$5) r', [code, 'PC', mode, '1', 'win'])))[0].r }
}
const send = async (b: object, a = agent) =>
  (await as(db, null, (q) => q('select agent_ingest($1,$2,$3) r', [a.agent_id, a.token, { batch_id: randomUUID(), collected_at: ago(0), mode: 'real', ...b }])))[0].r
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as any
const all = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as any[]

beforeAll(async () => {
  db = await createDb()
  alice = await newUser('a@example.test'); bob = await newUser('b@example.test')
  net = (await as(db, alice, (q) => q(`select create_network('Home','192.168.88.0/24',true) id`)))[0].id
  bobNet = (await as(db, bob, (q) => q(`select create_network('Bob','192.168.1.0/24',true) id`)))[0].id
  agent = (await pair(alice, net)).r
}, 60000)

describe('setup and isolation', () => {
  it('seeds the example equipment and marks every link as unconfirmed', async () => {
    expect(await as(db, alice, (q) => q('select 1 from devices'))).toHaveLength(17)
    const links = await as(db, alice, (q) => q('select provenance, count(*)::int c from device_connections group by 1 order by 1'))
    expect(links).toEqual([{ provenance: 'inferred', c: 15 }])
  })
  it('hides every table from other users and from anonymous callers', async () => {
    const tables = (await all(`select tablename from pg_tables where schemaname='public'`)).map((r) => r.tablename)
    expect(tables.length).toBeGreaterThan(18)
    for (const t of tables) {
      expect((await one(`select relrowsecurity r from pg_class where oid=('public.'||$1)::regclass`, [t])).r, t).toBe(true)
      await expect(as(db, null, (q) => q(`select * from ${t}`)), t).rejects.toThrow(/permission denied/)
      if (!['users', 'networks', 'push_subscriptions'].includes(t)) expect(await as(db, bob, (q) => q(`select 1 from ${t} where network_id=$1`, [net])), t).toHaveLength(0)
    }
    expect(await as(db, bob, (q) => q('select 1 from networks where id=$1', [net]))).toHaveLength(0)
  })
  it('blocks cross-tenant writes, forged metrics and secret reads', async () => {
    await expect(as(db, bob, (q) => q(`insert into devices(network_id,name) values($1,'x')`, [net]))).rejects.toThrow(/row-level security/)
    await expect(as(db, alice, (q) => q(`update devices set status='online'`))).rejects.toThrow(/permission denied/)
    await expect(as(db, alice, (q) => q(`insert into device_metrics values($1,$1,now(),'x','online')`, [net]))).rejects.toThrow(/permission denied/)
    await expect(as(db, alice, (q) => q('select * from private.agent_tokens'))).rejects.toThrow(/permission denied/)
    await expect(as(db, alice, (q) => q('select private.maintain()'))).rejects.toThrow(/permission denied/)
    await expect(as(db, bob, (q) => q('select * from create_pairing_code($1)', [net]))).rejects.toThrow(/Not found/)
    await expect(as(db, bob, (q) => q('select revoke_agent($1)', [agent.agent_id]))).rejects.toThrow(/Not found/)
    const bobDev = (await one('select id from devices where network_id=$1 limit 1', [bobNet])).id
    const mine = (await one('select id from devices where network_id=$1 limit 1', [net])).id
    await expect(as(db, alice, (q) => q('insert into device_connections(network_id,source_device_id,target_device_id) values($1,$2,$3)', [net, mine, bobDev]))).rejects.toThrow(/foreign key/)
  })
  it('refuses public scan ranges and public device addresses', async () => {
    await expect(as(db, alice, (q) => q(`update monitoring_settings set scan_cidrs='{8.8.8.0/24}'`))).rejects.toThrow(/check constraint/)
    await expect(as(db, alice, (q) => q(`update monitoring_settings set scan_cidrs='{10.0.0.0/8}'`))).rejects.toThrow(/check constraint/)
    await expect(as(db, alice, (q) => q(`insert into devices(network_id,name,ip) values($1,'x','8.8.8.8')`, [net]))).rejects.toThrow(/check constraint/)
    await expect(as(db, alice, (q) => q(`select create_network('x','1.1.1.0/24')`))).rejects.toThrow(/private/)
  })
  it('lets the owner edit settings, layouts and reservations only', async () => {
    await as(db, alice, async (q) => {
      expect(await q(`update monitoring_settings set poll_interval_s=60 returning 1`)).toHaveLength(1)
      expect(await q(`insert into topology_layouts(network_id,positions) values($1,'{"a":1}') on conflict(network_id) do update set positions=excluded.positions returning 1`, [net])).toHaveLength(1)
      expect(await q(`insert into ip_addresses(network_id,ip,assignment,label) values($1,'192.168.88.50','reserved','printer') returning 1`, [net])).toHaveLength(1)
    })
    await expect(as(db, alice, (q) => q(`insert into ip_addresses(network_id,ip,mac,assignment) values($1,'192.168.88.51','00:00:00:00:00:01','observed')`, [net]))).rejects.toThrow(/row-level security/)
  })
})

describe('agent', () => {
  it('uses each pairing code once and keeps demo and real apart', async () => {
    const { code } = await pair(bob, bobNet)
    await expect(as(db, null, (q) => q(`select agent_pair($1,'x','real','1','w')`, [code]))).rejects.toThrow(/invalid or expired/)
    await expect(pair(bob, bobNet, 'mock')).rejects.toThrow(/cannot join/)
  })
  it('rejects bad tokens and revoked agents', async () => {
    await expect(send({}, { ...agent, token: 'nope' })).rejects.toThrow(/not authorised/)
    const b = (await pair(bob, bobNet)).r
    await as(db, bob, (q) => q('select revoke_agent($1)', [b.agent_id]))
    await expect(send({}, b)).rejects.toThrow(/not authorised/)
  })
  it('returns only monitored devices of its own network', async () => {
    const c = (await as(db, null, (q) => q('select agent_config($1,$2) r', [agent.agent_id, agent.token])))[0].r
    expect(c.devices).toHaveLength(15)
    expect(c.scan_cidrs).toEqual(['192.168.88.0/24'])
    expect(c.internet_targets).toEqual(['1.1.1.1', '8.8.8.8'])
  })
  it('stores a batch once, computes rates and picks the WAN', async () => {
    const id = (await one(`select id from devices where network_id=$1 and name='MAIN-ROUTER'`, [net])).id
    const batch = {
      batch_id: randomUUID(), collected_at: ago(30),
      internet: { status: 'online', latency_ms: 12, loss_pct: 0 },
      devices: [{ device_id: id, status: 'online', source: 'routeros-rest', latency_ms: 1, loss_pct: 0, cpu_pct: 7, mem_used_bytes: 40, mem_total_bytes: 100, uptime_s: 5000 }],
      interfaces: [{ device_id: id, name: 'ether1', running: true, is_wan: true, rx_bytes: '18446744073709551615', tx_bytes: 5, source: 'routeros-rest', seconds: 60, rx_delta: 7500000, tx_delta: 750000 }],
      lease_devices: [id], leases: [{ device_id: id, ip: '192.168.88.20', mac: '02:00:00:00:00:20', status: 'bound', is_dynamic: true }],
      firewall_devices: [id], firewall: [{ device_id: id, table_name: 'filter', position: 0, chain: 'input', action: 'drop', bytes: 10, packets: 1 }],
    }
    expect((await send(batch)).duplicate).toBe(false)
    expect((await send(batch)).duplicate).toBe(true)
    expect(await all('select rx_bps,tx_bps from interface_metrics')).toEqual([{ rx_bps: 1000000, tx_bps: 100000 }])
    const h = await one('select samples, rx_bytes from interface_metrics_hourly')
    expect(h).toEqual({ samples: 1, rx_bytes: 7500000 })
    const wan = (await one('select wan_interface_id w from monitoring_settings where network_id=$1', [net])).w
    expect(wan).toBeTruthy()
    const series = await as(db, alice, (q) => q('select * from interface_series($1,1)', [wan]))
    expect(series[0].rx_bps).toBeCloseTo(1000000)
    expect(await as(db, bob, (q) => q('select * from interface_series($1,1)', [wan]))).toHaveLength(0)
    expect(await as(db, alice, (q) => q('select * from interface_series($1,168)', [wan]))).toHaveLength(1)
    expect(await as(db, alice, (q) => q(`select * from daily_usage($1,7,'Asia/Bangkok')`, [wan]))).toHaveLength(1)
    expect(await as(db, alice, (q) => q('select * from device_series($1,24)', [id]))).toHaveLength(1)
  })
  it('does not let an old queued batch overwrite newer state', async () => {
    const id = (await one(`select id from devices where network_id=$1 and name='CORE-SWITCH'`, [net])).id
    await send({ collected_at: ago(20), devices: [{ device_id: id, status: 'online' }] })
    await send({ collected_at: ago(25), devices: [{ device_id: id, status: 'offline' }] })
    expect((await one('select status from devices where id=$1', [id])).status).toBe('online')
    await all(`update alerts set status='resolved', resolved_at=now()-interval '2 days', started_at=now()-interval '3 days' where device_id='${id}'`)
  })
  it('ignores devices that belong to someone else', async () => {
    const other = (await one(`select id from devices where network_id=$1 and name='MAIN-ROUTER'`, [bobNet])).id
    await send({ devices: [{ device_id: other, status: 'offline' }], interfaces: [{ device_id: other, name: 'x', running: true, seconds: 1, rx_delta: 1, tx_delta: 1 }] })
    expect((await one('select status from devices where id=$1', [other])).status).toBe('unknown')
    expect(await all('select 1 from device_interfaces where device_id=$1', [other])).toHaveLength(0)
  })
})

describe('alerts', () => {
  it('opens once, resolves, reopens inside the cooldown, and creates a new one after it', async () => {
    const id = (await one(`select id from devices where network_id=$1 and name='AP-1F'`, [net])).id
    const s = (m: number, status: string) => send({ collected_at: ago(m), devices: [{ device_id: id, status }] })
    const mine = () => all(`select status, occurrences from alerts where device_id=$1 and type='device_offline' order by started_at`, [id])
    await s(19, 'online'); await s(18, 'offline'); await s(17, 'offline')
    expect(await mine()).toEqual([{ status: 'open', occurrences: 2 }])
    await s(16, 'online'); expect((await mine())[0].status).toBe('resolved')
    await s(15, 'offline'); expect(await mine()).toEqual([{ status: 'open', occurrences: 3 }])
    await s(14, 'online')
    await db.query(`update alert_rules set cooldown_minutes=0 where network_id=$1 and type='device_offline'`, [net])
    await s(13, 'offline'); expect(await mine()).toHaveLength(2)
    await s(12, 'online')
  })
  it('late uploads fill history without touching current alerts', async () => {
    const d = (await one(`select id from devices where network_id=$1 and ip='192.168.88.17'`, [net])).id
    const at = (min: number, status: string) => send({ collected_at: ago(min), internet: { status, latency_ms: 5, loss_pct: 0 }, devices: [{ device_id: d, status, source: 'icmp' }] })
    const open = () => all(`select occurrences from alerts where subject=$1 and status='open'`, [d])
    await at(0, 'online'); await at(20, 'offline')
    expect(await open()).toHaveLength(0)
    await at(0, 'offline'); const before = await open(); expect(before).toHaveLength(1)
    await at(21, 'offline'); await at(22, 'online')
    expect(await open()).toEqual(before)
    expect((await one('select count(*)::int c from device_metrics where device_id=$1 and collected_at < $2', [d, ago(10)])).c).toBe(3)
    expect((await one('select status from devices where id=$1', [d])).status).toBe('offline')
    await at(0, 'online')
  })
  it('waits for sustained threshold breaches', async () => {
    const id = (await one(`select id from devices where network_id=$1 and name='ROOM-ROUTER'`, [net])).id
    for (let i = 0; i < 4; i++) await send({ collected_at: ago(11 - i), devices: [{ device_id: id, status: 'online', cpu_pct: 99 }] })
    expect(await all(`select 1 from alerts where type='cpu_high'`)).toHaveLength(0)
    await send({ collected_at: ago(6), devices: [{ device_id: id, status: 'online', cpu_pct: 99 }] })
    expect(await all(`select 1 from alerts where type='cpu_high' and status='open'`)).toHaveLength(1)
  })
  it('flags a silent agent and clears it when uploads resume', async () => {
    await db.query(`update agents set last_seen_at=now()-interval '1 hour' where id=$1`, [agent.agent_id])
    await db.query('select private.check_agents()'); await db.query('select private.check_agents()')
    expect(await all(`select 1 from alerts where type='agent_offline' and status='open' and network_id=$1`, [net])).toHaveLength(1)
    await send({})
    expect(await all(`select 1 from alerts where type='agent_offline' and status='open' and network_id=$1`, [net])).toHaveLength(0)
  })
})

describe('discovery', () => {
  const scan = (rows: object[], m = 0) => send({ collected_at: ago(m), discovered: rows, scan_complete: true })
  it('takes a silent baseline, then alerts on newcomers and conflicts', async () => {
    await scan([{ ip: '192.168.88.1', mac: '02:00:00:00:00:01' }, { ip: '192.168.88.60', mac: '02:00:00:00:00:60', hostname: 'laptop' }], 0)
    expect(await all(`select 1 from alerts where type='new_device'`)).toHaveLength(0)
    expect((await one(`select mac from devices where network_id=$1 and name='MAIN-ROUTER'`, [net])).mac).toBe('02:00:00:00:00:01')
    // same MAC on a second address must not move the managed address
    await scan([{ ip: '172.16.201.1', mac: '02:00:00:00:00:01' }], 0)
    expect((await one(`select host(ip) ip from devices where network_id=$1 and name='MAIN-ROUTER'`, [net])).ip).toBe('192.168.88.1')
    await scan([{ ip: '192.168.88.61', mac: '02:00:00:00:00:61', vendor: 'Acme' }, { ip: '192.168.88.1', mac: '02:00:00:00:00:99' }], 0)
    expect(await all(`select 1 from alerts where type='ip_conflict' and status='open'`)).toHaveLength(1)
    const d = await one(`select id from devices where network_id=$1 and mac='02:00:00:00:00:61'`, [net])
    expect((await one(`select status from alerts where type='new_device' and device_id=$1`, [d.id])).status).toBe('open')
    await as(db, alice, (q) => q('update devices set is_known=true where id=$1', [d.id]))
    expect((await one(`select status from alerts where type='new_device' and device_id=$1`, [d.id])).status).toBe('resolved')
  })
  it('ignores a scan that was queued before the newest data', async () => {
    await scan([{ ip: '192.168.88.77', mac: '02:00:00:00:00:77' }], 30)
    expect(await all(`select 1 from devices where mac='02:00:00:00:00:77'`)).toHaveLength(0)
  })
  it('refuses a batch with an absurd number of rows', async () => {
    await expect(send({ events: Array.from({ length: 1001 }, () => ({})) })).rejects.toThrow(/too many rows/)
  })
  it('suggests a link only when a port has one known neighbour', async () => {
    const id = async (n: string) => (await one('select id from devices where network_id=$1 and name=$2', [net, n])).id
    const sw = await id('CORE-SWITCH')
    await send({ neighbors: [{ device_id: sw, interface: 'ether2', ip: '192.168.88.43' }, { device_id: sw, interface: 'ether3', ip: '192.168.88.45' }, { device_id: sw, interface: 'ether3', ip: '192.168.88.47' }] })
    expect(await all(`select source_port,provenance from device_connections where source_device_id=$1 and network_id=$2`, [sw, net])).toEqual([{ source_port: 'ether2', provenance: 'inferred' }])
  })
})

describe('retention', () => {
  it('refuses settings that would outgrow the free database', async () => {
    await expect(db.query('update monitoring_settings set raw_retention_days=14')).rejects.toThrow(/check constraint/)
  })
  it('removes expired raw rows and keeps hourly history', async () => {
    const i = await one('select id, network_id from device_interfaces limit 1')
    await db.query(`insert into interface_metrics values($1,$2,now()-interval '9 days','t',60,1,1,1,1)`, [i.network_id, i.id])
    await db.query(`insert into interface_metrics_hourly values($1,$2,date_trunc('hour',now()-interval '9 days'),1,60,1,1,1,1)`, [i.network_id, i.id])
    await db.query('select private.maintain()')
    expect(await all(`select 1 from interface_metrics where collected_at<now()-interval '8 days'`)).toHaveLength(0)
    expect(await all(`select 1 from interface_metrics_hourly where hour<now()-interval '8 days'`)).toHaveLength(1)
  })
})
