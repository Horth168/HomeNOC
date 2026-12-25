import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, createDb } from './db'

interface Id { agent_id: string; token: string }
let db: PGlite, alice: string, bob: string, net: string, bobNet: string, a: Id, b: Id
const user = async (e: string) => ((await db.query('insert into auth.users(email) values($1) returning id', [e])).rows[0] as any).id as string
const pair = async (u: string, n: string): Promise<Id> => {
  const [{ code }] = await as(db, u, (q) => q('select * from create_pairing_code($1)', [n]))
  return (await as(db, null, (q) => q(`select agent_pair($1,'PC','real','1','win') r`, [code])))[0].r
}
const ask = async (u: string | null, n: string, tool = 'ping', target: string | null = '8.8.8.8') => (await as(db, u, (q) => q('select request_tool($1,$2,$3) id', [n, tool, target])))[0].id as string
const next = async (x: Id) => (await as(db, null, (q) => q('select agent_next_tool($1,$2) j', [x.agent_id, x.token])))[0].j as { id: string; tool: string; target: string | null } | null
const put = async (x: Id, id: string, r: object) => (await as(db, null, (q) => q('select agent_tool_update($1,$2,$3,$4) ok', [x.agent_id, x.token, id, r])))[0].ok as boolean
const row = async (id: string) => (await db.query('select * from tool_runs where id=$1', [id])).rows[0] as any
const clear = () => db.exec('delete from tool_runs')

beforeAll(async () => {
  db = await createDb(); alice = await user('a@example.test'); bob = await user('b@example.test')
  net = (await as(db, alice, (q) => q(`select create_network('Home') id`)))[0].id; bobNet = (await as(db, bob, (q) => q(`select create_network('Bob') id`)))[0].id
}, 60000)

describe('network tools', () => {
  it('needs an agent before one can be requested', async () => {
    await expect(ask(alice, net)).rejects.toThrow(/agent/i)
    a = await pair(alice, net); b = await pair(bob, bobNet)
  })
  it('goes from request to result, and only the agent of that network can take it', async () => {
    const id = await ask(alice, net, 'trace', ' One.One.One.One ')
    expect(await next(b)).toBeNull(); expect(await next(a)).toEqual({ id, tool: 'trace', target: 'one.one.one.one' }); expect(await next(a)).toBeNull()
    expect(await put(b, id, { status: 'done', result: {} })).toBe(false)
    expect(await put(a, id, { status: 'running', result: { hops: [1] } })).toBe(true); expect(await row(id)).toMatchObject({ status: 'running', result: { hops: [1] }, finished_at: null })
    expect(await put(a, id, { status: 'done', result: { hops: [1, 2] } })).toBe(true); expect(await row(id)).toMatchObject({ status: 'done', result: { hops: [1, 2] }, error: null })
    expect(await put(a, id, { status: 'done', result: {} })).toBe(false)
  })
  it('is visible only to the owner and cannot be written directly', async () => {
    expect(await as(db, alice, (q) => q('select 1 from tool_runs'))).toHaveLength(1); expect(await as(db, bob, (q) => q('select 1 from tool_runs'))).toHaveLength(0)
    await expect(as(db, null, (q) => q('select 1 from tool_runs'))).rejects.toThrow(/permission/)
    await expect(as(db, alice, (q) => q(`update tool_runs set target='x.test'`))).rejects.toThrow(/permission/)
    await expect(as(db, alice, (q) => q(`insert into tool_runs(network_id,tool) values($1,'public_ip')`, [net]))).rejects.toThrow(/permission/)
    await expect(ask(bob, net)).rejects.toThrow(/Not found/); await expect(ask(null, net)).rejects.toThrow(/permission/)
    await expect(next({ ...a, token: 'wrong' })).rejects.toThrow(/not authorised/); await expect(put({ ...a, token: 'wrong' }, net, { status: 'done' })).rejects.toThrow(/not authorised/)
  })
  it.each(['-f', '--help', '8.8.8.8 -t', '8.8.8.8;id', '$(id)', 'http://x.test', 'x.test/a', 'a_b.test', '.x.test', 'x..test', '-x.test', '256.1.1.1', '192.168.001.001', '1.2.3', '12345', '0.0.0.0', '127.0.0.1', '169.254.1.1', '224.0.0.1', '255.255.255.255', 'localhost', '', `${'a'.repeat(64)}.test`, '::1', 'x.test\nid'])('refuses the target %j', async (t) => {
    await clear(); await expect(ask(alice, net, 'ping', t)).rejects.toThrow(/address/i)
  })
  it.each(['8.8.8.8', '192.168.88.1', 'google.com', 'my-site.co.uk', 'xn--bcher-kva.example', 'nvr.home.arpa'])('accepts the target %s', async (t) => { await clear(); expect((await row(await ask(alice, net, 'ping', t))).target).toBe(t) })
  it('keeps bad targets out of the table itself', async () => {
    for (const t of ['-f', '127.0.0.1', 'Google.com']) await expect(db.query(`insert into tool_runs(network_id,tool,target,status) values($1,'ping',$2,'done')`, [net, t])).rejects.toThrow(/check constraint/)
  })
  it('knows which tools exist, and ignores a target for the public address', async () => {
    await clear(); await expect(ask(alice, net, 'nmap')).rejects.toThrow(/tool/i); await expect(ask(alice, net, 'ping', null)).rejects.toThrow(/address/i)
    expect(await row(await ask(alice, net, 'public_ip', '8.8.8.8'))).toMatchObject({ tool: 'public_ip', target: null })
  })
  it('returns the same open request, and refuses a different one until it ends', async () => {
    await clear(); const id = await ask(alice, net); expect(await ask(alice, net)).toBe(id)
    await expect(ask(alice, net, 'ping', '1.1.1.1')).rejects.toThrow(/still running/)
  })
  it('gives up on requests nobody took or finished', async () => {
    await clear(); const id = await ask(alice, net); await db.query(`update tool_runs set requested_at = now() - interval '2 minutes'`)
    expect(await next(a)).toBeNull(); expect(await row(id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/did not start/) })
    const two = await ask(alice, net); await next(a); await db.query(`update tool_runs set started_at = now() - interval '3 minutes' where id=$1`, [two])
    expect(await ask(alice, net)).not.toBe(two); expect((await row(two)).status).toBe('failed')
  })
  it('limits how often it can run and keeps results for 7 days', async () => {
    await clear(); await db.query(`insert into tool_runs(network_id,tool,status,requested_at) select $1,'public_ip','done',now() - interval '5 minutes' from generate_series(1,60)`, [net])
    await expect(ask(alice, net)).rejects.toThrow(/an hour/)
    await db.query(`update tool_runs set requested_at = now() - interval '8 days'`); await ask(alice, net); expect((await db.query('select 1 from tool_runs')).rows).toHaveLength(1)
  })
  it('refuses results that are not an object, are too large or have an unknown status', async () => {
    await clear(); const id = await ask(alice, net); await next(a)
    for (const r of [{ status: 'done', result: [1] }, { status: 'done', result: 'x' }, { status: 'done', result: { x: 'y'.repeat(20000) } }, { status: 'queued' }]) await expect(put(a, id, r)).rejects.toThrow()
    expect(await put(a, id, { status: 'failed', error: 'e'.repeat(900) })).toBe(true); expect((await row(id)).error).toHaveLength(300)
  })
})
