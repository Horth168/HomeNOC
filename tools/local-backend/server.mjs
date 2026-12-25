// LOCAL DEVELOPMENT ONLY. Emulates the parts of Supabase Auth and PostgREST that HomeNOC uses,
// on top of a real Postgres engine, so migrations and RLS run for real without a cloud project.
import http from 'node:http'
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { openDb } from './db.mjs'

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw err(400, `Bad identifier ${s}`); return `"${s}"` }
const err = (status, message, code = '') => Object.assign(new Error(message), { status, code })

export async function startBackend({ port = 54321, dataDir, quiet = false } = {}) {
  const db = await openDb(dataDir), secret = randomBytes(32), refresh = new Map(), recovery = new Map()
  const sign = (p) => { const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(p)}`; return `${h}.${createHmac('sha256', secret).update(h).digest('base64url')}` }
  const verify = (t) => {
    const [h, p, s] = (t ?? '').split('.'); if (!s) return null
    const x = createHmac('sha256', secret).update(`${h}.${p}`).digest(), y = Buffer.from(s, 'base64url')
    if (x.length !== y.length || !timingSafeEqual(x, y)) return null
    const c = JSON.parse(Buffer.from(p, 'base64url')); return c.exp > Date.now() / 1000 ? c : null
  }
  const hash = (pw, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`
  const okPw = (pw, h) => hash(pw, h.split(':')[0]) === h
  const userJson = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: u.created_at, created_at: u.created_at, app_metadata: { provider: 'email' }, user_metadata: u.raw_user_meta_data ?? {}, identities: [{ id: u.id, provider: 'email' }] })
  const session = (u) => { const r = randomUUID(); refresh.set(r, u.id); const exp = Math.floor(Date.now() / 1000) + 3600; return { access_token: sign({ sub: u.id, role: 'authenticated', email: u.email, exp, session_id: randomUUID() }), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: r, user: userJson(u) } }
  const byId = async (id) => (await db.query('select * from auth.users where id=$1', [id])).rows[0]

  async function auth(path, method, url, body, claims) {
    if (path === '/signup') {
      if ((body.password ?? '').length < 6) throw err(422, 'Password should be at least 6 characters', 'weak_password')
      const r = await db.query('insert into auth.users(email,password_hash,raw_user_meta_data) values(lower($1),$2,$3) on conflict do nothing returning *', [body.email, hash(body.password), body.data ?? {}])
      if (!r.rows[0]) throw err(422, 'User already registered', 'user_already_exists')
      return session(r.rows[0])
    }
    if (path === '/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') { const id = refresh.get(body.refresh_token); if (!id) throw err(400, 'Invalid Refresh Token', 'refresh_token_not_found'); refresh.delete(body.refresh_token); return session(await byId(id)) }
      const u = (await db.query('select * from auth.users where email=lower($1)', [body.email])).rows[0]
      if (!u || !okPw(body.password, u.password_hash)) throw err(400, 'Invalid login credentials', 'invalid_credentials')
      return session(u)
    }
    if (path === '/recover') {
      const u = (await db.query('select * from auth.users where email=lower($1)', [body.email])).rows[0]
      if (u) { const s = session(u), to = url.searchParams.get('redirect_to') ?? 'http://localhost:5173/reset-password'; const link = `${to}#access_token=${s.access_token}&expires_in=3600&expires_at=${s.expires_at}&refresh_token=${s.refresh_token}&token_type=bearer&type=recovery`; recovery.set(u.email, link); if (!quiet) console.log(`Password reset link for ${u.email}:\n${link}`) }
      return {}
    }
    if (path === '/logout') return null
    if (path === '/settings') return { disable_signup: false }
    if (path === '/user') {
      if (!claims) throw err(401, 'Not signed in')
      if (method === 'PUT' && body.password) await db.query('update auth.users set password_hash=$2 where id=$1', [claims.sub, hash(body.password)])
      return userJson(await byId(claims.sub))
    }
    throw err(404, 'Not found')
  }

  const run = (claims, sql, params) => db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub',$1,true)`, [claims?.sub ?? ''])
    await tx.exec(`set local role ${claims ? 'authenticated' : 'anon'}`)
    return (await tx.query(sql, params)).rows[0]
  })
  const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }
  function where(url, params) {
    const w = []
    for (const [k, v] of url.searchParams) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
      const neg = v.startsWith('not.'), [, op, val] = /^(\w+)\.([\s\S]*)$/.exec(neg ? v.slice(4) : v) ?? []
      let c
      if (op === 'is') c = `${ident(k)} is ${{ null: 'null', true: 'true', false: 'false' }[val]}`
      else if (op === 'in') { params.push(val.slice(1, -1).split(',').map((s) => s.replace(/^"|"$/g, ''))); c = `${ident(k)}::text = any($${params.length}::text[])` }
      else if (OPS[op]) { params.push(val); c = `${ident(k)} ${OPS[op]} $${params.length}` }
      else throw err(400, `Unsupported filter ${k}=${v}`)
      w.push(neg ? `not (${c})` : c)
    }
    return w.length ? ` where ${w.join(' and ')}` : ''
  }
  const cols = (url) => { const s = url.searchParams.get('select'); return !s || s === '*' ? '*' : s.split(',').map(ident).join(',') }
  async function rest(path, method, url, body, claims, headers) {
    if (path.startsWith('/rpc/')) {
      const fn = path.slice(5); ident(fn)
      const meta = (await db.query(`select p.proretset s, t.typname ret, p.proargnames n, (select array_agg(format_type(x,null) order by o) from unnest(p.proargtypes) with ordinality a(x,o)) t from pg_proc p join pg_type t on t.oid=p.prorettype where p.pronamespace='public'::regnamespace and p.proname=$1`, [fn])).rows[0]
      if (!meta) throw err(404, `Function ${fn} not found`, 'PGRST202')
      const params = [], a = Object.entries(body ?? {}).map(([k, v]) => { const i = meta.n.indexOf(k); if (i < 0 || i >= meta.t.length) throw err(404, `Unknown argument ${k}`, 'PGRST202'); params.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v === null ? null : String(v)); return `${ident(k)} := $${params.length}::text::${meta.t[i]}` })
      const call = `public.${ident(fn)}(${a.join(',')})`
      if (meta.s) return (await run(claims, `select coalesce(json_agg(r),'[]') j from ${call} r`, params)).j
      if (meta.ret === 'void') { await run(claims, `select ${call}`, params); return null }
      return (await run(claims, `select to_json(${call}) j`, params)).j
    }
    const table = `public.${ident(path.slice(1))}`, params = [], prefer = headers.prefer ?? ''
    if (method === 'GET') {
      const o = url.searchParams.get('order'), lim = url.searchParams.get('limit'), off = url.searchParams.get('offset')
      let sql = `select ${cols(url)} from ${table}${where(url, params)}`
      if (o) sql += ' order by ' + o.split(',').map((x) => { const [c, ...m] = x.split('.'); return ident(c) + (m.includes('desc') ? ' desc' : '') + (m.includes('nullslast') ? ' nulls last' : m.includes('nullsfirst') ? ' nulls first' : '') }).join(',')
      sql += ` limit ${Math.min(Number(lim ?? 1000), 1000)}`; if (off) sql += ` offset ${Number(off)}`
      return (await run(claims, `select coalesce(json_agg(r),'[]') j from (${sql}) r`, params)).j
    }
    let dml
    const list = Array.isArray(body) ? body : [body ?? {}]
    if (method === 'POST') {
      const keys = [...new Set(list.flatMap(Object.keys))].map(ident)
      params.push(JSON.stringify(list))
      dml = `insert into ${table}(${keys}) select ${keys} from jsonb_populate_recordset(null::${table},$1::text::jsonb)`
      if (prefer.includes('merge-duplicates')) { const c = (url.searchParams.get('on_conflict') ?? '').split(',').filter(Boolean).map(ident); const pk = c.length ? c : (await db.query(`select a.attname n from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=$1::regclass and i.indisprimary`, [table])).rows.map((r) => ident(r.n)); dml += ` on conflict (${pk}) do update set ${keys.map((k) => `${k}=excluded.${k}`)}` }
    } else if (method === 'PATCH') {
      const keys = Object.keys(body); params.push(JSON.stringify(body))
      dml = `update ${table} set ${keys.map((k) => `${ident(k)}=(select ${ident(k)} from jsonb_populate_record(null::${table},$1::text::jsonb))`)}${where(url, params)}`
    } else if (method === 'DELETE') { dml = `delete from ${table}${where(url, params)}`; if (!params.length) throw err(400, 'DELETE needs a filter') } else throw err(405, 'Method not allowed')
    if (!prefer.includes('return=representation')) { await run(claims, dml, params); return null }
    return (await run(claims, `with r as (${dml} returning ${cols(url)}) select coalesce(json_agg(r),'[]') j from r`, params)).j
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin ?? ''
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'origin') }
    res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] ?? '*'); res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
    if (req.method === 'OPTIONS') return res.writeHead(204).end()
    const url = new URL(req.url, 'http://x'), chunks = []
    const send = (s, j) => { res.writeHead(j === null ? 204 : s, { 'content-type': 'application/json' }); res.end(j === null ? undefined : JSON.stringify(j)) }
    try {
      for await (const c of req) chunks.push(c)
      const text = Buffer.concat(chunks).toString(), body = text ? JSON.parse(text) : undefined
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1], claims = verify(bearer)
      if (bearer?.split('.').length === 3 && !claims && !url.pathname.startsWith('/auth/v1/token')) throw err(401, 'JWT expired', 'PGRST301')
      if (url.pathname.startsWith('/auth/v1')) return send(200, await auth(url.pathname.slice(8), req.method, url, body, claims))
      if (url.pathname.startsWith('/rest/v1')) {
        let j = await rest(url.pathname.slice(8), req.method, url, body, claims, req.headers)
        if (req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(j)) { if (j.length !== 1) throw err(406, 'JSON object requested, multiple (or no) rows returned', 'PGRST116'); j = j[0] }
        return send(200, j)
      }
      throw err(404, 'Not found')
    } catch (e) {
      const st = e.status ?? (e.code === '42501' ? (req.headers.authorization ? 403 : 401) : e.code === '28000' ? 403 : e.code ? 400 : 500)
      send(st, { code: e.code ?? '', error_code: e.code, message: e.message, msg: e.message, details: e.detail ?? null, hint: null })
    }
  })
  await new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', ok))
  // Stands in for the pg_cron job.
  let tick = 0
  const cron = setInterval(() => db.query(tick++ % 60 ? 'select private.check_agents()' : 'select private.check_agents(), private.maintain()').catch((e) => console.error(e.message)), 60000)
  return { url: `http://127.0.0.1:${server.address().port}`, key: 'local-development-key', db, recovery, close: async () => { clearInterval(cron); server.closeAllConnections(); await new Promise((r) => server.close(r)); await db.close() } }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const b = await startBackend({ port: Number(process.env.PORT) || 54321, dataDir: process.env.HOMENOC_LOCAL_DB })
  console.log(`HomeNOC local backend (development only) on ${b.url}\nVITE_SUPABASE_URL=${b.url}\nVITE_SUPABASE_PUBLISHABLE_KEY=${b.key}`)
}
