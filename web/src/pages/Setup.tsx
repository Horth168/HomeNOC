import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { check, supabase } from '../lib/supabase'
import { friendly } from '../lib/data'
import { signOut } from '../lib/push'
import { parseSubnet } from '../lib/subnet'
import { Field } from '../components/ui'
import { Shell } from './Auth'

export const NotConfigured = () => <Shell wide><h1 className="text-[1.75rem]">Connect the database</h1><p className="mt-3 text-dim">HomeNOC is installed, but it has no Supabase project yet, so there is nothing to sign in to.</p><ol className="mt-6 list-decimal space-y-3 pl-5"><li>Create a Supabase project and run the files in <code className="font-mono text-sm">supabase/migrations</code>.</li><li>Set <code className="font-mono text-sm">VITE_SUPABASE_URL</code> and <code className="font-mono text-sm">VITE_SUPABASE_PUBLISHABLE_KEY</code> (Vercel: Settings, Environment Variables).</li><li>Build or deploy again.</li></ol><p className="mt-6 text-sm text-dim">Full steps are in <code className="font-mono">docs/SUPABASE-SETUP.md</code>.</p></Shell>

export function CreateNetwork({ first, onDone }: { first?: boolean; onDone?: (id: string) => void }) {
  const qc = useQueryClient(), [name, setName] = useState('Home'), [cidr, setCidr] = useState('192.168.88.0/24'), [kind, setKind] = useState<'home' | 'blank' | 'demo'>('home'), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const s = parseSubnet(cidr), bad = !s ? 'Enter a subnet such as 192.168.88.0/24.' : !s.isPrivate ? 'Only private subnets can be scanned.' : s.prefix < 20 ? 'Use /20 or smaller.' : ''
  async function go(e: React.FormEvent) {
    e.preventDefault(); if (bad) return setErr(bad); setBusy(true); setErr('')
    try { const id = check(await supabase.rpc('create_network', { p_name: name, p_cidr: `${s!.network}/${s!.prefix}`, p_starter: kind !== 'blank', p_demo: kind === 'demo' })) as string; localStorage.setItem('homenoc-network', id); await qc.invalidateQueries({ queryKey: ['networks'] }); onDone?.(id) } catch (x) { setErr(friendly(x)) } finally { setBusy(false) }
  }
  const form = <form className="space-y-5" onSubmit={go}>
    <Field label="Network name">{(id) => <input id={id} className="field" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />}</Field>
    <Field label="Subnet to scan" hint={bad || `${s!.usable} usable addresses, ${s!.first} to ${s!.last}`}>{(id) => <input id={id} className="field num" value={cidr} onChange={(e) => setCidr(e.target.value)} required aria-invalid={!!bad} />}</Field>
    <fieldset><legend className="mb-2 text-sm font-medium">Start with</legend>{([['home', 'Example home equipment', 'MikroTik, Ruijie and Hikvision devices with example addresses for you to change. Links stay marked as unconfirmed.'], ['blank', 'An empty inventory', 'Discover devices or add them yourself.'], ['demo', 'A demo with simulated data', 'Clearly labelled. It only accepts an agent started in simulation mode.']] as const).map(([k, t, d]) => <label key={k} className="flex cursor-pointer gap-3 border-t py-3"><input type="radio" name="kind" className="radio" checked={kind === k} onChange={() => setKind(k)} /><span><b className="font-medium">{t}</b><span className="block text-sm text-dim">{d}</span></span></label>)}</fieldset>
    {err && <p role="alert" className="text-crit">{err}</p>}<button className="btn btn-main w-full" disabled={busy}>{busy ? 'Creating' : 'Create network'}</button></form>
  return first ? <Shell wide><h1 className="text-[1.75rem]">Set up your network</h1><p className="mb-7 mt-2 text-dim">You can change all of this later.</p>{form}<button className="link mt-6 text-sm" onClick={() => void signOut()}>Sign out</button></Shell> : form
}
