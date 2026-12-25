import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { as, createDb } from './db'

let db: PGlite, uid: string, net: string, nvr: string, agent: { agent_id: string; token: string }, t = Date.now() - 3_600_000
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as any
const live = { state: 'live', source: 'hikvision-isapi' }, disk = (ok = true) => ({ name: 'hdd1', status: ok ? 'ok' : 'error', ok }), cam = (name: string, recording = true) => ({ no: 1, name, online: true, recording })
const send = async (details: object, metric_status: object = { disks: live, recording: live }) => { t += 60_000
  await as(db, null, (q) => q('select agent_ingest($1,$2,$3)', [agent.agent_id, agent.token, { batch_id: randomUUID(), collected_at: new Date(t).toISOString(), mode: 'real', devices: [{ device_id: nvr, status: 'online', source: 'hikvision-isapi', details, metric_status }] }])) }
const open = async (type: string) => one(`select * from alerts where network_id=$1 and type=$2 and status='open'`, [net, type])

beforeAll(async () => {
  db = await createDb()
  uid = (await one(`insert into auth.users(email,raw_user_meta_data) values('r@example.test','{"display_name":"R"}') returning id`)).id
  net = (await as(db, uid, (q) => q(`select create_network('Home','192.168.88.0/24',true) id`)))[0].id
  const [{ code }] = await as(db, uid, (q) => q('select * from create_pairing_code($1)', [net]))
  agent = (await as(db, null, (q) => q(`select agent_pair($1,'Pi','real','1','linux') r`, [code])))[0].r
  nvr = (await as(db, uid, (q) => q(`update devices set driver='hikvision' where category='nvr' returning id`)))[0].id
}, 60000)

describe('recorder alerts', () => {
  it('stays quiet while everything records', async () => { for (let i = 0; i < 4; i++) await send({ disks: [disk()], channels: [cam('Gate')] }); expect(await open('disk_problem')).toBeUndefined(); expect(await open('recording_stopped')).toBeUndefined() })
  it('reports a bad disk and clears it', async () => {
    await send({ disks: [disk(false)] }); expect(await open('disk_problem')).toBeUndefined()
    await send({ disks: [disk(false)] }); expect(await open('disk_problem')).toMatchObject({ severity: 'critical', device_id: nvr, explanation: expect.stringMatching(/hdd1: error/) })
    await send({ disks: [disk()] }); expect(await open('disk_problem')).toBeUndefined()
  })
  it('reports a recorder that lost its disk', async () => { await send({ disks: [] }); await send({ disks: [] }); expect((await open('disk_problem')).explanation).toMatch(/no disk/); await send({ disks: [disk()] }) })
  it('names the cameras that are not recorded', async () => {
    for (let i = 0; i < 3; i++) await send({ channels: [cam('Gate', false), cam('Garage')] })
    const a = await open('recording_stopped'); expect(a.explanation).toMatch(/Gate/); expect(a.explanation).not.toMatch(/Garage/)
  })
  it('does not judge old values when the recorder cannot be read', async () => {
    const before = await open('recording_stopped'), gone = { state: 'unavailable', source: 'hikvision', reason: 'x' }
    await send({}, { disks: gone, recording: gone }); expect((await open('recording_stopped')).occurrences).toBe(before.occurrences)
  })
  it('does not take "not reported" for "recording again"', async () => { await send({ channels: [{ no: 1, name: 'Gate', online: true }] }); expect(await open('recording_stopped')).toBeDefined(); await send({ disks: [{ name: 'hdd1', status: 'unknown' }] }); expect(await open('disk_problem')).toBeUndefined() })
  it('keeps an alert open while one item is unknown and the others are fine', async () => {
    await send({ channels: [{ no: 1, name: 'Gate', online: true }, cam('Garage')] }); expect(await open('recording_stopped')).toBeDefined()
    for (let i = 0; i < 2; i++) await send({ disks: [disk(false), { ...disk(), name: 'hdd2' }] })
    await send({ disks: [{ name: 'hdd1', status: 'unknown' }, { ...disk(), name: 'hdd2' }] }); expect(await open('disk_problem')).toBeDefined()
    await send({ disks: [disk(), { ...disk(), name: 'hdd2' }] }); expect(await open('disk_problem')).toBeUndefined()
  })
  it('closes its alerts when the owner stops reading the recorder', async () => { await as(db, uid, (q) => q(`update devices set driver='ping' where id=$1`, [nvr])); expect(await open('recording_stopped')).toBeUndefined(); expect((await one('select details from devices where id=$1', [nvr])).details).not.toHaveProperty('channels') })
  it('ignores an upload that was queued before the owner stopped, also with a clock that runs ahead', async () => {
    await as(db, uid, (q) => q(`update devices set driver='hikvision' where id=$1`, [nvr])); t = Date.now() + 4 * 60_000
    for (let i = 0; i < 3; i++) await send({ channels: [cam('Gate', false)] })
    expect(await open('recording_stopped')).toBeDefined()
    await as(db, uid, (q) => q(`update devices set is_monitored=false where id=$1`, [nvr])); expect(await open('recording_stopped')).toBeUndefined()
    t = Date.now() + 8 * 60_000; await send({ channels: [cam('Gate', false)] }); expect(await open('recording_stopped')).toBeUndefined()
  })
  it('gives every network both rules', async () => { expect((await one(`select count(*)::int c from alert_rules where network_id=$1 and type in ('disk_problem','recording_stopped')`, [net])).c).toBe(2) })
})
