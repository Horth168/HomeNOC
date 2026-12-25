import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Send, Trash2 } from 'lucide-react'
import { friendly, useAuth, useWrite } from '../lib/data'
import { supabase } from '../lib/supabase'
import { currentState, loadPush, turnOff, turnOn } from '../lib/push'
import { Load, Panel, Tabs } from './ui'
import { toast } from './toast'

export function NotificationsCard() {
  const uid = useAuth().session!.user.id, qc = useQueryClient(), q = useQuery({ queryKey: ['push', uid], queryFn: loadPush }), [busy, setBusy] = useState(false), state = currentState()
  const level = useWrite((v: { id: string; level: string }) => supabase.from('push_subscriptions').update({ level: v.level }).eq('id', v.id), ['push'], 'Saved')
  const drop = useWrite((id: string) => supabase.from('push_subscriptions').delete().eq('id', id), ['push'], 'Device removed')
  const test = useWrite(() => supabase.rpc('send_test_push'), [], 'Test sent. It can take up to a minute.')
  const run = async (f: () => Promise<void>, ok: string) => { setBusy(true); try { await f(); toast(ok, 'ok') } catch (e) { toast(friendly(e), 'crit') } finally { setBusy(false); void qc.invalidateQueries({ queryKey: ['push'] }) } }
  return <Panel title="Notifications"><Load q={q} h={90}>{(p) => <>
    {state === 'install' ? <p className="max-w-[60ch] text-dim">On an iPhone or iPad, notifications work only in the app on your Home Screen (iOS 16.4 or newer). Add it as described under Use it as an app, open it from its icon and come back here.</p>
      : state === 'unsupported' ? <p className="max-w-[60ch] text-dim">This browser cannot show notifications.</p>
      : state === 'blocked' ? <p className="max-w-[60ch] text-dim">Notifications are blocked for HomeNOC on this device. Allow them in the device's settings, under Notifications, then open this page again.</p>
      : !p.key || !p.ready ? <p className="max-w-[60ch] text-dim">Notifications are not available yet. Close the app, open it again and check here.</p>
      : <><div className="flex items-center justify-between gap-4"><span className="flex min-w-0 items-center gap-3"><Bell size={20} className={p.mine ? 'text-ok' : 'text-dim'} aria-hidden /><span><label htmlFor="push-on" className="block font-medium">Alerts on this device</label><span id="push-state" className="block text-sm text-dim">{p.mine ? 'On, also when the app is closed' : 'Off'}</span></span></span>
          <input id="push-on" type="checkbox" role="switch" aria-describedby="push-state" className="switch" checked={!!p.mine} disabled={busy} onChange={() => void (p.mine ? run(turnOff, 'Notifications are off') : run(() => turnOn(p.key), 'Notifications are on'))} /></div>
        {p.mine && <div className="mt-5 space-y-3"><Tabs label="Which alerts" value={p.mine.level} onChange={(v) => level.mutate({ id: p.mine!.id, level: v })} items={[['serious', 'Serious only'], ['all', 'All warnings']]} />
          <p className="max-w-[60ch] text-sm text-dim">{p.mine.level === 'all' ? 'Every warning, including slow internet and busy devices.' : 'No internet, a device offline, a recorder disk problem, a camera not recorded, or monitoring stopped.'}</p>
          <button className="btn" disabled={test.isPending} onClick={() => test.mutate(undefined)}><Send size={16} />Send a test</button></div>}</>}
    {p.others.length > 0 && <div className="mt-5 border-t pt-4"><h3 className="text-sm text-dim">Other devices</h3><ul>{p.others.map((o) => <li key={o.id} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{o.label ?? 'Unknown device'}</span><button className="btn btn-icon" aria-label={`Stop notifications on ${o.label ?? 'unknown device'}`} disabled={drop.isPending} onClick={() => drop.mutate(o.id)}><Trash2 size={16} /></button></li>)}</ul></div>}
  </>}</Load></Panel>
}
