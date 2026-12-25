#!/bin/bash
# Removes the HomeNOC agent and nothing else.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo 'Run it with sudo.' >&2; exit 1; }
systemctl disable --now homenoc-agent 2>/dev/null || true
rm -f /etc/systemd/system/homenoc-agent.service
systemctl daemon-reload
read -r -p "Also delete the agent's settings, passwords, pairing and unsent data? (y/N) " answer || answer=
if [ "$answer" = y ] || [ "$answer" = Y ]; then
  rm -rf /var/lib/homenoc-agent
  if id homenoc >/dev/null 2>&1; then userdel homenoc; fi
  echo 'Deleted. Remove the agent in the app too: Monitoring Agent, Revoke.'
else echo 'Settings kept in /var/lib/homenoc-agent.'; fi
rm -rf /opt/homenoc-agent
echo 'The HomeNOC agent is removed.'
