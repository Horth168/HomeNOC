import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, createDb } from './db'

let db: PGlite, alice: string, bob: string, net: string, bobNet: string, a: Id, b: Id
interface Id { agent_id: string; token: string }
const user = async (e: string) => ((await db.query('insert into auth.users(email) values($1) returning id', [e])).rows[0] as any).id as string
const pair = async (u: string, n: string): Promise<Id> => {
  const [{ code }] = await as(db, u, (q) => q('select * from create_pairing_code($1)', [n]))
  return (await as(db, null, (q) => q(`select agent_pair($1,'PC','real','1','win') r`, [code])))[0].r
}
const ask = async (u: string | null, n: string) => (await as(db, u, (q) => q('select request_speed_test($1) id', [n])))[0].id as string
const next = async (x: Id) => (await as(db, null, (q) => q('select agent_next_speed_test($1,$2) id', [x.agent_id, x.token])))[0].id as string | null
const askKind = async (u: string | null, n: string, k: string) => (await as(db, u, (q) => q('select request_speed_test($1,$2) id', [n, k])))[0].id as string
const job = async (x: Id) => (await as(db, null, (q) => q('select agent_next_speed_job($1,$2) j', [x.agent_id, x.token])))[0].j as { id: string; kind: string } | null
const put = async (x: Id, id: string, r: object) => (await as(db, null, (q) => q('select agent_speed_update($1,$2,$3,$4) ok', [x.agent_id, x.token, id, r])))[0].ok as boolean
const row = async (id: string) => (await db.query('select * from speed_tests where id=$1', [id])).rows[0] as any
const clear = () => db.exec('delete from speed_tests')

beforeAll(async () => {
  db = await createDb(); alice = await user('a@example.test'); bob = await user('b@example.test')
  net = (await as(db, alice, (q) => q(`select create_network('Home') id`)))[0].id; bobNet = (await as(db, bob, (q) => q(`select create_network('Bob') id`)))[0].id
}, 60000)

describe('speed tests', () => {
  it('needs an agent before one can be requested', async () => {
    await expect(ask(alice, net)).rejects.toThrow(/agent/i)
    a = await pair(alice, net); b = await pair(bob, bobNet)
  })
  it('goes from request to result, and only the agent of that network can take it', async () => {
    const id = await ask(alice, net)
    expect(await next(b)).toBeNull(); expect(await next(a)).toBe(id); expect(await next(a)).toBeNull()
    expect(await put(b, id, { status: 'done', download_bps: 1 })).toBe(false)
    expect(await put(a, id, { status: 'running', phase: 'download', latency_ms: 52.5, jitter_ms: 2, server: 'Cloudflare HKG' })).toBe(true)
    expect(await row(id)).toMatchObject({ status: 'running', phase: 'download', latency_ms: 52.5, download_bps: null })
    expect(await put(a, id, { status: 'done', download_bps: 94e6, upload_bps: 41e6, bytes_used: 2e8 })).toBe(true)
    expect(await row(id)).toMatchObject({ status: 'done', phase: null, latency_ms: 52.5, download_bps: 94000000, upload_bps: 41000000, server: 'Cloudflare HKG' })
    expect(await put(a, id, { status: 'done', download_bps: 1 })).toBe(false)
  })
  it('is visible only to the owner and cannot be written directly', async () => {
    expect(await as(db, alice, (q) => q('select 1 from speed_tests'))).toHaveLength(1); expect(await as(db, bob, (q) => q('select 1 from speed_tests'))).toHaveLength(0)
    await expect(as(db, null, (q) => q('select 1 from speed_tests'))).rejects.toThrow(/permission/)
    await expect(as(db, alice, (q) => q('update speed_tests set download_bps=1'))).rejects.toThrow(/permission/)
    await expect(as(db, alice, (q) => q(`insert into speed_tests(network_id) values($1)`, [net]))).rejects.toThrow(/permission/)
    await expect(ask(bob, net)).rejects.toThrow(/Not found/); await expect(ask(null, net)).rejects.toThrow(/permission/)
    await expect(next({ ...a, token: 'wrong' })).rejects.toThrow(/not authorised/)
    await expect(put({ ...a, token: 'wrong' }, net, { status: 'done' })).rejects.toThrow(/not authorised/)
  })
  it('returns the running test instead of starting a second one', async () => {
    await clear(); const id = await ask(alice, net); expect(await ask(alice, net)).toBe(id); await next(a); expect(await ask(alice, net)).toBe(id)
  })
  it('gives up on tests nobody took or finished', async () => {
    await clear(); const id = await ask(alice, net); await db.query(`update speed_tests set requested_at = now() - interval '3 minutes'`)
    expect(await next(a)).toBeNull(); expect(await row(id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/did not start/) })
    const two = await ask(alice, net); await next(a); await db.query(`update speed_tests set started_at = now() - interval '4 minutes' where id=$1`, [two])
    const three = await ask(alice, net); expect(three).not.toBe(two); expect((await row(two)).status).toBe('failed')
  })
  it('limits how often it can run and drops results older than a year', async () => {
    await clear(); await db.query(`insert into speed_tests(network_id,status,requested_at) select $1,'done',now() - interval '5 minutes' from generate_series(1,10)`, [net])
    await expect(ask(alice, net)).rejects.toThrow(/an hour/)
    await db.query(`update speed_tests set requested_at = now() - interval '400 days'`); await ask(alice, net); expect((await db.query('select 1 from speed_tests')).rows).toHaveLength(1)
  })
  it('refuses impossible values', async () => {
    const id = (await next(a))!
    await expect(put(a, id, { status: 'done', download_bps: -5 })).rejects.toThrow(); await expect(put(a, id, { status: 'queued' })).rejects.toThrow()
  })
  it('tells the agent which kind was asked for', async () => {
    await clear(); const id = await askKind(alice, net, 'local'); expect((await row(id)).kind).toBe('local')
    expect(await job(b)).toBeNull(); expect(await job(a)).toEqual({ id, kind: 'local' }); expect(await job(a)).toBeNull()
    expect(await put(a, id, { status: 'done', download_bps: 252e6 })).toBe(true)
    const two = await ask(alice, net); expect(await job(a)).toEqual({ id: two, kind: 'international' })
  })
  it('never gives a local test to an agent that cannot run one', async () => {
    await clear(); const id = await askKind(alice, net, 'local'); expect(await next(a)).toBeNull(); expect((await row(id)).status).toBe('requested')
  })
  it('runs one kind at a time and refuses unknown kinds and strangers', async () => {
    await expect(ask(alice, net)).rejects.toThrow(/other speed test/)
    await clear(); await expect(askKind(alice, net, 'moon')).rejects.toThrow(/kind/i)
    await expect(askKind(bob, net, 'local')).rejects.toThrow(/Not found/); await expect(askKind(null, net, 'local')).rejects.toThrow(/permission/)
    await expect(job({ ...a, token: 'wrong' })).rejects.toThrow(/not authorised/)
  })
})
