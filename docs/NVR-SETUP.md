# Hikvision recorder (NVR) monitoring

HomeNOC checks the recorder by ping at once. With a view-only user it also reads the disk status, which cameras are being recorded, uptime and memory. It uses ISAPI, Hikvision's own interface, and only reads. It never opens video.

Checked on a Hikvision K2-series recorder. Names can differ on other models.

## Make a view-only user

1. Open the recorder's web page and sign in as admin.
2. Go to **Configuration > System > User Management** and choose **Add**.
3. User name `homenoc`, level **Guest**, and a password of 8 to 16 characters that you use nowhere else.
4. Under the permissions tick only **Remote: Log Search / Interrogate Working Status**. Save.

## Tell the agent

Run this in the HomeNOC folder. It asks for the password without showing it:

```powershell
powershell -ExecutionPolicy Bypass -File agent\set-nvr-password.ps1
```

It uses the address already in `.env`, or asks for one, and the user `homenoc`. For others add `-NvrHost 192.168.1.50 -NvrUser name` at the end.

Then restart the agent. If it runs on a Raspberry Pi, run `agent\send-to-pi.bat` instead.

In the app open the recorder, choose **Edit**, set **Read details with** to **Hikvision recorder**, and save.

## Alerts

| Alert | When |
| --- | --- |
| Recorder disk problem | A disk reports an error, or no disk is found, in 2 checks in a row |
| Camera not being recorded | A camera is not recording in 3 checks in a row |

If your cameras record only on motion or at set times, turn off **Camera not being recorded** in **Alerts > Alert rules**.

## Good to know

- After one refused login the agent waits an hour before trying again, so that the recorder does not lock the account. Restart the agent after correcting the password.
- The login uses digest authentication: the password itself is not sent, but the rest of the traffic is not encrypted. Keep the recorder inside your home network.
- CPU load and temperature are not reported by this recorder and show as not available.
