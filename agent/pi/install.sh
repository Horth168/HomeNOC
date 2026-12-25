#!/bin/bash
# Installs or updates the HomeNOC agent on a Raspberry Pi. It installs no system packages, opens no port and
# does not touch DNS or any other service. Remove it with: sudo bash /opt/homenoc-agent/uninstall.sh
set -euo pipefail
NODE=v22.24.0
SHA_arm64=c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85
SHA_armhf=3346a150f211a3213997c5c7343d025fb530323974a9e12c904cbf15d57e5d2e
APP=/opt/homenoc-agent STATE=/var/lib/homenoc-agent UNIT=/etc/systemd/system/homenoc-agent.service
HERE=$(cd "$(dirname "$0")" && pwd)
say() { printf '\n%s\n' "$*"; }
die() { printf '\nSetup stopped: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die 'run it with sudo.'
WAS=$(systemctl is-active homenoc-agent 2>/dev/null || true)
# However this ends, no copy of the passwords stays behind and an agent that was running runs again.
finish() {
  local rc=$?
  rm -rf "$APP/node.new" "$APP/node.tar.gz" "$APP/app.new" "$HERE/.env" "$HERE/.env.pi" "$HERE/certs"
  if [ "$rc" != 0 ] && [ "$WAS" = active ]; then systemctl start homenoc-agent || true; fi
}
trap finish EXIT
trap 'exit 1' HUP INT TERM
for c in systemctl curl tar sha256sum ping ip runuser setpriv useradd; do command -v "$c" >/dev/null || die "the command \"$c\" is missing on this system."; done
[ -f "$HERE/app/dist/index.js" ] || die 'the app folder is missing. Run send-to-pi.bat on the PC again.'
[ -f "$HERE/.env" ] || [ -f "$STATE/.env" ] || die 'the settings (.env) are missing. Run send-to-pi.bat on the PC again.'
ARCH=$(dpkg --print-architecture 2>/dev/null || true)
case "$ARCH" in
  arm64) FILE=node-$NODE-linux-arm64 SHA=$SHA_arm64 ;;
  armhf) [ "$(uname -m)" != armv6l ] || die 'this Raspberry Pi is too old for Node.js 22.'; FILE=node-$NODE-linux-armv7l SHA=$SHA_armhf ;;
  *) die "this system is \"${ARCH:-unknown}\"; only Raspberry Pi OS (arm64 or armhf) is supported." ;;
esac
[ "$(df --output=avail -m /opt | tail -1)" -ge 500 ] || die 'less than 500 MB is free on the SD card.'

say '[1/5] Node.js, for this agent only'
mkdir -p "$APP"
if [ "$("$APP/node/bin/node" -v 2>/dev/null || true)" != "$NODE" ]; then
  rm -rf "$APP/node.new"; mkdir "$APP/node.new"
  curl -fL --proto =https --retry 3 --progress-bar -o "$APP/node.tar.gz" "https://nodejs.org/dist/$NODE/$FILE.tar.gz" || die 'Node.js could not be downloaded.'
  echo "$SHA  $APP/node.tar.gz" | sha256sum -c --quiet - || die 'the Node.js download does not match its published fingerprint.'
  tar -xzf "$APP/node.tar.gz" -C "$APP/node.new" --strip-components=1 --no-same-owner
  "$APP/node.new/bin/node" -v >/dev/null || die 'Node.js does not run on this system.'
  NEW_NODE=1
fi

say '[2/5] The agent'
rm -rf "$APP/app.new"; cp -r "$HERE/app" "$APP/app.new"
if [ -f "$UNIT" ]; then systemctl stop homenoc-agent || true; fi
if [ "${NEW_NODE:-}" ]; then rm -rf "$APP/node"; mv "$APP/node.new" "$APP/node"; fi
rm -rf "$APP/app"; mv "$APP/app.new" "$APP/app"
install -m 755 "$HERE/uninstall.sh" "$HERE/setup-local-speedtest.sh" "$APP/"
chown -R root:root "$APP"; chmod -R u=rwX,go=rX "$APP"
id homenoc >/dev/null 2>&1 || useradd --system --user-group --home-dir "$STATE" --no-create-home --shell /usr/sbin/nologin homenoc

say '[3/5] Settings'
# The agent's own account can write here, so a link it left must not lead root to another file.
if [ -L "$STATE" ]; then die "$STATE is a link."; fi
if [ -d "$STATE" ]; then find "$STATE" -type l -delete; fi
mkdir -p "$STATE/data" "$STATE/certs"
if [ -f "$HERE/.env" ]; then
  # A folder set for the PC does not exist here, and the app should show which computer this is.
  (umask 077; { tr -d '\r' < "$HERE/.env" | grep -vE '^(AGENT_NAME|HOMENOC_DATA_DIR)=' || true; echo 'AGENT_NAME=Raspberry Pi'; } | sed '/^ROUTEROS_CA_FILE/s/\\/\//g' > "$HERE/.env.pi")
  install -o homenoc -g homenoc -m 600 "$HERE/.env.pi" "$STATE/.env"
fi
if [ -d "$HERE/certs" ]; then cp -r "$HERE/certs/." "$STATE/certs/"; fi
chown -R homenoc:homenoc "$STATE"; chmod -R u=rwX,go= "$STATE"
agent() { runuser -u homenoc -- env HOMENOC_AGENT_ROOT="$STATE" "$APP/node/bin/node" "$APP/app/dist/index.js" "$@"; }
echo 'Testing your devices from this Raspberry Pi:'
(cd "$STATE" && agent check) || true

say '[4/5] Pairing'
if [ -f "$STATE/data/identity.json" ]; then echo 'This Raspberry Pi is already paired.'
else
  for try in 1 2 3; do
    if (cd "$STATE" && agent pair); then break; fi
    [ "$try" -lt 3 ] || die 'pairing did not work. Create a new code in the app and run send-to-pi.bat again.'
  done
fi

say '[5/5] Automatic start'
install -m 644 "$HERE/homenoc-agent.service" "$UNIT"
systemctl daemon-reload
systemctl enable --quiet homenoc-agent
systemctl restart homenoc-agent
sleep 5
systemctl is-active --quiet homenoc-agent || { journalctl -u homenoc-agent -n 15 --no-pager; tail -n 5 "$STATE/data/logs/agent.log" 2>/dev/null || true; die 'the agent did not stay running. The lines above say why. If it was revoked in the app, run: sudo rm /var/lib/homenoc-agent/data/identity.json and install again with a new code.'; }
say 'Done. The agent is running and starts by itself when the Raspberry Pi starts.'
{ [ -x "$APP/tools/speedtest" ] && [ -f "$STATE/data/speedtest-ready" ]; } || echo 'To use the local speed test, run once: sudo bash /opt/homenoc-agent/setup-local-speedtest.sh'
echo 'Log: sudo tail -f /var/lib/homenoc-agent/data/logs/agent.log'
