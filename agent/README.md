# HomeNOC agent

Measures your network from a Windows PC and sends the results to your Supabase project over outbound HTTPS. It opens no port and changes nothing on your devices.

Beginner guide: [docs/AGENT-INSTALLATION.md](../docs/AGENT-INSTALLATION.md). It also runs on a Raspberry Pi: [docs/RASPBERRY-PI.md](../docs/RASPBERRY-PI.md)

## Commands

```powershell
node dist\index.js check
```

| Command | What it does |
| --- | --- |
| `check` | Tests the devices in `.env` and says what works |
| `pair CODE` | Connects this PC to your network with a one-time code |
| `run` | Monitors until stopped. `start.bat` does this in the background |
| `run --mock` | Sends simulated values. Works only with a demo network |

## Files on this PC

| Path | Contents |
| --- | --- |
| `.env` | Addresses and passwords. Only your Windows account can read it |
| `data\identity.json` | This agent's private token |
| `data\queue\` | Readings waiting for the internet to return |
| `data\logs\agent.log` | What happened. No passwords |

None of these belong in Git.

## Rules it follows

- RouterOS: a fixed list of read requests. Anything else is refused in the code.
- Passwords go only to the addresses in `ROUTEROS_HOSTS` and `SNMP_HOSTS`.
- Scans cover only the private ranges set in the app.
- Speed tests go only to `speed.cloudflare.com`, or through Ookla's tool once you have set it up. They run only when requested in the app, each kind at most once a minute, and 10 an hour in total.
- Real and simulated agents cannot share a network.
