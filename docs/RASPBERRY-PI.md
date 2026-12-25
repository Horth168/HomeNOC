# Run the agent on a Raspberry Pi

A Raspberry Pi can stay on all day, so HomeNOC keeps monitoring while your PC is off.

You need a Raspberry Pi 4 or newer with Raspberry Pi OS 12 (Bookworm), its user name and password, and SSH turned on. Set up the agent on your PC first ([AGENT-INSTALLATION.md](AGENT-INSTALLATION.md)), because its settings are copied from there.

The agent runs beside other programs such as Pi-hole. It installs no system packages, opens no port and does not change DNS. It has its own copy of Node.js, a low priority and a memory limit.

> `192.168.88.30` below is the PC and `192.168.88.43` the Raspberry Pi. Replace them if yours are different, and give the Raspberry Pi a static DHCP lease.

## 1. Let the routers accept the Raspberry Pi

The read-only login works only from the addresses you allow. Run this in the Winbox terminal of **each** MikroTik device:

```routeros
/user set homenoc address=192.168.88.30/32,192.168.88.43/32
/ip service set www-ssl address=192.168.88.30/32,192.168.88.43/32
```

## 2. Create a pairing code

In the app open **Monitoring Agent** and choose **Create pairing code**. It is valid for 15 minutes.

## 3. Install

On the PC:

```powershell
& ".\agent\send-to-pi.bat"
```

1. Press Enter to accept the address, then type the Raspberry Pi user name.
2. Type `yes` if ssh asks whether to trust the Raspberry Pi, then its password. Nothing appears while you type.
3. Type the password again when asked, and the pairing code.

## 4. Stop the agent on the PC

Wait until **Raspberry Pi** is online in the app and its device access list says **Reading details**. Then stop the PC's agent and its automatic start:

```powershell
& ".\agent\uninstall.bat"
```

Answer `N` to keep the PC's settings. Then revoke the PC's agent in the app, or you will get an alert that it is offline.

Do not keep both running: every reading would be stored twice, and you would get an offline alert each time the PC is off.

## 5. Set up the local speed test (optional)

It uses Speedtest CLI by Ookla, which has its own licence. Read it at <https://www.speedtest.net/about/eula>, then run this on the Raspberry Pi:

```bash
sudo bash /opt/homenoc-agent/setup-local-speedtest.sh
```

It downloads the tool from Ookla, checks that it is the expected file, and starts it as the agent's own account. If you agree with the licence, type `YES`. It runs one test, and after that **Test local speed** works in the app.

The server number in `LOCAL_SPEED_SERVER` is copied from the PC's `.env`. [How to choose one](AGENT-INSTALLATION.md#set-up-the-local-speed-test)

## Everyday commands

Run these on the Raspberry Pi:

| Command | What it does |
| --- | --- |
| `systemctl status homenoc-agent` | Shows whether it runs |
| `sudo tail -f /var/lib/homenoc-agent/data/logs/agent.log` | Shows what it is doing |
| `sudo systemctl restart homenoc-agent` | Restarts it |
| `sudo bash /opt/homenoc-agent/uninstall.sh` | Removes it |
| `sudo bash /opt/homenoc-agent/setup-local-speedtest.sh` | Sets up the local speed test |

To update the agent or its settings, change them on the PC and run `send-to-pi.bat` again. The pairing is kept.

## Problems

| What you see | What to do |
| --- | --- |
| `Connection refused` from ssh | Turn on SSH: `sudo raspi-config`, Interface Options, SSH |
| `Permission denied` | The user name or password of the Raspberry Pi is wrong |
| `FAIL ... timeout` or `rejected` for a router | Repeat step 1 on that router |
| The agent stops after you revoked it | Run `sudo rm /var/lib/homenoc-agent/data/identity.json`, then install again with a new code |
| `REMOTE HOST IDENTIFICATION HAS CHANGED` | Expected only if you reinstalled the Raspberry Pi. Otherwise stop and find out why |
