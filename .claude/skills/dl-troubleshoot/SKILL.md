---
name: dl-troubleshoot
description: Find out why the Dance Library app misbehaves on the Mac or a phone - the app doesn't answer (also a release before 1.2.0 that doesn't start after a Mac restart), where the logs are and what's normal in them, a phone can't reach it or a new phone needs setting up (Tailscale), a phone runs an older version, the Chrome Keychain prompt. Reads first, changes nothing without the user's OK, and never changes the Tailscale configuration itself. Use when the user reports the app down, a phone problem, a Keychain prompt, or asks about logs.
---

# Troubleshooting

Runbook: docs/runbook.md › Troubleshooting. Look before you change anything; restarting the app or changing Tailscale
needs the user's OK in the chat.

## The app doesn't answer

1. `npm run health` and `curl -s http://127.0.0.1:4747/api/health`. The report also shows the login item (loaded or
   not, its state and last exit code, from `launchctl print`) and the size and last lines of its error log, and
   flags a last run that ended badly (an exit code or a signal) or a login item loaded but not running. `UNKNOWN`
   means `launchctl print` itself failed: run it by hand (step 2) and read its error. Run the report from your
   worktree, up to date with `main`: after a rollback the main checkout holds the older release's copy of the
   script, which may not show the login item yet.
2. For more detail, `launchctl print gui/$(id -u)/com.dancelibrary.app` (read only).
3. The service's own output: `~/Library/Logs/Dance Library/service.err.log` and `service.out.log` (MAC-1; before
   1.2.0 they were in `<library>/logs`). Last exit code 78 with nothing new in them means launchd couldn't open them,
   so the app never started: check `ls -la@` on that folder and the `StandardOutPath` in the plist. If they are in
   `<library>/logs`, see the next section.
4. With the user's OK, from the main checkout (a desktop-app session asks the user to run it in Terminal, in
   `~/Developer/DanceVideos`): `sh scripts/launchd/install-login-item.sh` (builds, restarts and waits for the app). If
   it still fails, the last lines of `service.err.log` say why; a code problem becomes `/dl-fix-bug`, a bad release
   `/dl-rollback`.

## A release before 1.2.0 doesn't start after a restart

After a rollback to a release before 1.2.0, the login item writes its own output into the library again
(`<library>/logs/service.out.log` and `service.err.log`; the library is usually `~/Movies/Dance Library`). Files that
launchd creates there get a macOS access label (`com.apple.macl`), so after a Mac restart it can't open them: the
service exits with code 78 every 10 s and the app stays down (MAC-1).

1. Check it's that: `npm run health` from your worktree says the login item writes into the library and last exited
   with code 78. The report goes by the plist in `~/Library/LaunchAgents` (what launchd loads at the next login), so
   it can say so before the loaded service does; `launchctl print` shows the loaded one (`stdout path` in the
   library, `last exit code = 78`). `ls -la@ "<library>/logs"` shows `com.apple.macl` on the two files.
2. Tell the user what you found and that the stopgap renames two files and restarts the app. Only with their OK, in
   `<library>/logs`, rename the two files aside (renamed, not deleted; leave `app.log` and `app.1.log` alone), with
   the time in the new name and `-n`, so a second restart on the same day never overwrites the first copy:
   `mv -n service.out.log "service.out.before-$(date +%Y-%m-%d-%H%M).log"` and the same for `service.err.log`.
3. Reload the service: from the main checkout (as in step 4 of the first section),
   `sh scripts/launchd/install-login-item.sh` (the running release's own script: it renders its plist, restarts the
   service and waits for the app). launchd also retries every 10 s by itself, so the app may already be up. Check with
   `npm run health`.
4. This lasts only until the next Mac restart, because launchd creates the new files in the library with the same
   label. Say so. The lasting fix is running 1.2.0 or later: the fix release that follows the rollback
   (`/dl-fix-bug`, then `/dl-deploy`, whose deploy checks out `main` again). Until then, repeat steps 2–3 after each
   restart.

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

Diagnostics on the phone shows the Mac's version and this device's; when they differ it offers Reload.
Offline, it keeps the version it stored until it's back online (one release of compatibility, docs/process.md § 9).

## The Chrome Keychain prompt

- When the app first needs your sign-in in a session (collections, private Instagram posts), macOS asks for
  "Chrome Safe Storage". Press **Allow**, never **Always Allow** (docs/decisions/0006-signin-from-browser.md).
- The sign-in stays in the app's memory only, for 60 minutes without use; Collections › "Forget sign-in now" drops
  it. A background job that needs it while nobody answers stops with "Allow it in the macOS prompt, then try again":
  retry it in Jobs.
- Never answer the prompt for the user, never read the Keychain yourself.
