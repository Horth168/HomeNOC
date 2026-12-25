import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { check, isLocalBackend, supabase } from './supabase'
import type { Agent, Alert, AlertRule, Connection, DevSeries, Device, EventRow, FwRule, Iface, IpRow, Lease, Network, Settings, SpeedTest, Traffic, Usage, Wifi } from './types'
import { agentState, speedView } from './status'
import { toolView, type ToolRun } from './tools'
import { toast } from '../components/toast'

// ---------- session ----------
const AuthCtx = createContext<{ session: Session | null; ready: boolean; recovering: boolean; endRecovery: () => void }>(null!)
export const useAuth = () => useContext(AuthCtx)
export function AuthProvider({ children }: { children: ReactNode }) {
  const [s, set] = useState<{ session: Session | null; ready: boolean }>({ session: null, ready: false }), [recovering, setRec] = useState(false), qc = useQueryClient()
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => set({ session: data.session, ready: true }), () => set({ session: null, ready: true }))
    const { data } = supabase.auth.onAuthStateChange((e, session) => { if (e === 'PASSWORD_RECOVERY') setRec(true); if (e === 'SIGNED_OUT') qc.clear(); set({ session, ready: true }) })
    return () => data.subscription.unsubscribe()
  }, [qc])
  return <AuthCtx.Provider value={{ ...s, recovering, endRecovery: () => setRec(false) }}>{children}</AuthCtx.Provider>
}

// ---------- current network ----------
interface NetCtx { networks: Network[]; net: Network; select: (id: string) => void }
const NetCtxObj = createContext<NetCtx>(null!)
export const useNet = () => useContext(NetCtxObj)
export function NetProvider({ networks, children }: { networks: Network[]; children: ReactNode }) {
  const [id, setId] = useState(() => localStorage.getItem('homenoc-network'))
  const net = networks.find((n) => n.id === id) ?? networks[0]!
  const v = useMemo(() => ({ networks, net, select: (x: string) => { localStorage.setItem('homenoc-network', x); setId(x) } }), [networks, net])
  return <NetCtxObj.Provider value={v}>{children}</NetCtxObj.Provider>
}
export const useNetworks = (uid?: string) => useQuery({ queryKey: ['networks', uid], enabled: !!uid, refetchInterval: 30_000, queryFn: async () => check(await supabase.from('networks').select('*').order('created_at')) as Network[] })

// ---------- tables ----------
type Opt = { every?: number; select?: string; order?: string; desc?: boolean; limit?: number }
function useRows<T>(table: string, o: Opt = {}) {
  const { net } = useNet()
  return useQuery({
    queryKey: [table, net.id, o.limit ?? 0], refetchInterval: o.every ?? 60_000,
    queryFn: async () => {
      let q = supabase.from(table).select(o.select ?? '*').eq('network_id', net.id)
      if (o.order) q = q.order(o.order, { ascending: !o.desc })
      return check(await q.limit(o.limit ?? 1000)) as unknown as T[]
    },
  })
}
export const useDevices = () => useRows<Device>('devices', { every: 30_000, order: 'ip' })
export const useAgents = () => useRows<Agent>('agents', { every: 30_000, order: 'created_at' })
const IF = 'id,device_id,name,if_type,comment,mac,running,disabled,speed_bps,full_duplex,rx_errors,tx_errors,rx_bps,tx_bps,last_change_at,poe_status,poe_enabled,poe_power_w,neighbor,is_wan,source,collected_at'
export const useInterfaces = () => useRows<Iface>('device_interfaces', { select: IF, order: 'created_at' })
export const useConnections = () => useRows<Connection>('device_connections', { every: 300_000 })
export const useWifi = () => useRows<Wifi>('wifi_networks', { every: 300_000, select: 'id,name,security,note,has_password', order: 'name' })
export const useLeases = () => useRows<Lease>('dhcp_leases')
export const useIps = () => useRows<IpRow>('ip_addresses', { every: 120_000, order: 'last_seen_at', desc: true })
export const useFirewall = () => useRows<FwRule>('firewall_rules', { order: 'position' })
export const useRules = () => useRows<AlertRule>('alert_rules', { every: 600_000, order: 'type' })
export const useAlerts = () => useRows<Alert>('alerts', { every: 30_000, order: 'started_at', desc: true, limit: 200 })
export const useEvents = () => useRows<EventRow>('events', { order: 'occurred_at', desc: true, limit: 300 })
export const useSettings = () => { const r = useRows<Settings>('monitoring_settings', { every: 120_000 }); return { ...r, data: r.data?.[0] } }

/** Quick updates while a test runs, otherwise only now and then. */
const seen = new Map<string, number>()
const firstSeen = (k: string) => { if (!seen.has(k)) seen.set(k, Date.now()); return seen.get(k)! }
export function useSpeedTests() {
  const { net } = useNet()
  return useQuery({
    queryKey: ['speed_tests', net.id], refetchInterval: (q) => { const t = q.state.data?.[0]; return t && speedView(t, q.state.dataUpdatedAt).step ? 2000 : 60_000 },
    // A limit for each kind, so that many tests of one kind cannot push the other out of sight.
    queryFn: async () => (await Promise.all((['local', 'international'] as const).map(async (kind) => check(await supabase.from('speed_tests').select('id,kind,status,phase,requested_at,started_at,download_bps,upload_bps,latency_ms,jitter_ms,bytes_used,server,error').eq('network_id', net.id).eq('kind', kind).order('requested_at', { ascending: false }).limit(30)) as Omit<SpeedTest, 'seen_at'>[])))
      .flat().sort((a, b) => Date.parse(b.requested_at) - Date.parse(a.requested_at)).map((t): SpeedTest => ({ ...t, seen_at: firstSeen(t.id + t.status) })),
  })
}

