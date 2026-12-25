import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, createDb } from './db'

let db: PGlite, me: string, other: string, net: string, token: string
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as any
const P = 'B'.repeat(87), A = 'a'.repeat(22), apple = (x: string) => `https://web.push.apple.com/${x}`
const save = (uid: string | null, endpoint: string, p = P, a = A) => as(db, uid, (q) => q(`select save_push($1,$2,$3,'iPhone') id`, [endpoint, p, a]))
const claim = async () => (await one('select push_claim($1) r', [token])).r
const raise = (type: string, severity: string, at = 'now()', n = net) => db.query(`insert into alerts(network_id,type,subject,severity,title,explanation,started_at,last_triggered_at) values($1,$2,gen_random_uuid()::text,$3,'T '||$2,'why',${at},${at})`, [n, type, severity])
const clear = () => db.exec('delete from private.push_queue; delete from public.alerts')

beforeAll(async () => {
  db = await createDb()
  const user = async (e: string) => (await one(`insert into auth.users(email) values($1) returning id`, [e])).id
  me = await user('a@example.test'); other = await user('b@example.test')
  net = (await as(db, me, (q) => q(`select create_network('Home','192.168.88.0/24',false) id`)))[0].id
  token = (await one('select token from private.push_config')).token
}, 60000)

describe('phones to notify', () => {
  it('accepts only real push services', async () => {
    for (const bad of ['http://web.push.apple.com/x', 'https://evil.test/x', 'https://web.push.apple.com.evil.test/x', 'https://127.0.0.1/x', 'https://a@evil.test/web.push.apple.com/', 'https://web.push.apple.com:8443/x']) await expect(save(me, bad), bad).rejects.toThrow()
    await expect(save(me, apple('x'), 'short')).rejects.toThrow(); await expect(save(null, apple('x'))).rejects.toThrow()
    await save(me, apple('one')); await save(me, apple('one')); await save(other, 'https://fcm.googleapis.com/fcm/send/two')
    expect((await one('select count(*)::int n from push_subscriptions')).n).toBe(2)
  })
  it('shows each person only their own, and never the keys', async () => {
    const rows = await as(db, me, (q) => q('select id, endpoint, level from push_subscriptions')); expect(rows).toHaveLength(1); expect(rows[0].endpoint).toBe(apple('one'))
    await expect(as(db, me, (q) => q('select auth from push_subscriptions'))).rejects.toThrow(/permission/)
    await as(db, me, (q) => q(`delete from push_subscriptions where endpoint like '%two'`)); expect((await one('select count(*)::int n from push_subscriptions')).n).toBe(2)
  })
  it('keeps at most 10 phones per person', async () => { for (let i = 0; i < 9; i++) await save(me, apple(`n${i}`)); await expect(save(me, apple('n10'))).rejects.toThrow(/10/); await db.exec(`delete from push_subscriptions where endpoint ~ '/n[0-9]$'`) })
  it('moves a phone to the account that signed in last', async () => { await save(other, apple('shared')); await save(me, apple('shared')); expect((await one(`select user_id from push_subscriptions where endpoint=$1`, [apple('shared')])).user_id).toBe(me); await db.query('delete from push_subscriptions where endpoint=$1', [apple('shared')]) })
})

