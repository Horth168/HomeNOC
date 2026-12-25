// Sends waiting notifications. The database calls this with its own token; nobody else can make it do anything.
import { newKeys, plan, send, type Keys, type Message, type Sub } from './push.ts'

declare const Deno: { env: { get(k: string): string | undefined }; serve(f: (r: Request) => Promise<Response>): void }
interface Claim { public_key: string | null; private_jwk: JsonWebKey | null; app_url: string | null; messages: Message[]; subscriptions: Sub[] }

const base = Deno.env.get('SUPABASE_URL')!, key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
async function rpc<T>(name: string, body: object): Promise<T | null> {
  const r = await fetch(`${base}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw Object.assign(new Error(`${name}: ${r.status}`), { status: r.status })
  const t = await r.text(); return t ? JSON.parse(t) as T : null
}

Deno.serve(async (req) => {
  const p_token = req.headers.get('x-push-token') ?? ''
  if (req.method !== 'POST' || !/^[0-9a-f]{64}$/.test(p_token)) return new Response(null, { status: 404 })
  try {
    let c = (await rpc<Claim>('push_claim', { p_token }))!
    if (!c.public_key) { const k = await newKeys(); c = { ...c, ...(await rpc<Claim>('push_init', { p_token, p_public: k.publicKey, p_private: k.privateJwk }))! } }
    if (!c.messages.length) return Response.json({ sent: 0 })
    const keys: Keys = { publicKey: c.public_key!, privateJwk: c.private_jwk! }, jobs = plan(c.messages, c.subscriptions)
    const r = await send(jobs, keys, c.app_url!), planned = new Set(jobs.flatMap((j) => j.ids))
    // A message nobody asked for is finished too.
    await rpc('push_done', { p_token, p_ids: [...r.done, ...c.messages.map((m) => m.id).filter((i) => !planned.has(i))], p_sent: r.sent, p_dead: r.dead })
    return Response.json({ sent: r.sent.length })
  } catch (e) {
    const s = (e as { status?: number }).status
    if (s === 401 || s === 403) return new Response(null, { status: 404 })
    console.error(e instanceof Error ? e.message : 'failed'); return new Response(null, { status: 500 })
  }
})
