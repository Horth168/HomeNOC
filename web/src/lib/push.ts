import { check, supabase } from './supabase'
import { installed, isApple } from './install'
import { pushState } from './push-state'

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export const currentState = () => pushState({ supported: supported(), apple: isApple(), installed: installed(), permission: supported() ? Notification.permission : 'default' })
// Only a worker that has finished installing can subscribe. On the first visit that takes a moment.
const registration = async () => (supported() ? Promise.race([navigator.serviceWorker.ready, new Promise<undefined>((r) => setTimeout(r, 5000))]) : undefined)
const label = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : isApple() ? 'iPad or Mac' : /Android/.test(navigator.userAgent) ? 'Android phone' : /Windows/.test(navigator.userAgent) ? 'Windows PC' : 'This browser')
export interface Phone { id: string; endpoint: string; label: string | null; level: 'serious' | 'all' }

// While this device is being switched on, the browser knows the subscription before the database does.
let changing = false
export async function loadPush() {
  const key = check(await supabase.rpc('push_key').then((r) => ({ ...r, data: (r.data as string | null) ?? '' }))), rows = check(await supabase.from('push_subscriptions').select('id,endpoint,label,level').order('created_at')) as Phone[]
  const reg = await registration(), own = await reg?.pushManager.getSubscription()
  // Left behind by another account or an ended login: stop it, so nobody's alerts arrive on the wrong device.
  if (own && !changing && !rows.some((r) => r.endpoint === own.endpoint)) await own.unsubscribe()
  return { key, ready: !!reg, mine: own ? rows.find((r) => r.endpoint === own.endpoint) : undefined, others: rows.filter((r) => r.endpoint !== own?.endpoint) }
}
export async function turnOn(key: string) {
  changing = true
  try { await subscribe(key) } finally { changing = false }
}
async function subscribe(key: string) {
  // Asked first: iPhones allow this question only as the direct result of a tap.
  const answer = await Notification.requestPermission()
  if (answer !== 'granted') throw new Error(answer === 'denied' ? 'Notifications are blocked for HomeNOC on this device.' : 'Notifications were not allowed.')
  const reg = await registration(); if (!reg) throw new Error('The app is still getting ready. Close it, open it again and retry.')
  // An older subscription may belong to another key, which the browser refuses to mix.
  await (await reg.pushManager.getSubscription())?.unsubscribe()
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), j = sub.toJSON()
  const r = await supabase.rpc('save_push', { p_endpoint: sub.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_label: label() })
  if (r.error) { await sub.unsubscribe(); throw new Error(r.error.message) }
}
export async function turnOff() {
  const sub = await (await registration())?.pushManager.getSubscription(); if (!sub) return
  // The device first: that alone stops the alerts, even if the connection drops now.
  await sub.unsubscribe()
  const r = await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  if (r.error) throw new Error(r.error.message)
}
/** After a password change: a lost phone must not keep receiving alerts. Returns how many devices were stopped. */
export async function stopOthers(): Promise<number> {
  const own = await (await registration())?.pushManager.getSubscription(), r = await supabase.from('push_subscriptions').delete().neq('endpoint', own?.endpoint ?? '').select('id')
  return r.data?.length ?? 0
}
/** A signed-out phone must not keep receiving this home's alerts. A slow connection never blocks signing out. */
export async function signOut() {
  await Promise.race([turnOff().catch(() => undefined), new Promise((r) => setTimeout(r, 4000))])
  // This device only: your other devices stay signed in and keep their alerts.
  await supabase.auth.signOut({ scope: 'local' })
}
