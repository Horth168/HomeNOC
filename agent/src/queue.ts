import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Batch } from './types.js'
import { CloudError } from './cloud.js'
import { errText, log } from './log.js'

/** Disk-backed FIFO. A batch is deleted only after the server acknowledges it; its id makes a resend harmless. */
export class Queue {
  private dir: string; private bad: string; private seq = 0; private busy = false
  constructor(dataDir: string, private max = 10080) {
    this.dir = join(dataDir, 'queue'); this.bad = join(dataDir, 'rejected')
    mkdirSync(this.dir, { recursive: true }); mkdirSync(this.bad, { recursive: true })
  }
  files() { return readdirSync(this.dir).filter((f) => f.endsWith('.json')).sort() }
  get depth() { return this.files().length }
  push(b: Batch) {
    const name = `${String(Date.now()).padStart(15, '0')}-${String(this.seq++ % 1e6).padStart(6, '0')}.json`
    writeFileSync(join(this.dir, name + '.tmp'), JSON.stringify(b))
    renameSync(join(this.dir, name + '.tmp'), join(this.dir, name))
    const f = this.files()
    if (f.length > this.max) {
      log.warn(`Offline queue is full; dropping ${f.length - this.max} oldest batch(es)`)
      for (const x of f.slice(0, f.length - this.max)) rmSync(join(this.dir, x), { force: true })
    }
  }
  /** Sends in order; stops at the first temporary failure or when `enough` says so (a long backlog must not delay monitoring). Returns the last server reply. */
  async flush<R>(send: (b: Batch) => Promise<R>, enough: () => boolean = () => false): Promise<{ sent: number; busy?: true; last?: R; error?: CloudError }> {
    if (this.busy) return { sent: 0, busy: true }
    this.busy = true
    let sent = 0, last: R | undefined
    try {
      // Listed again after each pass, so a scan that finished meanwhile is sent too.
      for (let list = this.files(); list.length; list = this.files()) for (const f of list) {
        if (enough()) return { sent, last }
        const path = join(this.dir, f)
        if (!existsSync(path)) continue
        let b: Batch
        try { b = JSON.parse(readFileSync(path, 'utf8')) } catch { log.error(`Unreadable queue file ${f} moved to rejected/`); renameSync(path, join(this.bad, f)); continue }
        try { last = await send(b); sent++; rmSync(path, { force: true }) } catch (e) {
          const err = e instanceof CloudError ? e : new CloudError(errText(e), true)
          if (err.retry) return { sent, last, error: err }
          log.error(`Server rejected batch ${b.batch_id}: ${err.message} (kept in rejected/)`)
          if (existsSync(path)) renameSync(path, join(this.bad, f)) // a full queue may have dropped it during the send
          for (const old of readdirSync(this.bad).sort().slice(0, -50)) rmSync(join(this.bad, old))
        }
      }
      return { sent, last }
    } finally { this.busy = false }
  }
}
