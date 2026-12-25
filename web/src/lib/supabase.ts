import { createClient } from '@supabase/supabase-js'
import { signupsOpen } from './signups'
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined, key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const isConfigured = !!url && !!key && !url.includes('YOUR-PROJECT')
export const isLocalBackend = !!url && /^http:\/\/(localhost|127\.0\.0\.1)/.test(url)
// Implicit, not PKCE: a PKCE reset link only works in the browser that asked for it, and an iPhone home-screen app
// does not share storage with Safari, where the emailed link opens. The library removes the token from the address bar.
// Tokens in the address are accepted only for a password reset. Otherwise a crafted link could quietly sign someone into
// the sender's account, and the agent they pair next would report to that person.
const fromReset = (u: URL, p: Record<string, string>) => u.pathname === '/reset-password' && (p.type === 'recovery' || !!p.error_description)
if (/[#&]access_token=/.test(location.hash) && !(location.pathname === '/reset-password' && /[#&]type=recovery/.test(location.hash))) history.replaceState(null, '', location.pathname)
export const supabase = createClient(isConfigured ? url! : 'http://localhost', isConfigured ? key! : 'not-configured', { auth: { persistSession: true, detectSessionInUrl: fromReset, flowType: 'implicit' } })
export const canSignUp = () => (isConfigured ? signupsOpen(url!, key!) : Promise.resolve(false))
export function check<T>(r: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (r.error) throw new Error(r.error.message)
  return r.data as NonNullable<T>
}
