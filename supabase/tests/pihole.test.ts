import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { as, createDb } from './db'

let db: PGlite, uid: string, net: string, pi: string, agent: { agent_id: string; token: string }, t = Date.now() - 7_200_000
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as any
const live = { state: 'live', source: 'pihole-api' }, gone = { state: 'unavailable', source: 'pihole-api', reason: 'x' }
const send = async (details: object, metric_status: object = { pihole: live, dns: live }, status = 'online') => { t += 60_000
  await as(db, null, (q) => q('select agent_ingest($1,$2,$3)', [agent.agent_id, agent.token, { batch_id: randomUUID(), collected_at: new Date(t).toISOString(), mode: 'real', devices: [{ device_id: pi, status, source: 'pihole-api', details, metric_status }] }])) }
const state = (blocking: string, dns_ok = true) => ({ dns_ok, pihole: { blocking } })
const open = async (type: string) => one(`select * from alerts where network_id=$1 and type=$2 and status='open'`, [net, type])
const times = async (n: number, f: () => Promise<void>) => { for (let i = 0; i < n; i++) await f() }

beforeAll(async () => {
  db = await createDb()
  uid = (await one(`insert into auth.users(email,raw_user_meta_data) values('p@example.test','{"display_name":"P"}') returning id`)).id
  net = (await as(db, uid, (q) => q(`select create_network('Home','192.168.88.0/24',true) id`)))[0].id
  const [{ code }] = await as(db, uid, (q) => q('select * from create_pairing_code($1)', [net]))
  agent = (await as(db, null, (q) => q(`select agent_pair($1,'Pi','real','1','linux') r`, [code])))[0].r
  pi = (await as(db, uid, (q) => q(`insert into devices(network_id,name,category,ip,driver,is_monitored) values($1,'Pi','server','192.168.88.43','pihole',true) returning id`, [net])))[0].id
}, 60000)

describe('Pi-hole alerts', () => {
  it('gives every network both rules', async () => { expect((await one(`select count(*)::int c from alert_rules where network_id=$1 and type in ('pihole_off','dns_down')`, [net])).c).toBe(2) })
  it('stays quiet while blocking is on, or paused for a short time', async () => {
    await times(3, () => send(state('enabled'))); await times(9, () => send(state('disabled'))); await send(state('enabled')); await times(9, () => send(state('disabled')))
    expect(await open('pihole_off')).toBeUndefined(); expect(await open('dns_down')).toBeUndefined(); await send(state('enabled'))
  })
  it('reports blocking that stays off, and clears it', async () => {
    await times(10, () => send(state('disabled'))); expect(await open('pihole_off')).toMatchObject({ severity: 'warning', device_id: pi })
    await send({ dns_ok: true }, { pihole: gone, dns: live }); await send(state('unknown')); expect(await open('pihole_off')).toBeDefined()
    await send(state('enabled')); expect(await open('pihole_off')).toBeUndefined()
  })
  it('reports DNS that stopped answering as critical, and clears it', async () => {
    await times(2, () => send(state('enabled', false))); expect(await open('dns_down')).toBeUndefined()
    await send(state('enabled', false)); expect(await open('dns_down')).toMatchObject({ severity: 'critical' })
    await send(state('enabled')); expect(await open('dns_down')).toBeUndefined()
  })
  it('leaves a computer that is off to the offline alert', async () => { await times(4, () => send({ dns_ok: false }, { pihole: gone, dns: live }, 'offline')); expect(await open('dns_down')).toBeUndefined() })
  it('closes its alerts and drops its values when the owner stops reading it', async () => {
    await times(10, () => send(state('disabled', false))); expect(await open('pihole_off')).toBeDefined(); expect(await open('dns_down')).toBeDefined()
    await as(db, uid, (q) => q(`update devices set driver='ping' where id=$1`, [pi]))
    expect(await open('pihole_off')).toBeUndefined(); expect(await open('dns_down')).toBeUndefined()
    const d = await one('select details, metric_status from devices where id=$1', [pi]); expect(d.details).not.toHaveProperty('pihole'); expect(d.details).not.toHaveProperty('dns_ok'); expect(d.metric_status).not.toHaveProperty('pihole')
  })
  it('tells phones that only want serious alerts', async () => {
    await db.query(`insert into push_subscriptions(user_id,endpoint,p256dh,auth) values($1,'https://web.push.apple.com/x',repeat('a',87),repeat('b',22))`, [uid]); await db.query('delete from private.push_queue')
    await as(db, uid, (q) => q(`update devices set driver='pihole' where id=$1`, [pi])); await db.query('delete from alerts where network_id=$1', [net]); t = Date.now() - 11 * 60_000
    await times(10, () => send(state('disabled'))); expect((await one('select serious from private.push_queue'))?.serious).toBe(true)
  })
})
