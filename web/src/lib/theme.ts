import { useSyncExternalStore } from 'react'
export type Theme = 'dark' | 'light' | 'system'
const subs = new Set<() => void>(), dark = matchMedia('(prefers-color-scheme: dark)')
export const getTheme = (): Theme => (localStorage.getItem('homenoc-theme') as Theme) || 'dark'
export const isDark = () => getTheme() === 'dark' || (getTheme() === 'system' && dark.matches)
export function applyTheme(t: Theme) {
  localStorage.setItem('homenoc-theme', t)
  document.documentElement.classList.toggle('dark', isDark())
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', isDark() ? '#050910' : '#eaf1fb')
  subs.forEach((f) => f())
}
const sub = (f: () => void) => { subs.add(f); dark.addEventListener('change', f); return () => { subs.delete(f); dark.removeEventListener('change', f) } }
export const useTheme = () => useSyncExternalStore(sub, getTheme)
export const useDark = () => useSyncExternalStore(sub, isDark)
