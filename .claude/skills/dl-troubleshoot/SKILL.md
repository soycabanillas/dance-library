---
name: dl-troubleshoot
description: Find out why the Dance Library app misbehaves on the Mac or a phone - the app doesn't answer, where the logs are and what's normal in them, a phone can't reach it or a new phone needs setting up (Tailscale), a phone runs an older version, the Chrome Keychain prompt. Reads first, changes nothing without the user's OK, and never changes the Tailscale configuration itself. Use when the user reports the app down, a phone problem, a Keychain prompt, or asks about logs.
---

# Troubleshooting

Runbook: docs/runbook.md › Troubleshooting. Look before you change anything; restarting the app or changing Tailscale
needs the user's OK in the chat.

## The app doesn't answer

1. `npm run health` and `curl -s http://127.0.0.1:4747/api/health`.
2. `launchctl print gui/$(id -u)/com.dancelibrary.app` (read only): loaded? last exit code?
3. The service's own output: `~/Library/Logs/Dance Library/service.err.log` and `service.out.log` (MAC-1; before
   1.2.0 they were in `<library>/logs`). Last exit code 78 with nothing new in them means launchd couldn't open them,
   so the app never started: check `ls -la@` on that folder and the `StandardOutPath` in the plist.
4. With the user's OK, from the main checkout: `sh scripts/launchd/install-login-item.sh` (builds, restarts and
   waits for the app). If it still fails, the last lines of `service.err.log` say why; a code problem becomes
   `/dl-fix-bug`, a bad release `/dl-rollback`.

## Logs

- `<library>/logs/app.log`: one JSON line per event (pino); above 5 MB it moves to `app.1.log`. Diagnostics shows
  the last lines; `npm run health` counts errors and warnings of the last 30 days.
- Normal: `info` lines for jobs, downloads and backups; `warn` for retries, slow sites and Instagram pacing.
  Not normal: `error` (level 50) and `fatal` (60). The deploy refuses a release that logs errors at start.
- Logs may contain titles and account names: quote them to the user here, never into GitHub.

## A phone can't reach the app, or a new phone

- The Mac must be on and awake, with Tailscale connected; the phone too, signed in to the same Tailscale account.
- Settings › Phones on the Mac shows the address (`https://<mac>.<tailnet>.ts.net`) and whether `tailscale serve`
  forwards to the app. `tailscale serve status` and `tailscale status` read the same (read only).
- If forwarding is off, the user turns it on: `tailscale serve --bg 4747`. Never change the Tailscale configuration
  (serve, funnel, ACLs, DNS) yourself.
- A new phone: install Tailscale and sign in with the same account; open the address (the first visit can take a few
  seconds); add it to the home screen (README › Phones). In the Tailscale admin console, MagicDNS and HTTPS
  certificates must be on.

## A phone runs an older version

Settings › Diagnostics on the phone shows the Mac's version and this device's; when they differ it offers Reload.
Offline, it keeps the version it stored until it's back online (one release of compatibility, docs/process.md § 9).

## The Chrome Keychain prompt

- When the app first needs your sign-in in a session (collections, private Instagram posts), macOS asks for
  "Chrome Safe Storage". Press **Allow**, never **Always Allow** (docs/decisions/0006-signin-from-browser.md).
- The sign-in stays in the app's memory only, for 60 minutes without use; Collections › "Forget sign-in now" drops
  it. A background job that needs it while nobody answers stops with "Allow it in the macOS prompt, then try again":
  retry it in Jobs.
- Never answer the prompt for the user, never read the Keychain yourself.
