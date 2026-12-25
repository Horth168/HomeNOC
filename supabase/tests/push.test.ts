import { describe, expect, it } from 'vitest'
import { createDecipheriv, createHmac, createPublicKey, ECDH, createECDH, randomBytes, verify } from 'node:crypto'
import { encrypt, newKeys, plan, send, vapid, type Message, type Sub } from '../functions/notify/push'

const b = (s: string) => Buffer.from(s, 'base64url'), hk = (salt: Buffer, ikm: Buffer, info: Buffer, n: number) => createHmac('sha256', createHmac('sha256', salt).update(ikm).digest()).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, n)
/** A phone's side of RFC 8291, written separately from the sender. */
function open(body: Uint8Array, ua: ECDH, auth: Buffer) {
  const x = Buffer.from(body), salt = x.subarray(0, 16), len = x[20]!, as = x.subarray(21, 21 + len), data = x.subarray(21 + len)
  const ikm = hk(auth, ua.computeSecret(as), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), as]), 32)
  const d = createDecipheriv('aes-128-gcm', hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12))
  d.setAuthTag(data.subarray(-16)); const t = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]); expect(t.at(-1)).toBe(2); return t.subarray(0, -1).toString()
}
const phone = () => { const e = createECDH('prime256v1'); e.generateKeys(); const auth = randomBytes(16); return { e, auth, p256dh: e.getPublicKey('base64url'), a: auth.toString('base64url') } }
const sub = (id: string, o: Partial<Sub> = {}): Sub => { const p = phone(); return { id, user_id: 'u', endpoint: `https://web.push.apple.com/${id}`, p256dh: p.p256dh, auth: p.a, level: 'serious', ...o } }
const msg = (id: number, o: Partial<Message> = {}): Message => ({ id, user_id: 'u', title: `t${id}`, body: 'b', url: '/alerts', tag: `a${id}`, serious: true, ...o })

describe('push messages', () => {
  it('can be read by the phone and by nobody without its keys', async () => {
    const p = phone(), body = await encrypt('hello ខ្មែរ', p.p256dh, p.a); expect(open(body, p.e, p.auth)).toBe('hello ខ្មែរ')
    expect(() => open(body, phone().e, p.auth)).toThrow()
  })
  it('matches the published example (RFC 8291, appendix A)', async () => {
    const key = { kty: 'EC', crv: 'P-256', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', x: '', y: '' }
    const as = b('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'); key.x = as.subarray(1, 33).toString('base64url'); key.y = as.subarray(33).toString('base64url')
    const out = await encrypt('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', { key, salt: b('DGv6ra1nlYgDCS1FRnbzlw') })
    expect(Buffer.from(out).toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
  })
  it('signs who is sending, for one push service and a short time', async () => {
    const k = await newKeys(), h = await vapid('https://web.push.apple.com/abc', k, 'https://homenoc.vercel.app', 1_800_000_000_000), [, t, pub] = /^vapid t=([^,]+), k=(.+)$/.exec(h)!
    const [a, c, s] = t!.split('.') as [string, string, string], claims = JSON.parse(b(c).toString()); expect(pub).toBe(k.publicKey); expect(claims.aud).toBe('https://web.push.apple.com'); expect(claims.exp - 1_800_000_000).toBeLessThanOrEqual(86400)
    const { x, y } = k.privateJwk; expect(verify('sha256', Buffer.from(`${a}.${c}`), { key: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y } as never, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, b(s))).toBe(true)
  })
  it('sends ordinary warnings only to phones that want everything', () => {
    const p = plan([msg(1), msg(2, { serious: false })], [sub('s'), sub('all', { level: 'all' }), sub('x', { user_id: 'v' })])
    expect(p.map((x) => [x.sub.id, x.note.title])).toEqual([['s', 't1'], ['all', 't1'], ['all', 't2']])
  })
  it('turns a burst into one message', () => { const p = plan([1, 2, 3, 4, 5].map((i) => msg(i)), [sub('s')]); expect(p).toHaveLength(1); expect(p[0]!.note.title).toMatch(/5/); expect(p[0]!.ids).toEqual([1, 2, 3, 4, 5]) })
  it('tells sent, dead and "try again" apart, and one bad phone never stops the rest', async () => {
    const k = await newKeys(), subs = ['ok', 'gone', 'busy', 'boom'].map((x) => sub(x)), seen: RequestInit[] = []
    const f = (async (u: string, i: RequestInit) => { seen.push(i); if (u.endsWith('boom')) throw new Error('network'); return new Response(null, { status: u.endsWith('ok') ? 201 : u.endsWith('gone') ? 410 : 503 }) }) as typeof fetch
    const r = await send(plan([msg(7)], subs), k, 'https://homenoc.vercel.app', f)
    expect(r).toEqual({ done: [7], sent: ['ok'], dead: ['gone'] }); expect((await send(plan([msg(7)], subs.slice(2)), k, 'https://x.test', f)).done).toEqual([])
    expect((await send(plan([msg(7)], [sub('ok', { p256dh: 'B'.repeat(87) })]), k, 'https://x.test', f)).dead).toEqual(['ok']); expect((await send(plan([msg(7)], subs.slice(0, 2)), k, 'https://x.test', f)).done).toEqual([7])
    expect(seen[0]!.redirect).toBe('manual'); expect(seen[0]!.headers).toMatchObject({ 'content-encoding': 'aes128gcm', urgency: 'high' }); expect((seen[0]!.headers as any).ttl).toBeTruthy()
  })
  it('writes a message iPhones can show even if the app does not wake', () => {
    const n = plan([msg(1)], [sub('s')])[0]!.note; expect(n.title && n.body && n.url).toBeTruthy()
  })
})
