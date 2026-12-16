#!/bin/sh
# (Re)starts the Dance Library login item and waits until the app answers (MAC-1). Run by install-login-item.sh:
#   sh scripts/launchd/reload-service.sh <plist>
#
# `launchctl bootout` returns before the service is really gone. A `launchctl bootstrap` right after it fails with
# "Bootstrap failed: 5: Input/output error" and the app stays down. So this script:
#   1. stops the running service, if any, and polls `launchctl print` until launchd no longer knows it;
#   2. loads it with `launchctl bootstrap`, retrying a few times while launchd still refuses;
#   3. polls the app's health URL until it answers.
# It exits with an error, saying what to check, when a wait runs out.
#
# Tested with a stubbed launchctl and curl (tests/unit/launchd.test.ts). The DL_* variables exist for those tests;
# the defaults are for the real service.
set -eu
PLIST=${1:?usage: reload-service.sh <plist>}
LABEL=${DL_SERVICE_LABEL:-com.dancelibrary.app}
HEALTH_URL=${DL_HEALTH_URL:-http://localhost:4747/api/health}
POLL_SECONDS=${DL_POLL_SECONDS:-0.5}
GONE_POLLS=${DL_GONE_POLLS:-60}           # 60 × 0.5 s = 30 s
READY_POLLS=${DL_READY_POLLS:-120}        # 120 × 0.5 s = 60 s
BOOTSTRAP_TRIES=${DL_BOOTSTRAP_TRIES:-5}
RETRY_SECONDS=${DL_RETRY_SECONDS:-1}

DOMAIN="gui/$(id -u)"
SERVICE="$DOMAIN/$LABEL"

# 1. Stop the running service and wait until it's really gone.
if launchctl print "$SERVICE" >/dev/null 2>&1; then
  echo "Stopping the running service…"
  launchctl bootout "$SERVICE" 2>/dev/null || true
  polls=0
  while launchctl print "$SERVICE" >/dev/null 2>&1; do
    polls=$((polls + 1))
    if [ "$polls" -ge "$GONE_POLLS" ]; then
      echo "The old service is still loaded after $polls checks. See: launchctl print $SERVICE" >&2
      echo "Stop it with: launchctl bootout $SERVICE, then run the install script again." >&2
      exit 1
    fi
    sleep "$POLL_SECONDS"
  done
fi

# 2. Load it. launchd can still refuse for a moment after the old one is gone.
tries=0
until out=$(launchctl bootstrap "$DOMAIN" "$PLIST" 2>&1); do
  tries=$((tries + 1))
  if [ "$tries" -ge "$BOOTSTRAP_TRIES" ]; then
    echo "launchctl bootstrap failed $tries times: $out" >&2
    echo "Check the plist ($PLIST) and the service logs, then run the install script again." >&2
    exit 1
  fi
  echo "launchctl bootstrap failed ($out); trying again…"
  sleep "$RETRY_SECONDS"
done

# 3. Wait until the app answers.
echo "Waiting for Dance Library to answer…"
polls=0
until curl -fsS -m 2 -o /dev/null "$HEALTH_URL" 2>/dev/null; do
  polls=$((polls + 1))
  if [ "$polls" -ge "$READY_POLLS" ]; then
    echo "The service is loaded but Dance Library doesn't answer at $HEALTH_URL." >&2
    echo "See the service logs, and: launchctl print $SERVICE" >&2
    exit 1
  fi
  sleep "$POLL_SECONDS"
done
echo "Dance Library is running."
