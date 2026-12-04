#!/bin/bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT
FAKE_HOME="$SANDBOX/home"
NVM_DIR_FAKE="$FAKE_HOME/.nvm/versions/node"
INSTALLED_BIN="$SANDBOX/installed/bin"
BREW_BIN="$SANDBOX/brew/bin"
LOCAL_BIN="$SANDBOX/local/bin"
PATH_BIN="$SANDBOX/path/bin"
WRAPPER="$FAKE_HOME/Library/Application Support/Margin/margin-host"
FAILED=0

fake_tool () {
  mkdir -p "$1"
  printf '#!/bin/bash\necho "ran=$0 codex=$MARGIN_CODEX_BIN args=$*"\n' > "$1/$2"
  chmod +x "$1/$2"
}

fake_nvm () {
  fake_tool "$NVM_DIR_FAKE/$1/bin" node
  fake_tool "$NVM_DIR_FAKE/$1/bin" codex
}

expect () {
  local label="$1" wanted="$2" output
  output="$(env -i HOME="$FAKE_HOME" PATH="$PATH_BIN:/usr/bin:/bin" "$WRAPPER" 2>&1 || true)"
  if [[ "$output" == *"$wanted"* ]]; then
    echo "PASS $label"
  else
    echo "FAIL $label: wanted '$wanted', got '$output'"
    FAILED=1
  fi
}

mkdir -p "$FAKE_HOME/Library/Application Support/Google/Chrome"
fake_tool "$INSTALLED_BIN" node
fake_tool "$INSTALLED_BIN" codex
env -i HOME="$FAKE_HOME" PATH="$INSTALLED_BIN:/usr/bin:/bin" bash "$REPO_DIR/native-host/install.sh" > /dev/null 2>&1
sed -i.bak -e "s|/opt/homebrew/bin|$BREW_BIN|" -e "s|/usr/local/bin|$LOCAL_BIN|" "$WRAPPER"
rm -f "$WRAPPER.bak"

for version in v9.11.2 v24 v24.3.0 v24.22.1; do
  fake_nvm "$version"
done
expect "newest nvm version wins over v9, v24 and v24.3.0" "ran=$NVM_DIR_FAKE/v24.22.1/bin/node"
expect "codex comes from the same newest nvm version" "codex=$NVM_DIR_FAKE/v24.22.1/bin/codex"
expect "the host script is passed to node" "native-host/host.mjs"

rm -rf "$NVM_DIR_FAKE/v24.22.1"
expect "second newest wins once the newest is removed" "ran=$NVM_DIR_FAKE/v24.3.0/bin/node"
rm -rf "$NVM_DIR_FAKE/v24.3.0"
expect "v24 beats v9 numerically, not alphabetically" "ran=$NVM_DIR_FAKE/v24/bin/node"
rm -rf "$NVM_DIR_FAKE/v24"
expect "v9 is used when it is the only nvm version" "ran=$NVM_DIR_FAKE/v9.11.2/bin/node"
rm -f "$NVM_DIR_FAKE/v9.11.2/bin/codex" "$INSTALLED_BIN/codex"
fake_tool "$FAKE_HOME/.local/bin" codex
expect "codex from the standalone installer in ~/.local/bin is found when nvm has none" "codex=$FAKE_HOME/.local/bin/codex"
rm -rf "$FAKE_HOME/.local"
fake_tool "$INSTALLED_BIN" codex

rm -rf "$FAKE_HOME/.nvm"
fake_tool "$BREW_BIN" node
fake_tool "$LOCAL_BIN" node
fake_tool "$PATH_BIN" node
expect "homebrew beats /usr/local and PATH when nvm is gone" "ran=$BREW_BIN/node"
rm -rf "$BREW_BIN"
expect "/usr/local beats PATH" "ran=$LOCAL_BIN/node"
rm -rf "$LOCAL_BIN"
expect "PATH is used when no fixed folder has node" "ran=$PATH_BIN/node"
rm -rf "$PATH_BIN"
expect "install-time node is the last fallback" "ran=$INSTALLED_BIN/node"
expect "install-time codex is the last fallback" "codex=$INSTALLED_BIN/codex"
rm -rf "$INSTALLED_BIN"
expect "a missing node names install.sh on stderr" "rerun native-host/install.sh"

exit "$FAILED"
