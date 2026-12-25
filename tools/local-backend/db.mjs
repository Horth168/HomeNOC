// In-process Postgres (PGlite) running the real migrations, plus the few Supabase pieces they rely on.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
const root = join(import.meta.dirname, '..', '..')
export async function openDb(dataDir) {
  const db = new PGlite(dataDir)
  const { rows } = await db.query(`select 1 from pg_namespace where nspname='auth'`)
  if (!rows.length) {
    const prelude = /PRELUDE = `([\s\S]*?)`/.exec(readFileSync(join(root, 'supabase/tests/db.ts'), 'utf8'))[1]
    await db.exec(prelude)
    const dir = join(root, 'supabase/migrations')
    for (const f of readdirSync(dir).sort()) await db.exec(readFileSync(join(dir, f), 'utf8'))
  }
  return db
}
