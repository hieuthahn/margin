#!/bin/bash
set -euo pipefail

HOST_NAME="dev.margin.host"
LEGACY_HOST_NAME="dev.crest_ai_sidebar.host"
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# One extension ID per line: the pinned unpacked build, plus the Chrome Web Store ID once it exists.
ALLOWED_ORIGINS="$(grep -Eo '^[a-p]{32}' "$REPO_DIR/native-host/extension-id.txt" | sed 's|.*|"chrome-extension://&/"|' | paste -sd, - | sed 's/,/, /g')"
# Firefox names an extension by its gecko ID, the line with an @.
FIREFOX_IDS="$(grep -Eo '^[^[:space:]]+@[^[:space:]]+' "$REPO_DIR/native-host/extension-id.txt" | sed 's|.*|"&"|' | paste -sd, - | sed 's/,/, /g' || true)"
NODE_BIN="$(command -v node)"
CLAUDE_BIN="${MARGIN_CLAUDE_BIN:-$HOME/.local/bin/claude}"
CODEX_BIN="${MARGIN_CODEX_BIN:-$(command -v codex || true)}"
SUPPORT_DIR="$HOME/Library/Application Support/Margin"
WRAPPER="$SUPPORT_DIR/margin-host"
APP_SUPPORT="$HOME/Library/Application Support"
BROWSER_DIRS=(
  "Crest/Chromium"
  "Google/Chrome"
  "Google/Chrome Beta"
  "Google/Chrome Dev"
  "Google/Chrome Canary"
  "Chromium"
  "Microsoft Edge"
  "Microsoft Edge Beta"
  "Microsoft Edge Dev"
  "BraveSoftware/Brave-Browser"
  "Vivaldi"
  "Arc/User Data"
)
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

if [ ! -x "$CLAUDE_BIN" ] && [ -z "$CODEX_BIN" ]; then
  echo "Found neither Claude Code at $CLAUDE_BIN nor Codex on PATH, so only browser tools for API providers will work. Set MARGIN_CLAUDE_BIN or MARGIN_CODEX_BIN and rerun to add them." >&2
fi
[ -x "$CLAUDE_BIN" ] || CLAUDE_BIN=""

TARGETS=()
for dir in "${BROWSER_DIRS[@]}"; do
  if [ -d "$APP_SUPPORT/$dir" ]; then
    TARGETS+=("$APP_SUPPORT/$dir/NativeMessagingHosts")
  fi
done
FIREFOX_TARGET=""
if [ -d "$APP_SUPPORT/Firefox" ] && [ -n "$FIREFOX_IDS" ]; then
  FIREFOX_TARGET="$APP_SUPPORT/Mozilla/NativeMessagingHosts"
fi
if [ ${#TARGETS[@]} -eq 0 ] && [ -z "$FIREFOX_TARGET" ]; then
  echo "Found no Chromium browser data folder under $APP_SUPPORT." >&2
  exit 1
fi
if [ "$DRY_RUN" = 1 ]; then
  echo "Would install into:"
  [ ${#TARGETS[@]} -eq 0 ] || printf '  %s\n' "${TARGETS[@]}"
  [ -z "$FIREFOX_TARGET" ] || printf '  %s (Firefox)\n' "$FIREFOX_TARGET"
  exit 0
fi

mkdir -p "$SUPPORT_DIR"

cat > "$WRAPPER" <<EOF
#!/bin/bash
export USER="\${USER:-\$(id -un)}"
export LOGNAME="\${LOGNAME:-\$USER}"
export PATH="$(dirname "$NODE_BIN"):/usr/bin:/bin:/usr/sbin:/sbin:\$PATH"
export MARGIN_CLAUDE_BIN="$CLAUDE_BIN"
export MARGIN_CODEX_BIN="$CODEX_BIN"
exec "$NODE_BIN" "$REPO_DIR/native-host/host.mjs"
EOF
chmod +x "$WRAPPER"

for target in ${TARGETS[@]+"${TARGETS[@]}"}; do
  mkdir -p "$target"
  cat > "$target/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Runs Claude Code and Codex for the Margin extension",
  "path": "$WRAPPER",
  "type": "stdio",
  "allowed_origins": [$ALLOWED_ORIGINS]
}
EOF
  rm -f "$target/$LEGACY_HOST_NAME.json"
  echo "  manifest: $target/$HOST_NAME.json"
done

if [ -n "$FIREFOX_TARGET" ]; then
  mkdir -p "$FIREFOX_TARGET"
  cat > "$FIREFOX_TARGET/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Runs Claude Code, Codex and browser tools for the Margin extension",
  "path": "$WRAPPER",
  "type": "stdio",
  "allowed_extensions": [$FIREFOX_IDS]
}
EOF
  echo "  manifest: $FIREFOX_TARGET/$HOST_NAME.json"
fi

echo "Installed $HOST_NAME"
echo "  wrapper:  $WRAPPER"
echo "  node:     $NODE_BIN"
echo "  claude:   ${CLAUDE_BIN:-not found (Claude disabled)}"
echo "  codex:    ${CODEX_BIN:-not found (ChatGPT disabled)}"
