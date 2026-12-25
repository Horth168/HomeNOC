# Pi-hole monitoring

HomeNOC shows whether the Pi-hole answers, whether blocking is on, and how much it blocks. It reads totals only: which websites were visited, and by whom, never leaves the Pi-hole. It changes nothing.

Needs Pi-hole version 6. Checked against Core 6.4.2, FTL 6.6.2 and Web 6.5.1.

## Make an app password

An app password lets HomeNOC read the Pi-hole without its real password, and cannot change settings unless you allow that yourself.

1. Open the Pi-hole page and go to **Settings > Web interface / API**.
2. Click **Basic** at the top right, so that it says **Expert**.
3. Choose **Configure app password** and copy the password it shows. It is shown only once.
4. Choose **Enable new app password**. This signs you out of the Pi-hole page.

## Tell the agent

Run this in the HomeNOC folder and paste the password with a right-click. Nothing appears on screen:

```powershell
powershell -ExecutionPolicy Bypass -File agent\set-pihole-password.ps1
```

It uses the address already in `.env`, or asks for one. For another add `-PiholeHost 192.168.1.5` at the end.

Then restart the agent. If it runs on a Raspberry Pi, run `agent\send-to-pi.bat` instead.

In the app open the device that runs Pi-hole, choose **Edit**, set **Read details with** to **Pi-hole**, and save.

## Alerts

| Alert | When |
| --- | --- |
| Ad and scam blocking is off | Blocking is off in 10 checks in a row, so a short pause stays quiet |
| Pi-hole stops answering | Website names are not answered in 3 checks in a row |

If the agent runs on the same Raspberry Pi and the whole Pi stops, you get **Monitoring agent goes silent** instead.

## A website complains about an ad blocker, or does not work

1. Open the website and wait until the problem shows.
2. On the Pi-hole page open **Query Log**. Blocked addresses are red. Look at those from the same moment and the same device.
3. Choose **Allow** beside the one the website needs. For a site that detects ad blockers this is often `www.googletagmanager.com`, `pagead2.googlesyndication.com` or `securepubads.g.doubleclick.net`.
4. Close the browser completely, open it again and try the website.
5. Still not working? Allow the next one. Remove any that did not help under **Domains**.

Add single addresses under **Domains**, never under **Lists**: a list is a file with many addresses, and a website there only causes an error. An allowed address is allowed for every device. An ad blocker inside the browser has its own list, so switch it off for that website too.

## Good to know

- After a refused password the agent waits 10 minutes before trying again. Restart it after correcting the password.
- The Pi-hole page uses plain HTTP, so the app password is not encrypted on the way when the agent runs on another computer. Keep the Pi-hole inside your home network.
- HomeNOC reads totals only, but the app password itself can also open the Query Log, which shows visited websites. Keep it as safe as any other password, and give the Pi-hole a fixed address.
