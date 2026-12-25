export type Status = 'online' | 'offline' | 'warning' | 'unknown' | 'unavailable'
export type Driver = 'ping' | 'routeros' | 'snmp' | 'hikvision' | 'pihole' | 'none'
export interface MetricState { state: 'live' | 'unavailable'; source: string; reason?: string }

export interface DeviceTarget { id: string; name: string; ip: string; driver: Driver; category: string }
export interface AgentConfig {
  network_id: string; poll_interval_s: number; scan_interval_min: number; scan_enabled: boolean
  scan_cidrs: string[]; internet_targets: string[]; scan_requested_at: string | null; devices: DeviceTarget[]
}
export interface InterfaceReading {
  name: string; if_type?: string; comment?: string; mac?: string; running?: boolean; disabled?: boolean
  speed_bps?: number; full_duplex?: boolean
  /** Decimal strings: 64-bit counters do not fit a JS number. */
  rx_bytes?: string; tx_bytes?: string
  /** 32-bit and 64-bit counters of one port run separately and must never be subtracted from each other. */
  counter_bits?: 32 | 64
  rx_errors?: number; tx_errors?: number; last_change_at?: string
  poe_status?: string; poe_enabled?: boolean; poe_power_w?: number; neighbor?: string; is_wan?: boolean
}
export interface Lease {
  ip: string; mac?: string; hostname?: string; comment?: string; server?: string; status?: string
  is_dynamic?: boolean; expires_at?: string; last_seen_at?: string
}
export interface FirewallRule {
  table_name: 'filter' | 'nat'; position: number; chain?: string; action?: string; comment?: string
  summary?: string; disabled?: boolean; is_dynamic?: boolean; bytes?: string; packets?: string
}
export interface Neighbor { interface: string; mac?: string; ip?: string; identity?: string }
export interface AgentEvent { kind: string; severity: 'info' | 'warning' | 'critical'; message: string; source: string; occurred_at?: string; dedupe_key?: string }
export interface Facts {
  cpu_pct?: number; mem_used_bytes?: number; mem_total_bytes?: number; temperature_c?: number; voltage_v?: number
  uptime_s?: number; active_connections?: number; firmware?: string; model?: string; identity?: string
  poe_budget_w?: number; poe_used_w?: number
}
/** What a driver learned about one device. Missing data is listed in metric_status, never guessed. */
export interface Reading {
  source: string; facts: Facts; metric_status: Record<string, MetricState>; details: Record<string, unknown>
  interfaces: InterfaceReading[]; leases?: Lease[]; firewall?: FirewallRule[]; neighbors?: Neighbor[]; events?: AgentEvent[]
  arp?: { ip: string; mac: string }[]
  /** Nothing answered. The reading only says so, and must not count as a sign of life. */
  silent?: boolean
}
export interface PingResult { alive: boolean; latency_ms: number | null; loss_pct: number }
export interface Discovered { ip: string; mac?: string; hostname?: string; vendor?: string; category?: string; randomized?: boolean }
export interface Batch { batch_id: string; collected_at: string; mode: 'real' | 'mock'; version: string; [k: string]: unknown }
