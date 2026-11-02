#!/bin/bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT
FAKE_HOME="$SANDBOX/home"
APP_SUPPORT="$FAKE_HOME/Library/Application Support"
BIN="$SANDBOX/bin"
FAILED=0

fake_browser () {
  mkdir -p "$APP_SUPPORT/$1/$2"
  touch "$APP_SUPPORT/$1/Local State" "$APP_SUPPORT/$1/$2/Secure Preferences"
}

check () {
  local label="$1" folder="$2" wanted="$3" found=no
  [ -f "$APP_SUPPORT/$folder/NativeMessagingHosts/dev.margin.host.json" ] && found=yes
  if [ "$found" = "$wanted" ]; then
    echo "PASS $label"
  else
    echo "FAIL $label: manifest in $folder is $found, wanted $wanted"
    FAILED=1
  fi
}

mkdir -p "$BIN" "$APP_SUPPORT/Google/Chrome" "$APP_SUPPORT/Slack/Default"
printf '#!/bin/bash\n' > "$BIN/node"
chmod +x "$BIN/node"
touch "$APP_SUPPORT/Slack/Local State"
fake_browser "com.ardia.browser/Chromium" "Profile p-1"
fake_browser "Dia/User Data" "Default"
fake_browser "net.imput.helium" "Default"

env -i HOME="$FAKE_HOME" PATH="$BIN:/usr/bin:/bin" bash "$REPO_DIR/native-host/install.sh" > /dev/null 2>&1

check "a known browser folder gets a manifest before any profile exists" "Google/Chrome" yes
check "an unlisted browser two levels deep is found by its profile" "com.ardia.browser/Chromium" yes
check "an unlisted browser under User Data is found" "Dia/User Data" yes
check "an unlisted browser one level deep is found" "net.imput.helium" yes
check "an Electron app without a browser profile is skipped" "Slack" no

exit "$FAILED"
