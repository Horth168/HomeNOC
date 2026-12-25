# Architecture

## Why there are three parts

A website cannot reach `192.168.x.x`. Those addresses exist only inside your home. So an agent on your PC does the measuring and sends results out, and the app only reads the database.

| Part | Runs on | Talks to |
| --- | --- | --- |
| Agent | Your Windows PC | Your devices, and Supabase over outbound HTTPS. Cloudflare's or Ookla's speed test, only when you start one |
| Database | Supabase | The agent and signed-in users, under access rules |
| App | Vercel and your browser | Supabase only |

## Starter layout

```mermaid
flowchart TD
  ISP[Internet provider] -.-> ONU[ISP ONU]
  ONU -.-> R[MAIN-ROUTER]
  R -.-> L2[CORE-SWITCH]
  R -.-> RR[ROOM-ROUTER]
  R -.-> P[POE-SWITCH]
  P -.-> AP[Two access points]
  P -.-> CAM[Cameras and recorder]
```

Every line starts as **Suggested, not confirmed**, because the cabling was not known. Open Network Topology, select a line, and confirm it or change its ports. The agent can suggest a link when a switch port has exactly one known neighbour.

The ONU is listed but not monitored. HomeNOC does not assume that it answers.

## What is measured, and how

| Data | Source | Needs |
| --- | --- | --- |
| Online, latency, packet loss | Ping | Nothing |
| Internet status | Ping to public addresses, default 1.1.1.1 and 8.8.8.8 | Nothing |
| International speed: download, upload, latency | Data exchanged with `speed.cloudflare.com` for about 20 seconds, when you press the button | Agent 1.1 or newer |
| Local speed: download, upload, latency | Speedtest CLI by Ookla, to a server near you, when you press the button | The setup run once: `setup-local-speedtest.bat` on a PC (agent 1.2), or `setup-local-speedtest.sh` on a Raspberry Pi (agent 1.3) |
| Ping, trace route | The system's `ping`, to the one address you enter. A trace limits how many routers each ping may pass | Agent 1.7 or newer |
| DNS lookup | Your Pi-hole or home DNS, and `1.1.1.1` to compare | Agent 1.7 or newer |
| Website check | One request for the front page. Its content is not read | Agent 1.7 or newer |
| Public IP | `1.1.1.1/cdn-cgi/trace`, when you press the button | Agent 1.7 or newer |
| New devices, MAC, hostname, maker | Ping sweep, Windows ARP table, DNS, maker list | A private range you entered |
| CPU, memory, ports, DHCP, firewall counters | RouterOS REST API, read requests only | Read-only login |
| Ruijie CPU, memory, ports, PoE | SNMP | SNMP turned on |

Traffic is the change in a byte counter divided by the time between two readings. After a restart or a counter reset the first reading is skipped, so no false peak appears.

The international test ignores the first two seconds, while the line gets up to speed. Upload counts only data that the test server confirmed. Cloudflare sees your public address, as any website does. HomeNOC does not store it.

Ookla's tool sends your public address and the result to Ookla, as its app does. HomeNOC keeps only the figures and the name of the test server.

## When something is missing

- **Stale data:** the last value is older than expected. It is shown as old, never as live.
- **Not available:** the device did not give the value. The reason is shown.
- **Internet outage:** the agent keeps readings on disk and sends them later. Each batch has its own number, so nothing is stored twice.

## Space

Detailed readings are kept for 3 days and hourly averages for 180 days by default. Clean-up runs every hour. You can change both in Settings.
