import { useState } from 'react'
import { PasswordInput } from '../components/PasswordInput'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth, useDevices, useInterfaces, useNet, useSettings, useWrite } from '../lib/data'
import { check, supabase } from '../lib/supabase'
import type { Settings as S } from '../lib/types'
import { parseSubnet, toInt } from '../lib/subnet'
import { applyTheme, useTheme } from '../lib/theme'
import { Dialog, Field, Load, Page, Panel, Tabs } from '../components/ui'
import { toast } from '../components/toast'
import { CreateNetwork } from './Setup'
import { signOut, stopOthers } from '../lib/push'
import { NotificationsCard } from '../components/NotificationsCard'
import { InstallCard } from '../components/InstallCard'
import { Select } from '../components/Select'

export default function Settings() {
  const q = useSettings(), { net } = useNet(), [add, setAdd] = useState(false), theme = useTheme()
  const qc = useQueryClient(), rename = useWrite((name: string) => supabase.from('networks').update({ name }).eq('id', net.id), ['networks'], 'Network renamed'), [del, setDel] = useState('')
  const remove = useWrite(async () => { check(await supabase.from('networks').delete().eq('id', net.id).select('id')); return { error: null } }, ['networks'], 'Network deleted')
  return <Page title="Settings"><div className="grid items-start gap-3.5 md:gap-[18px] xl:grid-cols-2">
    <Load q={q} h={500}>{(s) => (s ? <Monitoring key={JSON.stringify({ ...s, scan_requested_at: 0, updated_at: 0 })} s={s} /> : null)}</Load>
    <div className="space-y-3.5 max-xl:order-first md:space-y-[18px]"><Panel title="Appearance"><Tabs label="Theme" value={theme} onChange={applyTheme} items={[['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]} /></Panel><NotificationsCard /><InstallCard /><Profile />
      <Panel title="Network"><form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); rename.mutate(String(new FormData(e.currentTarget).get('n')).trim()) }}><div className="min-w-0 flex-1"><Field label="Name">{(id) => <input id={id} name="n" key={net.id} className="field" defaultValue={net.name} required maxLength={80} />}</Field></div><button className="btn" disabled={rename.isPending}>Rename</button></form><button className="btn mt-4" onClick={() => setAdd(true)}>Add another network</button>
        <details className="mt-5 border-t pt-4"><summary className="text-sm text-dim">Delete this network</summary><p className="mt-3 text-sm">This permanently deletes {net.name} with all devices, history and agents. Type the network name to confirm.</p><div className="mt-2 flex flex-col gap-2 sm:flex-row"><input aria-label="Network name" className="field" value={del} onChange={(e) => setDel(e.target.value)} /><button className="btn btn-danger" disabled={del !== net.name || remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: () => { localStorage.removeItem('homenoc-network'); qc.removeQueries({ predicate: (x) => x.queryKey[0] !== 'networks' }) } })}>Delete network</button></div></details></Panel></div>
  </div>{add && <Dialog title="Add network" onClose={() => setAdd(false)}><CreateNetwork onDone={() => location.assign('/')} /></Dialog>}</Page>
}
function Monitoring({ s }: { s: S }) {
  const iq = useInterfaces(), ifs = iq.data ?? [], devs = useDevices().data ?? [], [err, setErr] = useState(''), save = useWrite((v: object) => supabase.from('monitoring_settings').update(v).eq('network_id', s.network_id), ['monitoring_settings'], 'Monitoring settings saved. The agent picks them up within 5 minutes.')
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget), n = (k: string) => Number(f.get(k)), list = (k: string) => String(f.get(k)).split(/[\s,]+/).filter(Boolean), cidrs = list('cidrs').map((c) => [c, parseSubnet(c)] as const), bad = cidrs.find(([, x]) => !x || !x.isPrivate || x.prefix < 20), t = list('targets')
    if (bad) return setErr(`${bad[0]} cannot be scanned. Use a private subnet of /20 or smaller.`); if (cidrs.length > 8) return setErr('Use at most 8 subnets.'); if (!t.length || t.length > 4 || t.some((x) => toInt(x) == null)) return setErr('Enter 1 to 4 IPv4 test addresses.')
    setErr(''); save.mutate({ poll_interval_s: n('poll'), scan_interval_min: n('scan'), scan_enabled: f.get('on') === 'on', scan_cidrs: cidrs.map(([, x]) => `${x!.network}/${x!.prefix}`), internet_targets: t, ...(iq.data ? { wan_interface_id: f.get('wan') || null } : {}), raw_retention_days: n('raw'), hourly_retention_days: n('hourly'), event_retention_days: n('events') })
  }
  const num = (name: string, label: string, v: number, min: number, max: number, hint?: string) => <Field label={label} hint={hint}>{(id) => <input id={id} name={name} type="number" className="field num" defaultValue={v} min={min} max={max} required />}</Field>
  return <Panel title="Monitoring"><form className="space-y-5" onSubmit={submit}><div className="grid gap-4 sm:grid-cols-2">{num('poll', 'Check devices every (seconds)', s.poll_interval_s, 30, 3600, '60 suits the free database plan.')}{num('scan', 'Scan for devices every (minutes)', s.scan_interval_min, 5, 1440)}</div><label className="flex items-center gap-2"><input type="checkbox" name="on" className="switch" defaultChecked={s.scan_enabled} />Scan for new devices</label>
    <Field label="Subnets to scan" hint="Private ranges only, one per line.">{(id) => <textarea id={id} name="cidrs" rows={2} className="field num" defaultValue={s.scan_cidrs.join('\n')} />}</Field><Field label="Internet test addresses" hint="Pinged each cycle to decide whether the internet works.">{(id) => <input id={id} name="targets" className="field num" defaultValue={s.internet_targets.join(', ')} />}</Field>
    <Field label="Internet (WAN) port" hint="Found automatically from the router's default route. Change it if the wrong port was chosen.">{(id) => !iq.data ? <p id={id} className="text-dim">{iq.error ? 'Ports could not be loaded. This setting stays as it is.' : 'Loading ports'}</p> : <Select id={id} name="wan" label="Internet port" defaultValue={s.wan_interface_id ?? ''} options={[['', 'Detect automatically'], ...ifs.map((i) => [i.id, `${devs.find((d) => d.id === i.device_id)?.name ?? ''} ${i.name}`] as const)]} />}</Field>
    <div className="grid gap-4 sm:grid-cols-3">{num('raw', 'Keep detailed data (days)', s.raw_retention_days, 1, 7)}{num('hourly', 'Keep hourly history (days)', s.hourly_retention_days, 30, 365)}{num('events', 'Keep events (days)', s.event_retention_days, 7, 730)}</div>{err && <p role="alert" className="text-crit">{err}</p>}<button className="btn btn-main" disabled={save.isPending}>Save monitoring settings</button></form></Panel>
}
function Profile() {
  const { session } = useAuth(), uid = session!.user.id, q = useQuery({ queryKey: ['users', uid], queryFn: async () => (check(await supabase.from('users').select('*').eq('id', uid)) as { display_name: string | null }[])[0] ?? { display_name: null } })
  const save = useWrite((n: string) => supabase.from('users').update({ display_name: n }).eq('id', uid), ['users'], 'Profile saved'), [busy, setBusy] = useState(false), [saved, setSaved] = useState(0)
  return <Panel title="Profile" note={session!.user.email}><Load q={q} h={60}>{(p) => <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); save.mutate(String(new FormData(e.currentTarget).get('n'))) }}><div className="min-w-0 flex-1"><Field label="Display name">{(id) => <input id={id} name="n" className="field" defaultValue={p.display_name ?? ''} maxLength={80} />}</Field></div><button className="btn" disabled={save.isPending}>Save name</button></form>}</Load>
    <form className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={async (e) => { e.preventDefault(); const password = String(new FormData(e.currentTarget).get('p')); setBusy(true); const r = await supabase.auth.updateUser({ password }); setBusy(false); if (r.error) toast(r.error.message, 'crit'); else { const n = await stopOthers(); toast(n ? 'Password changed. Notifications on your other devices are now off.' : 'Password changed', 'ok'); setSaved((n) => n + 1) } }}><div className="min-w-0 flex-1"><Field label="New password">{(id) => <PasswordInput key={saved} id={id} name="p" minLength={10} required autoComplete="new-password" />}</Field></div><button className="btn" disabled={busy}>Change password</button></form><button className="btn btn-danger mt-5 w-full" onClick={() => void signOut()}>Sign out</button></Panel>
}
