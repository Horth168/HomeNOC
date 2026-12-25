import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { canSignUp, supabase } from '../lib/supabase'
import { friendly } from '../lib/data'
import { Mark } from '../components/Logo'
import { PasswordInput } from '../components/PasswordInput'
import { Field } from '../components/ui'
import { toast } from '../components/toast'

export function Shell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className="flex min-h-dvh flex-col items-center px-4 pb-10 pt-[max(12vh,calc(env(safe-area-inset-top)+2rem))]"><div className="page flex flex-col items-center gap-3"><Mark size={68} /><span className="text-[1.6rem] font-bold tracking-tight">HomeNOC</span></div><div className={`panel mt-7 w-full p-6 sm:p-8 ${wide ? 'max-w-xl' : 'max-w-[25rem]'}`}>{children}</div></div>
}
export function AuthPage() {
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in'), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ t: string; bad?: boolean }>()
  const [open, setOpen] = useState(false)
  useEffect(() => { let here = true; void canSignUp().then((ok) => { if (here) setOpen(ok) }); return () => { here = false } }, [])
  const go = (m: typeof mode) => { setMode(m); setMsg(undefined) }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget), email = String(f.get('email')), password = String(f.get('password') ?? '')
    setBusy(true); setMsg(undefined)
    try {
      const r = mode === 'in' ? await supabase.auth.signInWithPassword({ email, password }) : mode === 'up' ? await supabase.auth.signUp({ email, password, options: { data: { display_name: String(f.get('name')) }, emailRedirectTo: location.origin } }) : await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/reset-password` })
      if (r.error) setMsg({ t: r.error.message, bad: true })
      else if (mode === 'reset') setMsg({ t: 'If that address has an account, a reset link is on its way.' })
      else if (mode === 'up' && !(r.data as { session: unknown }).session) setMsg({ t: 'Check your email and open the confirmation link, then sign in.' })
    } catch (x) { setMsg({ t: friendly(x), bad: true }) } finally { setBusy(false) }
  }
  return <Shell><h1 className="text-[1.75rem]">{{ in: 'Sign in', up: 'Create your account', reset: 'Reset your password' }[mode]}</h1><p className="mt-2 text-dim">{{ in: 'See what your network is doing right now.', up: 'Your network data is visible only to you.', reset: 'We will email you a link to choose a new one.' }[mode]}</p>
    <form className="mt-7 space-y-4" onSubmit={submit}>
      {mode === 'up' && <Field label="Name">{(id) => <input id={id} name="name" className="field" autoComplete="name" required maxLength={80} />}</Field>}
      <Field label="Email">{(id) => <input id={id} name="email" type="email" className="field" autoComplete="email" required />}</Field>
      {mode !== 'reset' && <Field label="Password" hint={mode === 'up' ? 'At least 10 characters.' : undefined}>{(id) => <PasswordInput key={mode} id={id} name="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={mode === 'up' ? 10 : undefined} />}</Field>}
      {msg && <p role={msg.bad ? 'alert' : 'status'} className={msg.bad ? 'text-crit' : 'text-ok'}>{msg.t}</p>}
      <button className="btn btn-main w-full" disabled={busy}>{busy ? 'Please wait' : { in: 'Sign in', up: 'Create account', reset: 'Send reset link' }[mode]}</button>
    </form>
    <div className="mt-5 flex flex-wrap justify-between gap-3 text-sm">{mode !== 'in' && <button className="link" onClick={() => go('in')}>Back to sign in</button>}{mode === 'in' && <>{open && <button className="link" onClick={() => go('up')}>Create an account</button>}<button className="link" onClick={() => go('reset')}>Forgot password</button></>}</div></Shell>
}
export function NewPassword({ done }: { done: () => void }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), nav = useNavigate()
  return <Shell><h1 className="text-[1.75rem]">Choose a new password</h1><form className="mt-7 space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); const r = await supabase.auth.updateUser({ password: String(new FormData(e.currentTarget).get('password')) }); setBusy(false); if (r.error) return setErr(r.error.message); toast('Password changed', 'ok'); done(); nav('/', { replace: true }) }}>
    <Field label="New password" hint="At least 10 characters.">{(id) => <PasswordInput id={id} name="password" autoComplete="new-password" required minLength={10} />}</Field>{err && <p role="alert" className="text-crit">{err}</p>}<button className="btn btn-main w-full" disabled={busy}>Save password</button></form></Shell>
}
