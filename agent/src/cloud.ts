import type { AgentConfig, Batch } from './types.js'
import type { Identity } from './env.js'
import type { SpeedKind, SpeedUpdate } from './speedtest.js'
import type { ToolJob, ToolUpdate } from './tools.js'

/** retry = the same request may succeed later; otherwise the server rejected its content. */
export class CloudError extends Error {
  constructor(message: string, readonly retry: boolean, readonly unauthorized = false) { super(message) }
}
export class Cloud {
  constructor(private url: string, private key: string, private timeoutMs = 20000) {}
  private async rpc<T>(fn: string, body: object): Promise<T> {
    let res: Response
    try {
      res = await fetch(`${this.url}/rest/v1/rpc/${fn}`, {
        method: 'POST', signal: AbortSignal.timeout(this.timeoutMs), body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', apikey: this.key, ...(this.key.startsWith('ey') ? { authorization: `Bearer ${this.key}` } : {}) },
      })
    } catch (e) {
      const c = (e as Error).cause as Error | undefined
      throw new CloudError(`Cannot reach Supabase: ${c?.message || (e as Error).message}`, true)
    }
    const text = await res.text()
    if (res.ok) return (text ? JSON.parse(text) : null) as T
    let msg = text.slice(0, 300), code = ''
    try { const j = JSON.parse(text); msg = j.message ?? msg; code = j.code ?? '' } catch { /* not JSON: a proxy or outage page */ }
    const rejected = /^(22|23|P0001)/.test(code) || res.status === 413
    throw new CloudError(`Supabase ${res.status} ${code}: ${msg}`, !rejected, code === '28000')
  }
  pair(code: string, name: string, mode: 'real' | 'mock', version: string) {
    return this.rpc<Omit<Identity, 'mode'>>('agent_pair', { p_code: code, p_name: name, p_mode: mode, p_version: version, p_platform: `${process.platform} node ${process.version}` })
  }
  config(id: Identity) { return this.rpc<AgentConfig>('agent_config', { p_agent: id.agent_id, p_token: id.token }) }
  ingest(id: Identity, batch: Batch) { return this.rpc<{ ok: true; duplicate: boolean; scan_requested_at: string | null }>('agent_ingest', { p_agent: id.agent_id, p_token: id.token, p_batch: batch }) }
  /** Without the local tool the older request is used: it hands out international tests only and leaves local ones for a PC. */
  async nextSpeedTest(id: Identity, local: boolean): Promise<{ id: string; kind: SpeedKind } | null> {
    if (!local) { const t = await this.rpc<string | null>('agent_next_speed_test', { p_agent: id.agent_id, p_token: id.token }); return t ? { id: t, kind: 'international' } : null }
    return this.rpc<{ id: string; kind: SpeedKind } | null>('agent_next_speed_job', { p_agent: id.agent_id, p_token: id.token })
  }
  speedUpdate(id: Identity, test: string, u: SpeedUpdate) { return this.rpc<boolean>('agent_speed_update', { p_agent: id.agent_id, p_token: id.token, p_test: test, p_result: u }) }
  nextTool(id: Identity) { return this.rpc<ToolJob | null>('agent_next_tool', { p_agent: id.agent_id, p_token: id.token }) }
  toolUpdate(id: Identity, run: string, u: ToolUpdate) { return this.rpc<boolean>('agent_tool_update', { p_agent: id.agent_id, p_token: id.token, p_run: run, p_result: u }) }
}