export function useToolRuns() {
  const { net } = useNet()
  return useQuery({
    queryKey: ['tool_runs', net.id], refetchInterval: (q) => { const r = q.state.data?.[0]; return r && toolView(r, q.state.dataUpdatedAt).step ? 1500 : 60_000 },
    queryFn: async () => (check(await supabase.from('tool_runs').select('id,tool,target,status,requested_at,result,error').eq('network_id', net.id).order('requested_at', { ascending: false }).limit(20)) as Omit<ToolRun, 'seen_at'>[]).map((r) => ({ ...r, seen_at: firstSeen(r.id + r.status) }) as ToolRun),
  })
}

// ---------- charts ----------
const seriesEvery = (h: number) => (h <= 1 ? 60_000 : 300_000)
const useRpc = <T,>(key: QueryKey, fn: string, args: object, enabled: boolean, every: number) =>
  useQuery({ queryKey: [fn, ...key], enabled, refetchInterval: every, queryFn: async () => check(await supabase.rpc(fn, args)) as T[] })
export const useTraffic = (id: string | null | undefined, h: number) => useRpc<Traffic>([id, h], 'interface_series', { p_interface: id, p_hours: h }, !!id, seriesEvery(h))
export const useDeviceSeries = (id: string | undefined, h: number) => useRpc<DevSeries>([id, h], 'device_series', { p_device: id, p_hours: h }, !!id, seriesEvery(h))
export const useInternetSeries = (h: number) => { const { net } = useNet(); return useRpc<{ t: string; latency_ms: number | null; loss_pct: number | null; up_pct: number | null }>([net.id, h], 'internet_series', { p_network: net.id, p_hours: h }, true, seriesEvery(h)) }
export const useUsage = (h: number) => { const { net } = useNet(); return useRpc<Usage>([net.id, h], 'interface_usage', { p_network: net.id, p_hours: h }, true, 300_000) }
export const useDaily = (id: string | null | undefined, days: number) => useRpc<{ day: string; rx_bytes: number; tx_bytes: number }>([id, days], 'daily_usage', { p_interface: id, p_days: days, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }, !!id, 300_000)

/** Every write goes through here: it reports failure to the user and refreshes the affected tables. */
export function useWrite<A>(fn: (a: A) => PromiseLike<{ error: { message: string } | null }>, tables: string[], ok?: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (a: A) => { const r = await fn(a); if (r.error) throw new Error(r.error.message) },
    onSuccess: () => { if (ok) toast(ok, 'ok') },
    onError: (e) => toast(friendly(e), 'crit'),
    onSettled: () => { for (const t of tables) void qc.invalidateQueries({ queryKey: [t] }) },
  })
}
export const friendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'HomeNOC cannot reach the cloud database. Check this device\'s internet connection.'
  if (/duplicate key/.test(m)) return 'That entry already exists.'
  if (/check constraint/.test(m)) return 'That value is not allowed. Addresses must be private (10.x, 172.16-31.x or 192.168.x).'
  return m
}
const watchNet = (f: () => void) => { addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f) } }
/** False when this phone or PC itself has no connection; then old values say nothing about the agent. */
export const useOnline = () => useSyncExternalStore(watchNet, () => navigator.onLine)
export function useAgentState() {
  const agents = useAgents(), s = useSettings(), now = useNow()
  const latest = agents.data?.filter((a) => !a.revoked_at && a.last_seen_at).sort((a, b) => Date.parse(b.last_seen_at!) - Date.parse(a.last_seen_at!))[0]
  const online = s.data ? agents.data?.filter((a) => agentState([a], s.data, now) === 'online') : undefined
  return { state: agents.data && s.data ? agentState(agents.data, s.data, now) : undefined, latest, online, failed: agents.isError }
}
export function useNow(every = 15_000) { const [n, set] = useState(Date.now); useEffect(() => { const t = setInterval(() => set(Date.now()), every); return () => clearInterval(t) }, [every]); return n }

/** The gateway: the device that owns the WAN port, else the first monitored router. */
export function useMain() {
  const devices = useDevices(), ifs = useInterfaces(), s = useSettings()
  const wan = ifs.data?.find((i) => i.id === s.data?.wan_interface_id)
  const router = devices.data?.find((d) => d.id === wan?.device_id) ?? devices.data?.filter((d) => d.category === 'router' && d.is_monitored)[0]
  return { wan, router }
}
/** Alerts are the only realtime table. Polling still covers them if the socket is down. */
export function useAlertStream() {
  const { net } = useNet(), qc = useQueryClient()
  useEffect(() => {
    if (isLocalBackend) return
    const ch = supabase.channel(`alerts-${net.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'alerts', filter: `network_id=eq.${net.id}` }, () => { void qc.invalidateQueries({ queryKey: ['alerts'] }) }).subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [net.id, qc])
}
