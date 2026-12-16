#!/bin/sh
# Starts Dance Library at login and keeps it running (MAC-1). Run it yourself:
#   sh scripts/launchd/install-login-item.sh
# Then open http://localhost:4747. Undo with scripts/launchd/uninstall-login-item.sh.
set -eu
cd "$(dirname "$0")/../.."
LABEL=com.dancelibrary.app
AGENTS="$HOME/Library/LaunchAgents"
PLIST="$AGENTS/$LABEL.plist"

command -v node >/dev/null || { echo "node is not installed (brew install node)"; exit 1; }
echo "Building the app…"
npm run build --silent
mkdir -p "$AGENTS"
node scripts/launchd/render-plist.ts > "$PLIST.new"
plutil -lint "$PLIST.new" >/dev/null
mv "$PLIST.new" "$PLIST"
LOG_DIR=$(dirname "$(plutil -extract StandardOutPath raw "$PLIST")")
mkdir -p "$LOG_DIR"

# Reload if it was already installed.
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed. Dance Library now starts at login: http://localhost:4747"
echo "Service logs: $LOG_DIR"
