import { Download, Smartphone } from 'lucide-react'
import { installed, isApple, useInstall } from '../lib/install'
import { Panel } from './ui'
export function InstallCard() {
  const offer = useInstall()
  return <Panel title="Use it as an app">{installed() ? <p className="flex items-center gap-3 text-dim"><Smartphone size={20} className="text-ok" />HomeNOC is running as an installed app.</p>
    : offer ? <button className="btn btn-main" onClick={() => void offer.prompt()}><Download size={16} />Install HomeNOC</button>
    : isApple() ? <ol className="list-decimal space-y-1.5 pl-5 text-dim"><li>Open this page in Safari and tap Share.</li><li>Choose Add to Home Screen.</li><li>If you see Open as Web App, turn it on, then tap Add.</li><li>Start HomeNOC from the new icon. It opens full screen, without the address bar.</li></ol>
    : <p className="max-w-[60ch] text-dim">Open your browser menu and choose Install app, or Add to Home Screen and then Install. It then opens in its own window, without the address bar.{!isSecureContext && ' This address is not HTTPS, so the browser can only make a shortcut. Use the published HTTPS address.'}</p>}</Panel>
}
