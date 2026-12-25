# HomeNOC

A network operations center for a home network. HomeNOC shows which devices are online, how fast the internet port is really running, what your MikroTik routers, Ruijie equipment, Hikvision recorder and Pi-hole report, and warns you when something changes. A built-in speed test measures what your internet line can carry. It also has a learning lab with 19 networking lessons and a safe simulator.

It is a monitoring tool, not a mock-up: every value is measured by an agent on your own network. A value that cannot be read is shown as **Not available**, with the reason. HomeNOC never changes a router setting.

| Phone | Desktop |
| --- | --- |
| <img src="docs/images/demo-phone.gif" width="280" alt="A tour on a phone: overview, devices, Pi-hole, CCTV, and a trace route"> | <img src="docs/images/demo-desktop.jpg" width="620" alt="The overview on a desktop"> |

Both show the built-in demo network. Demo values are simulated and always labelled **Demo data**. The published app is private and does not accept new accounts; to use HomeNOC, set up your own copy with the steps below.

## What it does

| Page | What you get |
| --- | --- |
| **Overview** | Whether the internet and your devices are fine, at a glance |
| **Network Topology**, **Devices** | Which device is connected to which, with status, latency and hardware readings |
| **DHCP & IPAM**, **Interfaces & Ports** | Address leases, port speeds, errors and PoE power |
| **Bandwidth Analytics** | Live and past traffic, and speed tests inside your country and abroad |
| **Wi-Fi** | Your Wi-Fi names, with passwords stored encrypted |
| **CCTV & NVR** | Cameras, recording status, disk health and disk use |
| **Network Security** | The firewall rules your router reports |
| **Pi-hole** | Whether blocking and name lookups work, and the totals |
| **Alerts & Events** | What went wrong and when, with notifications on your phone |
| **Tools** | Ping, trace route, DNS lookup, website check and public IP, run from your home even when you are away |
| **Network Learning Lab** | 19 lessons and a simulator |

## How it works

```mermaid
flowchart LR
  subgraph Home network
    R[MikroTik routers and switch] --- A[HomeNOC agent on a PC or Raspberry Pi]
    S[Ruijie switch and access points] --- A
    C[Cameras, recorder, other devices] --- A
    H[Pi-hole] --- A
  end
  A -- outbound HTTPS only --> B[(Supabase: database, sign-in, access rules)]
  A -. only when you press Run speed test .-> T[Cloudflare or Ookla speed test]
  A -. only when you start a tool .-> I[The address you enter, and Cloudflare]
  B --> W[HomeNOC app on Vercel]
  W --> P[Your phone and PC]
```

Nothing on your network is opened to the internet. Details: [docs/NETWORK-ARCHITECTURE.md](docs/NETWORK-ARCHITECTURE.md).

| Part | Built with |
| --- | --- |
| `web/` app | React, TypeScript, Vite, Tailwind CSS, Recharts, React Flow, installable as an app |
| `agent/` monitor | Node.js, TypeScript, RouterOS REST API, SNMP, Hikvision ISAPI, Pi-hole API, ping |
| `supabase/` backend | PostgreSQL, Supabase Auth, Row Level Security, Realtime for alerts |
| `tools/local-backend/` | A local stand-in for Supabase, for development and tests only |

## Set it up