describe('what is sent', () => {
  it('sends serious alerts to the owner only, once', async () => {
    await clear(); await raise('internet_down', 'critical'); await raise('device_offline', 'warning'); await raise('recording_stopped', 'warning')
    const r = await claim(); expect(r.messages.map((m: any) => m.title).sort()).toEqual(['T device_offline', 'T internet_down', 'T recording_stopped'])
    expect(r.messages.every((m: any) => m.user_id === me && m.serious)).toBe(true); expect(r.subscriptions.map((s: any) => s.user_id)).toEqual([me]); expect(r.subscriptions[0].p256dh).toBe(P)
    expect((await claim()).messages).toHaveLength(0)
  })
  it('marks ordinary warnings, and never sends information or old news', async () => {
    await clear(); await raise('cpu_high', 'warning'); await raise('new_device', 'info'); await raise('internet_down', 'critical', `now()-interval '2 hours'`)
    const m = (await claim()).messages; expect(m).toHaveLength(1); expect(m[0]).toMatchObject({ title: 'T cpu_high', serious: false })
  })
  it('sends once for a problem that lasts or keeps coming and going', async () => {
    await clear(); await raise('internet_down', 'critical'); expect((await claim()).messages).toHaveLength(1); await db.exec('delete from private.push_queue')
    await db.exec(`update alerts set occurrences=2, last_triggered_at=now(); update alerts set status='resolved', resolved_at=now(); update alerts set status='open', resolved_at=null, last_triggered_at=now()`)
    expect((await claim()).messages).toHaveLength(0)
  })
  it('sends a problem first uploaded late, once it is confirmed to still be there', async () => {
    await clear(); await raise('internet_down', 'critical', `now()-interval '2 hours'`); expect((await claim()).messages).toHaveLength(0)
    await db.exec(`update alerts set last_triggered_at=now()`); expect((await claim()).messages).toHaveLength(1)
    await db.exec(`update alerts set last_triggered_at=now()+interval '1 minute'`); expect((await claim()).messages).toHaveLength(0)
  })
  it('never loses monitoring data because a message cannot be queued', async () => {
    await clear(); await db.exec('alter table private.push_queue add constraint broken check (false) not valid')
    await raise('internet_down', 'critical'); expect((await one('select count(*)::int n from alerts')).n).toBe(1); await db.exec('alter table private.push_queue drop constraint broken')
  })
  it('queues at most 50 messages for one person', async () => { await clear(); for (let i = 0; i < 55; i++) await raise('internet_down', 'critical'); expect((await one('select count(*)::int n from private.push_queue')).n).toBe(50); await clear() })
  it('stays quiet for demo networks and people without a phone', async () => {
    await clear(); const demo = (await as(db, me, (q) => q(`select create_network('D',null,false,true) id`)))[0].id
    await raise('internet_down', 'critical', 'now()', demo); expect((await claim()).messages).toHaveLength(0)
  })
  it('retries a failed send three times at most, and forgets what was sent or dead', async () => {
    await clear(); await raise('internet_down', 'critical')
    for (let i = 0; i < 3; i++) { expect((await claim()).messages, `try ${i}`).toHaveLength(1); await db.exec(`update private.push_queue set claimed_at=now()-interval '5 minutes'`) }
    expect((await claim()).messages).toHaveLength(0)
    await raise('ip_conflict', 'critical'); const r = await claim(), dead = (await one('select id from push_subscriptions where user_id=$1', [other])).id
    await db.query('select push_done($1,$2,$3,$4)', [token, r.messages.map((m: any) => m.id), [r.subscriptions[0].id], [dead]])
    expect((await one('select count(*)::int n from push_subscriptions')).n).toBe(1); expect((await one('select last_sent_at from push_subscriptions')).last_sent_at).toBeTruthy()
  })
  it('keeps the sender functions away from everyone else', async () => {
    for (const sql of [`select push_claim('x')`, `select push_done('x','{}','{}','{}')`, `select push_init('x','a','{}')`, 'select * from private.push_config']) for (const u of [me, null]) await expect(as(db, u, (q) => q(sql)), sql).rejects.toThrow(/permission/)
    await expect(db.query(`select push_claim('wrong')`)).rejects.toThrow()
  })
  it('keeps the first keys', async () => {
    const init = async (k: string) => (await one('select push_init($1,$2,$3) r', [token, k, { d: k }])).r
    expect((await init('k1')).public_key).toBe('k1'); expect((await init('k2')).public_key).toBe('k1'); expect((await as(db, me, (q) => q('select push_key() k')))[0].k).toBe('k1')
  })
  it('sends a test on request, but not over and over', async () => {
    await clear(); await db.exec('update push_subscriptions set last_sent_at=null'); await as(db, me, (q) => q('select send_test_push()')); await expect(as(db, me, (q) => q('select send_test_push()'))).rejects.toThrow(/moment/)
    expect((await claim()).messages[0].title).toMatch(/work/i); await expect(as(db, other, (q) => q('select send_test_push()'))).rejects.toThrow()
  })
})

describe('Wi-Fi passwords', () => {
  const put = (uid: string, id: string | null, name: string, pw: string | null, sec = 'wpa2') => as(db, uid, (q) => q('select save_wifi($1,$2,$3,$4,$5,$6) id', [net, id, name, sec, 'note', pw]))
  let id: string
  it('stores the password in the vault, and gives it to the owner only', async () => {
    id = (await put(me, null, 'Home', 'correct horse'))[0].id
    const row = (await as(db, me, (q) => q('select id,name,security,note,has_password from wifi_networks')))[0]; expect(row).toMatchObject({ id, name: 'Home', has_password: true })
    expect(JSON.stringify(await one('select * from wifi_networks'))).not.toContain('correct horse')
    expect((await as(db, me, (q) => q('select wifi_password($1) p', [id])))[0].p).toBe('correct horse')
    await expect(as(db, other, (q) => q('select wifi_password($1)', [id]))).rejects.toThrow(); await expect(as(db, null, (q) => q('select wifi_password($1)', [id]))).rejects.toThrow()
    expect(await as(db, other, (q) => q('select id from wifi_networks'))).toHaveLength(0); await expect(put(other, id, 'X', null)).rejects.toThrow()
    await expect(as(db, me, (q) => q('select * from vault.decrypted_secrets'))).rejects.toThrow(/permission/)
  })
  it('keeps the password when only the name changes, replaces it, and removes it', async () => {
    const pw = async () => (await as(db, me, (q) => q('select wifi_password($1) p', [id])))[0].p
    await put(me, id, 'Home 5G', null); expect(await pw()).toBe('correct horse'); await put(me, id, 'Home 5G', 'new password'); expect(await pw()).toBe('new password')
    await put(me, id, 'Home 5G', null, 'open'); expect(await pw()).toBeNull(); expect((await one('select count(*)::int n from vault.secrets')).n).toBe(0)
  })
  it('refuses impossible values without repeating the password', async () => {
    for (const [n, p] of [['', 'long enough'], ['x'.repeat(33), 'long enough'], ['ok', 'short'], ['ok', 'y'.repeat(64)]] as const) { const e = await put(me, null, n, p).then(() => null, (x) => String(x)); expect(e, n + p).toBeTruthy(); expect(e).not.toContain(p) }
  })
  it('deletes the password with the network', async () => { await put(me, id, 'Home', 'another one'); await as(db, me, (q) => q('delete from wifi_networks where id=$1', [id])); expect((await one('select count(*)::int n from vault.secrets')).n).toBe(0) })
})
