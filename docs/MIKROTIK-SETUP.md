# MikroTik read-only access

HomeNOC reads the RouterOS REST API. It has a fixed list of read requests and cannot change a setting. The login you create below cannot either.

Repeat this on each device. The examples use `192.168.88.1`, `192.168.88.35` and `192.168.88.33`. REST needs RouterOS 7.1 or newer, so update older devices first. Work in Winbox, **New Terminal**.

> `192.168.88.30` below is the PC that runs the agent. Replace it if yours is different, and give that PC a static DHCP lease so the address does not change.

## 1. Create the read-only user

Choose a long password that you use nowhere else.

```routeros
/user group add name=homenoc policy=read,rest-api,api
/user add name=homenoc group=homenoc address=192.168.88.30/32 password="CHOOSE-A-LONG-PASSWORD"
```

## 2. Turn on the encrypted web service

Change the address to the device you are working on.

```routeros
/certificate add name=homenoc-ca common-name=homenoc-ca key-usage=key-cert-sign,crl-sign days-valid=3650
/certificate sign homenoc-ca
/certificate add name=homenoc-web common-name=192.168.88.1 subject-alt-name=IP:192.168.88.1 key-usage=digital-signature,key-encipherment,tls-server days-valid=3650
/certificate sign homenoc-web ca=homenoc-ca
/ip service set www-ssl certificate=homenoc-web address=192.168.88.30/32 disabled=no
/certificate export-certificate homenoc-ca file-name=homenoc-ca
```

Signing takes a few seconds. Wait for each command to finish.

If your firewall drops traffic to the router from the LAN, allow TCP 443 from the PC. Never allow it from the internet side.

## 3. Give the certificate to the agent

In Winbox open **Files** and drag `homenoc-ca.crt` to `agent\certs` on the PC. Rename it for each device, for example `main-router.crt`.

In `agent\.env`:

```ini
ROUTEROS_HOSTS=192.168.88.1,192.168.88.35,192.168.88.33
ROUTEROS_USERNAME=homenoc
ROUTEROS_PASSWORD=your-long-password
ROUTEROS_SCHEME=https
ROUTEROS_CA_FILE__192_168_88_1=certs/main-router.crt
ROUTEROS_CA_FILE__192_168_88_35=certs/core-switch.crt
ROUTEROS_CA_FILE__192_168_88_33=certs/room-router.crt
```

Different password on one device? Add `ROUTEROS_PASSWORD__192_168_88_33=...`

## 4. Test

```powershell
cd agent
node dist\index.js check
```

Then run `stop.bat` and `start.bat`.

| Message | Meaning |
| --- | --- |
| Login refused | Wrong name or password, or the user is limited to another address |
| Certificate problem | Wrong `.crt` file, or the certificate was made for another address |
| No connection or timeout | `www-ssl` is off, its allowed address is wrong, or the firewall blocks it |

If the router log shows `logged in ... via rest-api` followed by `login failure ... via api`, the password is right but the group lacks the `api` permission. Run `/user group set homenoc policy=read,rest-api,api`. Without `write`, the login still cannot change settings.

## Faster test without a certificate

`ROUTEROS_SCHEME=http` works with the normal `www` service, but the password then crosses your LAN unencrypted. Use it only to test, then switch to https and change the password.

## Good to know

- RouterOS may log each login by the agent. HomeNOC leaves its own logins out of the security page.
- Temperature and voltage appear only on models that have the sensors.
- Do not open the web service to the internet.

Reference: [RouterOS REST API](https://help.mikrotik.com/docs/spaces/ROS/pages/47579162/REST+API)
