import { useState, type ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'

/** A password box with an eye button that shows what was typed. */
export function PasswordInput(p: ComponentProps<'input'>) {
  const [shown, setShown] = useState(false), I = shown ? EyeOff : Eye
  return <div className="relative"><input {...p} type={shown ? 'text' : 'password'} className="field pr-12" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
    <button type="button" className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-[17px] text-dim transition-colors hover:text-ink" aria-label="Show password" aria-pressed={shown} aria-controls={p.id} onClick={() => setShown(!shown)}><I size={20} aria-hidden /></button></div>
}
