# Install the monitoring agent on Windows

The agent runs quietly in the background and starts when you sign in to Windows. Monitoring stops while the PC is off or asleep, so in Windows power settings set **Sleep** to **Never** while plugged in if you want full history.

## Before you start

- Install [Node.js 22 or newer](https://nodejs.org), the LTS version.
- Have your Supabase project URL and publishable key ready.
- Create your account and network in the app.

## Install

1. On GitHub choose **Code, Download ZIP** and unpack it to a permanent place, such as `C:\HomeNOC`.
2. In the app open **Monitoring Agent** and create a pairing code. It works once and for a short time.
3. Open the `agent` folder and double-click `install.bat`.
4. Notepad opens. Fill in at least these two lines, save, and close it:

   ```ini
   SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

5. The installer tests your devices and asks for the pairing code. Enter it.

The agent starts. Within about a minute the app shows live values.

## Daily use

| File | What it does |
| --- | --- |
| `start.bat` | Starts the agent |
| `stop.bat` | Stops it after the current check |
| `install.bat` | Also updates it. Your settings and pairing stay |
| `uninstall.bat` | Removes the automatic start and asks before deleting settings |

Settings are in `agent\.env`. After a change run `stop.bat`, then `start.bat`. Check intervals and scan ranges are in the app under Settings.

To test your internet speed, open **Bandwidth Analytics** in the app and press **Test local speed** or **Test international speed**. You can do this from your phone, but the test runs on this PC. For the truest number, connect the PC by cable.

### Set up the local speed test

The local test uses Speedtest CLI by Ookla, which has its own licence. Read it at <https://www.speedtest.net/about/eula>, then double-click `setup-local-speedtest.bat`. It downloads the tool from Ookla, checks that it is the expected file, and starts it. If you agree with the licence, type `YES`. It runs one test, and after that the button in the app works.

Choose one server, because a provider can be fast to some servers and slow to others in the same city. Run `tools\speedtest.exe --servers` in the `agent` folder, put the number of your own provider's server in `agent\.env` as `LOCAL_SPEED_SERVER=`, and restart the agent. Without it, Ookla picks a server each time and results jump around.

## Automatic start

`install.bat` puts a **HomeNOC Agent** shortcut in your Startup folder. To see it, press Windows+R and enter `shell:startup`. The agent starts after you sign in, not at the lock screen.

## Problems

| You see | Do this |
| --- | --- |
| Node.js was not found | Install it, then open a new window and try again |
| The code is refused | Codes are used up after one try or expire. Create a new one |
| A device is refused in the test | See [MIKROTIK-SETUP.md](MIKROTIK-SETUP.md) or [RUIJIE-SETUP.md](RUIJIE-SETUP.md) |
| Windows asks about network access | Allow private networks |
| Something else | Read `agent\data\logs\agent.log`. Passwords are never written there |

Lost PC? Open **Monitoring Agent** in the app and revoke it. Then change the RouterOS and SNMP passwords.
