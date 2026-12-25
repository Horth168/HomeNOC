export type Status = 'online' | 'offline' | 'warning' | 'unknown' | 'unavailable'
export type ViewStatus = Status | 'stale'
export interface MetricState { state: 'live' | 'unavailable'; source: string; reason?: string }
export interface Network { id: string; name: string; is_demo: boolean; internet_status: Status; internet_latency_ms: number | null; internet_loss_pct: number | null; internet_checked_at: string | null; internet_since: string | null }
export interface Agent { id: string; network_id: string; name: string; mode: 'real' | 'mock'; version: string | null; platform: string | null; last_seen_at: string | null; last_collected_at: string | null; queue_depth: number; last_error: string | null; capabilities: Record<string, string>; revoked_at: string | null; created_at: string }
export interface Device {
  id: string; network_id: string; name: string; category: string; icon: string | null; vendor: string | null; model: string | null; location: string | null; notes: string | null
  ip: string | null; mac: string | null; hostname: string | null; driver: 'ping' | 'routeros' | 'snmp' | 'hikvision' | 'pihole' | 'none'; is_monitored: boolean; is_known: boolean; name_locked: boolean
  status: Status; status_reason: string | null; status_since: string | null; last_seen_at: string | null; last_checked_at: string | null
  latency_ms: number | null; loss_pct: number | null; cpu_pct: number | null; mem_used_bytes: number | null; mem_total_bytes: number | null; temperature_c: number | null; voltage_v: number | null
  uptime_s: number | null; active_connections: number | null; firmware: string | null; poe_budget_w: number | null; poe_used_w: number | null
  metric_status: Record<string, MetricState>; details: Record<string, any>; created_at: string
}
export interface Iface {
  id: string; device_id: string; name: string; if_type: string | null; comment: string | null; mac: string | null; running: boolean | null; disabled: boolean | null; speed_bps: number | null; full_duplex: boolean | null
  rx_errors: number | null; tx_errors: number | null; rx_bps: number | null; tx_bps: number | null; last_change_at: string | null; poe_status: string | null; poe_enabled: boolean | null; poe_power_w: number | null
  neighbor: string | null; is_wan: boolean; source: string | null; collected_at: string | null
}
export interface Connection { id: string; network_id: string; source_device_id: string; target_device_id: string; source_port: string | null; target_port: string | null; provenance: 'confirmed' | 'manual' | 'inferred'; evidence: string | null }
export interface Lease { id: string; device_id: string; ip: string; mac: string | null; hostname: string | null; comment: string | null; server: string | null; status: string | null; is_dynamic: boolean | null; expires_at: string | null; last_seen_at: string | null; collected_at: string }
export interface IpRow { id: string; ip: string; mac: string | null; device_id: string | null; assignment: 'observed' | 'reserved'; label: string | null; note: string | null; first_seen_at: string | null; last_seen_at: string | null }
export interface FwRule { device_id: string; table_name: 'filter' | 'nat'; position: number; chain: string | null; action: string | null; comment: string | null; summary: string | null; disabled: boolean | null; is_dynamic: boolean | null; bytes: number | null; packets: number | null; collected_at: string }
export interface AlertRule { id: string; type: string; enabled: boolean; threshold: number | null; sustain_checks: number; cooldown_minutes: number; severity: 'info' | 'warning' | 'critical' }
export interface Wifi { id: string; name: string; security: 'wpa2' | 'wpa3' | 'open'; note: string | null; has_password: boolean }
export interface Alert { id: string; type: string; device_id: string | null; severity: 'info' | 'warning' | 'critical'; title: string; explanation: string; status: 'open' | 'resolved'; occurrences: number; started_at: string; last_triggered_at: string; resolved_at: string | null; acknowledged_at: string | null }
export interface EventRow { id: number; device_id: string | null; occurred_at: string; kind: string; severity: 'info' | 'warning' | 'critical'; message: string; source: string }
export interface Settings { network_id: string; poll_interval_s: number; scan_interval_min: number; scan_enabled: boolean; scan_cidrs: string[]; internet_targets: string[]; wan_interface_id: string | null; raw_retention_days: number; hourly_retention_days: number; event_retention_days: number; scan_requested_at: string | null }
export interface Traffic { t: string; rx_bps: number; tx_bps: number; rx_peak: number; tx_peak: number }
export interface DevSeries { t: string; latency_ms: number | null; loss_pct: number | null; cpu_pct: number | null; mem_pct: number | null; up_pct: number | null }
export interface Usage { interface_id: string; rx_bytes: number; tx_bytes: number; rx_avg_bps: number; tx_avg_bps: number; rx_peak_bps: number; tx_peak_bps: number; seconds: number }
export type SpeedKind = 'international' | 'local'
export interface SpeedTest { id: string; kind: SpeedKind; status: 'requested' | 'running' | 'done' | 'failed'; phase: 'latency' | 'download' | 'upload' | null; requested_at: string; started_at: string | null; download_bps: number | null; upload_bps: number | null; latency_ms: number | null; jitter_ms: number | null; bytes_used: number | null; server: string | null; error: string | null; /** When this browser first saw the test in this state. */ seen_at: number }
export const CATEGORIES = ['router', 'switch', 'access_point', 'computer', 'laptop', 'smartphone', 'camera', 'nvr', 'server', 'iot', 'isp', 'unknown'] as const
export const CATEGORY_LABEL: Record<string, string> = { router: 'Router', switch: 'Switch', access_point: 'Access point', computer: 'Computer', laptop: 'Laptop', smartphone: 'Smartphone', camera: 'Camera', nvr: 'NVR', server: 'Server', iot: 'IoT', isp: 'Provider', unknown: 'Unknown' }
