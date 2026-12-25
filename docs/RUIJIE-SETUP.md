# Ruijie Reyee monitoring

HomeNOC checks these devices by ping at once. For more detail it uses SNMP, a standard read-only monitoring protocol. It does not sign in to the web page and uses no undocumented addresses.

| Device | Example address |
| --- | --- |
| PoE switch | 192.168.88.54 |
| Access point, named AP-2F | 192.168.88.45 |
| Access point, named AP-1F | 192.168.88.47 |

## Turn on SNMP

These steps were checked on a Reyee PoE switch with ReyeeOS 2. Names can differ in other versions.

1. Open the switch's web page, `https://192.168.88.54`, and choose **Network-Wide > Workspace** on the left.
2. Scroll down to the second **Network-Wide** heading and open **SNMP > Global Config**. Turn on **SNMP Service**, choose version **v3** only, set the port to **161**, and save.
3. Open **View/Group/Community/Client Access Control**. Under **SNMP v3 Group List** choose **Add**: name `homenoc`, security level *Auth & Privacy*, read-only view `all`, read & write view `none`, notification view `none`.
4. Under **SNMP v3 Client List** choose **Add**: user name `homenoc-reader`, group `homenoc`, the same security level, authentication **SHA**, encryption **AES**, and two different passwords.

Passwords have 8 to 31 characters from at least three of: uppercase, lowercase, digits, special characters. Spaces and question marks are not allowed.

The setting is network-wide: on the tested network it covered the switch and both access points at once.

## Tell the agent

In `agent\.env`, for v2c:

```ini
SNMP_HOSTS=192.168.88.54,192.168.88.45,192.168.88.47
SNMP_VERSION=2c
SNMP_COMMUNITY=your-read-only-community
```

For v3:

```ini
SNMP_HOSTS=192.168.88.54,192.168.88.45,192.168.88.47
SNMP_VERSION=3
SNMP_USER=homenoc-reader
SNMP_AUTH_KEY=your-auth-password
SNMP_PRIV_KEY=your-privacy-password
```

To have the two v3 passwords asked for and saved for you, run this from the `HomeNOC` folder instead of typing them into the file:

```powershell
powershell -ExecutionPolicy Bypass -File agent\set-snmp-passwords.ps1
```

Test, then restart the agent with `stop.bat` and `start.bat`. If it runs on a Raspberry Pi, run `send-to-pi.bat` instead:

```powershell
cd agent
node dist\index.js check
```

## What you can expect

| Data | Depends on |
| --- | --- |
| Uptime, ports, link speed, traffic, errors | Standard SNMP tables, on most devices |
| Neighbours | The device sharing its LLDP or bridge table |
| CPU, memory, PoE watts | The firmware offering the standard tables |
| Wi-Fi channel and width | Read from RAP access points that report them. Tested on Wi-Fi 6 models |
| Wi-Fi clients, SSID, signal | Not offered over SNMP, so shown as Not available |

SNMP v2c is not encrypted. Keep it inside your home network.
