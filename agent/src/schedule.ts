import type { AgentConfig } from './types.js'

/** Decides when to sweep the network: on the configured interval, or once for each "Scan now" pressed in the dashboard. */
export class ScanSchedule {
  private at = -Infinity; private seen: string | null | undefined
  constructor(cached?: AgentConfig) { this.seen = cached ? cached.scan_requested_at ?? null : undefined }
  /** True means: start a scan now. A request made during a running scan stays pending until that scan ends. */
  due(cfg: AgentConfig, running: boolean, now = performance.now()): boolean {
    const req = cfg.scan_requested_at ?? null
    if (!cfg.scan_enabled || !cfg.scan_cidrs.length) { this.seen = req; return false }
    if (running) return false
    const asked = this.seen !== undefined && req !== this.seen
    if (!asked && now - this.at <= cfg.scan_interval_min * 60_000) return false
    this.at = now; this.seen = req
    return true
  }
}
