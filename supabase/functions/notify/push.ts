// Web Push with nothing but Web Crypto: RFC 8291 (encryption), RFC 8188 (aes128gcm) and RFC 8292 (VAPID).
export interface Sub { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; level: string }
export interface Message { id: number; user_id: string; title: string; body: string; url: string; tag: string; serious: boolean }
export interface Keys { publicKey: string; privateJwk: JsonWebKey }
export interface Note { title: string; body: string; url: string; tag: string }
export interface Job { sub: Sub; note: Note; ids: number[] }

const te = new TextEncoder(), EC = { name: 'ECDH', namedCurve: 'P-256' } as const
type Bytes = Uint8Array<ArrayBuffer>
export const toB64 = (u: Uint8Array) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
const fromB64 = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const join = (...p: Uint8Array[]): Bytes => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length } return o }
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8))
}

/** `fixed` exists only so the published example can be checked; real messages always use fresh random values. */
export async function encrypt(text: string, p256dh: string, auth: string, fixed?: { key: JsonWebKey; salt: Uint8Array }): Promise<Bytes> {
  const phone = fromB64(p256dh)
  const own = fixed ? await crypto.subtle.importKey('jwk', fixed.key, EC, true, ['deriveBits']) : undefined
  const pair = own ? undefined : await crypto.subtle.generateKey(EC, true, ['deriveBits'])
  const priv = own ?? pair!.privateKey
  const mine = fixed ? join(Uint8Array.of(4), fromB64(fixed.key.x!), fromB64(fixed.key.y!)) : new Uint8Array(await crypto.subtle.exportKey('raw', pair!.publicKey))
  const salt: Bytes = fixed ? join(fixed.salt) : crypto.getRandomValues(new Uint8Array(16))
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', phone, EC, false, []) }, priv, 256))
  const ikm = await hkdf(fromB64(auth), secret, join(te.encode('WebPush: info\0'), phone, mine), 32)
  const cek = await hkdf(salt, ikm, join(te.encode('Content-Encoding: aes128gcm\0')), 16), nonce = await hkdf(salt, ikm, join(te.encode('Content-Encoding: nonce\0')), 12)
  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, k, join(te.encode(text), Uint8Array.of(2))))
  return join(salt, Uint8Array.of(0, 0, 16, 0, mine.length), mine, data)
}

export async function newKeys(): Promise<Keys> {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  return { publicKey: toB64(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))), privateJwk: await crypto.subtle.exportKey('jwk', k.privateKey) }
}
export async function vapid(endpoint: string, keys: Keys, contact: string, now = Date.now()): Promise<string> {
  const { kty, crv, x, y, d } = keys.privateJwk, k = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const part = (o: object) => toB64(te.encode(JSON.stringify(o))), head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`
  return `vapid t=${head}.${toB64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode(head))))}, k=${keys.publicKey}`
}

/** Who gets what. More than three at once usually has one cause, such as a power cut, so they become one message. */
export function plan(messages: Message[], subs: Sub[]): Job[] {
  return subs.flatMap((sub) => {
    const mine = messages.filter((m) => m.user_id === sub.user_id && (m.serious || sub.level === 'all'))
    if (mine.length <= 3) return mine.map((m) => ({ sub, ids: [m.id], note: { title: m.title, body: m.body, url: m.url, tag: m.tag } }))
    const names = mine.slice(0, 3).map((m) => m.title).join('. ')
    return [{ sub, ids: mine.map((m) => m.id), note: { title: `${mine.length} new alerts`, body: `${names}, and ${mine.length - 3} more.`, url: '/alerts', tag: 'many' } }]
  })
}
/** Declarative Web Push: recent iPhones show this even if the app's own code does not run. Other browsers hand it to the service worker. */
const payload = (n: Note, app: string) => JSON.stringify({ web_push: 8030, notification: { title: n.title, body: n.body, tag: n.tag, navigate: new URL(n.url, app).href } })

export async function send(jobs: Job[], keys: Keys, app: string, post: typeof fetch = fetch): Promise<{ done: number[]; sent: string[]; dead: string[] }> {
  const sent = new Set<string>(), dead = new Set<string>(), retry = new Set<number>(), reached = new Set<number>()
  await Promise.all(jobs.map(async (j) => {
    let body: Bytes
    // Keys that cannot be used will never work.
    try { body = await encrypt(payload(j.note, app), j.sub.p256dh, j.sub.auth) } catch { dead.add(j.sub.id); return }
    try {
      const r = await post(j.sub.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), body,
        headers: { authorization: await vapid(j.sub.endpoint, keys, app), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '3600', urgency: 'high' } })
      if (r.ok) { sent.add(j.sub.id); j.ids.forEach((i) => reached.add(i)) }
      else if (r.status === 404 || r.status === 410) dead.add(j.sub.id)
      else { console.error(`push service answered ${r.status}: ${(await r.text()).slice(0, 200)}`); j.ids.forEach((i) => retry.add(i)) }
    } catch (e) { console.error(`push failed: ${e instanceof Error ? e.name : 'error'}`); j.ids.forEach((i) => retry.add(i)) }
  }))
  // Once one device has it, trying again would only repeat it there.
  return { done: [...new Set(jobs.flatMap((j) => j.ids))].filter((i) => reached.has(i) || !retry.has(i)), sent: [...sent], dead: [...dead] }
}