Do these in order. You need [Node.js 22 or newer](https://nodejs.org) on the Windows PC.

1. [Create the database](docs/SUPABASE-SETUP.md)
2. [Publish the app](docs/DEPLOYMENT.md)
3. [Allow read-only access on the MikroTik devices](docs/MIKROTIK-SETUP.md)
4. [Turn on SNMP on the Ruijie devices](docs/RUIJIE-SETUP.md)
   and [connect a Hikvision recorder](docs/NVR-SETUP.md) or [a Pi-hole](docs/PIHOLE-SETUP.md) (optional)
5. [Install the agent on your PC](docs/AGENT-INSTALLATION.md), or [on a Raspberry Pi](docs/RASPBERRY-PI.md) to keep monitoring while the PC is off

Steps 3 and 4 can wait. Without them you still get online status, latency, packet loss, discovery and alerts.

### Put it on your phone

Open the published HTTPS address, sign in, then:

- **iPhone:** in Safari tap Share, Add to Home Screen, turn on Open as Web App if it is shown, then Add.
- **Android:** in Chrome open the menu, then Install app.

Start it from the new icon. It opens full screen without the address bar. If you added an older icon before, delete it first. On Android a plain `http://` address can only make a bookmark, so use the published address.

## Develop

```powershell
npm ci
npm run local-backend
```

In a second terminal, copy `web/.env.example` to `web/.env.local`, set the address to `http://127.0.0.1:54321` and the key to `local-development-key`, then:

```powershell
npm run dev
```

| Check | Command |
| --- | --- |
| Types | `npm run typecheck` |
| Code rules | `npm run lint` |
| Database, access rules, agent and app tests | `npm test` |
| Production build | `npm run build` |

The tests run the real migrations and access rules in a local PostgreSQL engine, and the agent tests use simulated devices.

## Security

- Keep this repository **private** if you can. The starter inventory holds private IP addresses and device models of a real home.
- Router, SNMP, recorder and Pi-hole passwords live only in the agent's `.env` file, on your PC and on the Raspberry Pi if you use one. They are never uploaded.
- Use a separate read-only RouterOS user, limited to the agent's address. Never give the agent an admin login.
- The app and the agent use only the Supabase **publishable** key. Never put a secret or service_role key in either.
- After creating your own account, turn off new sign-ups in Supabase.
- Do not forward router, SNMP or camera ports to the internet. HomeNOC does not need it.

## Problems

| You see | Do this |
| --- | --- |
| Monitoring Agent Offline | Check that the PC or Raspberry Pi is on. On a PC, run `agent\start.bat` and read `agent\data\logs\agent.log`. On a Raspberry Pi, see [its guide](docs/RASPBERRY-PI.md) |
| Tools asks you to update the agent | Install the newest agent again: [PC](docs/AGENT-INSTALLATION.md) or [Raspberry Pi](docs/RASPBERRY-PI.md) |
| CPU or traffic is Not available | Read the reason beside it. Usually the device is missing from `ROUTEROS_HOSTS` or the login is wrong |
| A device is offline but works | Some devices ignore ping. Switch off monitoring for it in its Edit tab |
| Too many new devices | Phones change their MAC address for privacy. Turn that off for your home Wi-Fi, or mark them as known |
| The app shows the setup page | The two `VITE_` values were missing when the app was built. Add them in Vercel and redeploy |
| Everything stopped after a quiet week | A free Supabase project can pause. Open the Supabase dashboard and resume it |
| The home screen icon opens a browser page | Delete the icon and add it again from the HTTPS address |

## Limits

- An interface counter shows the total through a port. HomeNOC does not claim to know how much one device used unless it is alone on that port.
- There are two speed tests, because many providers sell more speed inside the country than abroad. **Local speed** goes to a server near you through Speedtest CLI by Ookla, which you set up once on the PC ([guide](docs/AGENT-INSTALLATION.md)) or the Raspberry Pi ([guide](docs/RASPBERRY-PI.md)); Ookla's licence allows personal, non-commercial use. **International speed** goes to Cloudflare's nearest server, which can be in another country. Both run on the computer with the agent, so a slow network port or Wi-Fi there limits the result. The international test uses about 70 MB on a 35 Mbps line and up to 600 MB on a very fast one. Cloudflare limits how much one address may test in an hour; the app says how long to wait. International results above about 300 Mbps have not been checked and may read low.
- **Tools** (ping, trace route, DNS lookup, website check, public IP) run on the computer with the agent, never on your phone, so they show your home connection wherever you are. They need agent 1.7 or newer. You can run 60 an hour, and results are deleted after 7 days. A DNS lookup also asks Cloudflare for the name, to compare; names that exist only at home, such as `nvr.lan`, are not sent. A device that ignores pings can look dead in a ping or trace while it works.
- Notifications go to phones and browsers that turned them on under **Settings**. An iPhone needs iOS 16.4 or newer and the app on its Home Screen. Delivery depends on Apple, Google, Mozilla or Microsoft and can take a minute or two.
- **Wi-Fi** keeps names and passwords that you type in yourself. They are stored encrypted in Supabase Vault, and only your account can show them. HomeNOC does not read them from, or change them on, your access points.
- Camera video, Telegram messages and changing router settings are not part of this version.
- What a Ruijie device reports depends on its firmware.
