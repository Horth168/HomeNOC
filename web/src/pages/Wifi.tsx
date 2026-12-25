import { useEffect, useState } from 'react'
import { Copy, Eye, EyeOff, Pencil, Plus } from 'lucide-react'
import { friendly, useDevices, useNet, useNow, useSettings, useWifi, useWrite } from '../lib/data'
import { check, supabase } from '../lib/supabase'
import { radiosOf, sharedChannels, viewStatus } from '../lib/status'
import type { Device, Wifi as W } from '../lib/types'
import { Badge, Dialog, Empty, Field, Load, Page, Panel, StatusPill } from '../components/ui'
import { Select, type Option } from '../components/Select'
import { toast } from '../components/toast'

const SECURITY: Option[] = [['wpa2', 'WPA2'], ['wpa3', 'WPA3'], ['open', 'Open, no password']]
const HIDE_MS = 30_000
const fetchPassword = async (id: string) => { const p = check(await supabase.rpc('wifi_password', { p_id: id })) as string | null; if (!p) throw new Error('No password is saved for this Wi-Fi.'); return p }

export default function Wifi() {
  const q = useWifi(), devs = useDevices(), [form, setForm] = useState<W | 'new' | null>(null), add = <button className="btn btn-main" onClick={() => setForm('new')}><Plus size={16} />Add Wi-Fi</button>
  return <Page title="Wi-Fi" intro="Your Wi-Fi names and passwords, and the channels your access points use." actions={add}><div className="grid items-start gap-3.5 md:gap-[18px] xl:grid-cols-2">
    <Panel title="Names and passwords" flush><Load q={q} h={160}>{(l) => l.length ? <ul>{l.map((w) => <Row key={w.id} w={w} edit={() => setForm(w)} />)}</ul> : <Empty title="No Wi-Fi saved yet">Your access points do not share their name or password, so type them in once. The password is stored encrypted and only your account can show it.</Empty>}</Load></Panel>
    <Panel title="Access points" flush><Load q={devs} h={160}>{(l) => <Aps aps={l.filter((d) => d.category === 'access_point')} />}</Load></Panel>
  </div>{form && <Dialog title={form === 'new' ? 'Add Wi-Fi' : 'Edit Wi-Fi'} onClose={() => setForm(null)}><WifiForm w={form === 'new' ? undefined : form} done={() => setForm(null)} /></Dialog>}</Page>
}
function Row({ w, edit }: { w: W; edit: () => void }) {
  const [pw, setPw] = useState<string | null>(null), [busy, setBusy] = useState(false)
  // Hidden again by itself, and whenever the app goes to the background, so it is not left on screen.
  useEffect(() => { if (pw == null) return; const hide = () => setPw(null); if (document.hidden) return hide(); const t = setTimeout(hide, HIDE_MS), v = () => { if (document.hidden) hide() }; document.addEventListener('visibilitychange', v); return () => { clearTimeout(t); document.removeEventListener('visibilitychange', v) } }, [pw])
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f() } catch (e) { toast(friendly(e), 'crit') } finally { setBusy(false) } }
  // Safari allows copying after a wait only when the clipboard receives the promise itself.
  const copy = () => run(async () => { const text = fetchPassword(w.id); try { if (typeof ClipboardItem === 'undefined') await navigator.clipboard.writeText(await text); else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })]) } catch { await text; throw new Error('The password could not be copied. Tap the eye to see it.') } toast('Password copied', 'ok') })
  return <li className="border-b px-5 py-4 last:border-0"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-lg font-semibold">{w.name}</p>{w.note && <p className="text-sm text-dim">{w.note}</p>}</div><div className="flex shrink-0 items-center gap-2"><Badge tone={w.security === 'open' ? 'warn' : 'ok'}>{w.security === 'open' ? 'Open' : w.security.toUpperCase()}</Badge><button className="btn btn-icon" aria-label={`Edit ${w.name}`} onClick={() => { setPw(null); edit() }}><Pencil size={16} /></button></div></div>
    {w.has_password ? <div className="mt-3 flex items-center gap-2"><p className="num min-w-0 flex-1 break-all rounded-xl bg-[var(--fill)] px-3 py-2 select-text" aria-live="polite">{pw ?? <><span aria-hidden>••••••••••</span><span className="sr-only">Password hidden</span></>}</p>
      <button className="btn btn-icon" disabled={busy} aria-label={pw == null ? `Show the password of ${w.name}` : `Hide the password of ${w.name}`} onClick={() => (pw == null ? void run(async () => setPw(await fetchPassword(w.id))) : setPw(null))}>{pw == null ? <Eye size={17} /> : <EyeOff size={17} />}</button><button className="btn btn-icon" disabled={busy} aria-label={`Copy the password of ${w.name}`} onClick={() => void copy()}><Copy size={16} /></button></div>
      : <p className="mt-2 text-sm text-dim">{w.security === 'open' ? 'Anyone nearby can join this network.' : 'No password saved.'}</p>}</li>
}
function WifiForm({ w, done }: { w?: W; done: () => void }) {
  const { net } = useNet(), [sec, setSec] = useState<string>(w?.security ?? 'wpa2'), [show, setShow] = useState(false), [sure, setSure] = useState(false)
  const save = useWrite((v: { name: string; note: string; pw: string }) => supabase.rpc('save_wifi', { p_network: net.id, p_id: w?.id ?? null, p_name: v.name, p_security: sec, p_note: v.note, p_password: sec === 'open' || !v.pw ? null : v.pw }), ['wifi_networks'], 'Wi-Fi saved')
  const del = useWrite((id: string) => supabase.from('wifi_networks').delete().eq('id', id), ['wifi_networks'], 'Wi-Fi removed')
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); save.mutate({ name: String(f.get('ssid')), note: String(f.get('note')).trim(), pw: String(f.get('wifi-key') ?? '') }, { onSuccess: done }) }}>
    <Field label="Wi-Fi name">{(id) => <input id={id} name="ssid" className="field" defaultValue={w?.name ?? ''} required maxLength={32} autoComplete="off" autoCapitalize="off" spellCheck={false} />}</Field>
    <Field label="Security">{(id) => <Select id={id} label="Security" value={sec} onChange={setSec} options={SECURITY} />}</Field>
    {sec !== 'open' && <Field label="Password" hint={w?.has_password ? 'Leave empty to keep the saved password.' : '8 to 63 characters. Stored encrypted.'}>{(id) => <div className="flex gap-2"><input id={id} name="wifi-key" type={show ? 'text' : 'password'} className="field" minLength={8} maxLength={63} autoComplete="off" autoCapitalize="off" spellCheck={false} /><button type="button" className="btn btn-icon" aria-label={show ? 'Hide what you type' : 'Show what you type'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>}</Field>}
    <Field label="Note" hint="For example, which access point or room it belongs to.">{(id) => <input id={id} name="note" className="field" defaultValue={w?.note ?? ''} maxLength={200} />}</Field>
    <button className="btn btn-main w-full" disabled={save.isPending}>Save</button>
    {w && <button type="button" className="btn btn-danger w-full" disabled={del.isPending} onClick={() => (sure ? del.mutate(w.id, { onSuccess: done }) : setSure(true))}>{sure ? 'Tap again to remove it from HomeNOC' : 'Remove'}</button>}
    <p className="text-sm text-dim">This only saves a copy for you. It does not change your Wi-Fi.</p></form>
}
function Aps({ aps }: { aps: Device[] }) {
  const s = useSettings().data, now = useNow(), shared = sharedChannels(aps, s, now)
  if (!aps.length) return <Empty title="No access points yet">Add one on the Devices page.</Empty>
  return <><ul>{aps.map((d) => { const r = radiosOf(d, s, now); return <li key={d.id} className="border-b px-5 py-4 last:border-0"><div className="flex items-center justify-between gap-3"><p className="min-w-0 truncate font-semibold">{d.name}</p><StatusPill status={viewStatus(d, s, now)} title={d.status_reason} /></div>
    {r?.length ? <dl className="mt-3 grid grid-cols-2 gap-4">{r.map((x) => <div key={x.band}><dt className="text-sm text-dim">{x.band}</dt><dd className="num font-semibold">Channel {x.channel}</dd>{x.width_mhz && <dd className="num text-sm text-dim">{x.width_mhz} MHz wide</dd>}</div>)}</dl> : <p className="mt-1 text-sm text-dim">Channels not available{d.metric_status.radio?.state === 'live' ? ': the last reading is too old' : d.metric_status.radio?.reason ? `: ${d.metric_status.radio.reason}` : ''}</p>}</li> })}</ul>
    {shared.map((x) => <p key={x.band + x.channel} className="border-t px-5 py-4 text-sm text-dim">{x.names.join(' and ')} both use {x.band} channel {x.channel}. If they are close to each other they share its speed, so different channels can help.</p>)}</>
}
