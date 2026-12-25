import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource-variable/geist/wght.css'
import '@fontsource/jetbrains-mono/400.css'
import './index.css'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import { toast } from './components/toast'
import './lib/install'
import { AuthProvider } from './lib/data'

// A new version waits for your tap, so an update never throws away a half-filled form.
const update = registerSW({ immediate: true, onNeedRefresh: () => toast('A new version is ready', 'info', { label: 'Update', run: () => void update(true) }), onRegisteredSW: (_, r) => {
  if (!r) return
  const check = () => void r.update().catch(() => undefined)
  setInterval(check, 3600_000)
  // A phone freezes a home-screen app in the background, timers too, so look again each time it is opened.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
} })
const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: true }, mutations: { networkMode: 'always' } } })
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={qc}><BrowserRouter><AuthProvider><App /></AuthProvider></BrowserRouter></QueryClientProvider></StrictMode>)
