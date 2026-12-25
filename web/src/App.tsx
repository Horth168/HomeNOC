import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { NetProvider, useAuth, useNetworks } from './lib/data'
import { isConfigured } from './lib/supabase'
import { applyTheme, getTheme } from './lib/theme'
import { AuthPage, NewPassword } from './pages/Auth'
import { CreateNetwork, NotConfigured } from './pages/Setup'
import Layout from './components/Layout'
import { Toasts } from './components/toast'
import { Problem, Skeleton } from './components/ui'
import { Mark } from './components/Logo'

const P = {
  Overview: lazy(() => import('./pages/Overview')), Topology: lazy(() => import('./pages/Topology')), Devices: lazy(() => import('./pages/Devices')), Device: lazy(() => import('./pages/Device')),
  Wifi: lazy(() => import('./pages/Wifi')), Ipam: lazy(() => import('./pages/Ipam')), Bandwidth: lazy(() => import('./pages/Bandwidth')), Interfaces: lazy(() => import('./pages/Interfaces')), Cctv: lazy(() => import('./pages/Cctv')), Pihole: lazy(() => import('./pages/Pihole')), Security: lazy(() => import('./pages/Security')), Tools: lazy(() => import('./pages/Tools')),
  Alerts: lazy(() => import('./pages/Alerts')), Learn: lazy(() => import('./pages/Learn')), Agent: lazy(() => import('./pages/Agent')), Settings: lazy(() => import('./pages/Settings')),
}
const Splash = () => <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading HomeNOC"><div className="flex flex-col items-center gap-4"><Mark size={64} /><svg width="120" height="6"><path className="wire" d="M3 3h114" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" /></svg></div></div>

class Boundary extends Component<{ children: ReactNode; path: string }, { e?: unknown }> {
  state: { e?: unknown } = {}
  static getDerivedStateFromError(e: unknown) { return { e } }
  componentDidUpdate(p: { path: string }) { if (p.path !== this.props.path && this.state.e) this.setState({ e: undefined }) }
  render() { return this.state.e ? <Problem error={this.state.e} retry={() => location.reload()} /> : this.props.children }
}

export default function App() {
  const { session, ready, recovering, endRecovery } = useAuth(), nets = useNetworks(session?.user.id), loc = useLocation()
  useEffect(() => { applyTheme(getTheme()); const m = matchMedia('(prefers-color-scheme: dark)'), f = () => applyTheme(getTheme()); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  let body: ReactNode
  if (!isConfigured) body = <NotConfigured />
  else if (!ready) body = <Splash />
  else if (session && (recovering || loc.pathname === '/reset-password')) body = <NewPassword done={endRecovery} />
  else if (!session) body = <AuthPage />
  else if (nets.error && !nets.data) body = <div className="mx-auto max-w-xl p-6 pt-24"><Problem error={nets.error} retry={() => void nets.refetch()} /></div>
  else if (!nets.data) body = <Splash />
  else if (!nets.data.length) body = <CreateNetwork first />
  else body = <NetProvider networks={nets.data}><Layout><Boundary path={loc.pathname}><Suspense fallback={<Skeleton h={360} />}><Routes>
    <Route path="/" element={<P.Overview />} /><Route path="/topology" element={<P.Topology />} /><Route path="/devices" element={<P.Devices />} /><Route path="/devices/:id" element={<P.Device />} />{['/mikrotik', '/ruijie'].map((p) => <Route key={p} path={p} element={<Navigate to="/devices" replace />} />)}
    <Route path="/wifi" element={<P.Wifi />} /><Route path="/ipam" element={<P.Ipam />} /><Route path="/bandwidth" element={<P.Bandwidth />} /><Route path="/interfaces" element={<P.Interfaces />} /><Route path="/cctv" element={<P.Cctv />} /><Route path="/pihole" element={<P.Pihole />} /><Route path="/security" element={<P.Security />} /><Route path="/tools" element={<P.Tools />} />
    <Route path="/alerts" element={<P.Alerts />} /><Route path="/learn/:topic?" element={<P.Learn />} /><Route path="/agent" element={<P.Agent />} /><Route path="/settings" element={<P.Settings />} /><Route path="*" element={<Navigate to="/" replace />} />
  </Routes></Suspense></Boundary></Layout></NetProvider>
  return <>{body}<Toasts /></>
}
