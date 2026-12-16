#!/bin/sh
# Stops Dance Library from starting at login (MAC-1). Your library is not touched.
set -eu
LABEL=com.dancelibrary.app
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$PLIST"
echo "Removed. Dance Library no longer starts at login."
