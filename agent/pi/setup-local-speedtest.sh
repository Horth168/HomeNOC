#!/bin/bash
# Sets up the local speed test. It downloads Speedtest CLI from Ookla, and you accept Ookla's licence yourself.
# Run it with: sudo bash /opt/homenoc-agent/setup-local-speedtest.sh
set -euo pipefail
VERSION=1.3.0
SHA_arm64=ef97c6f3c3717744e71ea986452599251c2f66105b84186fe7a364ebcb2279a6
SHA_armhf=bc184230c0597b5c6c29c92d8087f517064697ee002d529143d6a65ed6fb373c
APP=/opt/homenoc-agent STATE=/var/lib/homenoc-agent
TOOL=$APP/tools/speedtest READY=$STATE/data/speedtest-ready
die() { printf '\nSetup did not finish: %s\nThe local speed test stays off.\n' "$*" >&2; exit 1; }
# The agent's account runs the tool, never root, and the tool keeps the answer to its licence question in HOME.
as_agent() { runuser -u homenoc -- env HOME="$STATE" "$@"; }

[ "$(id -u)" = 0 ] || die 'run it with sudo.'
[ -f "$APP/app/dist/index.js" ] && id homenoc >/dev/null 2>&1 || die 'the HomeNOC agent is not installed here. Run send-to-pi.bat on the PC first.'
ARCH=$(dpkg --print-architecture 2>/dev/null || true)
case "$ARCH" in
  arm64) FILE=aarch64 SHA=$SHA_arm64 ;;
  armhf) FILE=armhf SHA=$SHA_armhf ;;
  *) die "this system is \"${ARCH:-unknown}\"; only Raspberry Pi OS (arm64 or armhf) is supported." ;;
esac
cat <<'T'

HomeNOC local speed test setup
------------------------------
This uses Speedtest CLI by Ookla. It is free for personal, non-commercial use.
Read the terms first: https://www.speedtest.net/about/eula

T
cd "$STATE"
as_agent rm -f "$READY"
trap 'rm -rf "$APP/tools.new"' EXIT
trap 'exit 1' HUP INT TERM
rm -rf "$APP/tools.new"; mkdir "$APP/tools.new"
echo 'Downloading from install.speedtest.net...'
curl -fL --proto =https --retry 3 --progress-bar -o "$APP/tools.new/ookla.tgz" "https://install.speedtest.net/app/cli/ookla-speedtest-$VERSION-linux-$FILE.tgz" || die 'the tool could not be downloaded.'
echo "$SHA  $APP/tools.new/ookla.tgz" | sha256sum -c --quiet - || die 'the download is not the expected file, so it was not started.'
tar -xzf "$APP/tools.new/ookla.tgz" -C "$APP/tools.new" --no-same-owner speedtest
mkdir -p "$APP/tools"; chmod 755 "$APP/tools"
install -o root -g root -m 755 "$APP/tools.new/speedtest" "$TOOL"
echo
echo "The tool now asks you to accept Ookla's licence. If you agree, type YES and press Enter."
echo 'It then runs one test, which can use several hundred MB.'
echo
# Started the same way as the agent starts it, so a problem shows up here.
as_agent setpriv --inh-caps=-all --ambient-caps=-all -- "$TOOL" || die 'the tool was stopped, or its test failed. You can run this again.'
as_agent touch "$READY"
printf '\nDone. You can now run the local speed test in HomeNOC.\n'
