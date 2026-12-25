import { useSyncExternalStore } from 'react'
interface PromptEvent extends Event { prompt(): Promise<unknown> }
let offer: PromptEvent | undefined
const subs = new Set<() => void>(), emit = () => subs.forEach((f) => f())
// The browser may offer this before Settings is ever opened, so it is caught at start-up.
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as PromptEvent; emit() })
addEventListener('appinstalled', () => { offer = undefined; emit() })
export const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export const isApple = () => /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
export const useInstall = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => offer)
