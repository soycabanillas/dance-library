# Spec — Running on the Mac (MAC)

<!-- criteria -->

### MAC-1 — Background service at login

- `MAC-1.1` `scripts/launchd/install-login-item.sh` renders `com.dancelibrary.app.plist` into `~/Library/LaunchAgents`
  (RunAtLoad, KeepAlive, PATH including Homebrew) and loads it with `launchctl`. `uninstall-login-item.sh` removes
  it. The template is tested.
- `MAC-1.2` **It starts again after the Mac restarts** _(changed in 1.2.0)_. launchd opens the service's own output
  files itself, before the app runs, so they live outside the library:
  - `StandardOutPath` and `StandardErrorPath` are `~/Library/Logs/Dance Library/service.out.log` and
    `service.err.log`, the Mac's usual place for logs. The install script creates that folder.
  - Why: files that launchd creates in `~/Movies` get a macOS access label (`com.apple.macl`). After a restart
    launchd can no longer open them, the service fails to start (exit code 78) and the app stays down. Files in
    `~/Library/Logs` get no such label.
  - The app's own log stays in the library (`<library>/logs/app.log`): the app writes it itself, and it reopens
    normally after a restart.
  - Tested: the rendered plist's output paths are under the home folder's `Library/Logs/Dance Library`, never in the
    library; the install script creates the folder those paths name.
- `MAC-1.3` **Reinstalling restarts the service reliably** (`scripts/launchd/reload-service.sh`, run by the install
  script):
  1. `launchctl bootout` stops the running service. It finishes asynchronously.
  2. The script polls `launchctl print gui/<uid>/com.dancelibrary.app` until the service is gone (up to 30 s).
  3. `launchctl bootstrap` loads it, retried up to 5 times, 1 s apart, if launchd still refuses (for example with
     "Bootstrap failed: 5: Input/output error").
  4. The script polls `http://localhost:4747/api/health` until the app answers (up to 60 s).
  - If a wait runs out or bootstrap keeps failing, it says what to check and exits with an error.
  - Tested with a stubbed `launchctl` and `curl` and a test label. Tests never touch the real service, and the
    install and uninstall scripts are never run by tests.
- `MAC-1.4` The app is opened at `http://localhost:4747`;
- `MAC-1.5` Safari › File › Add to Dock works because it is a normal web page with a title and icon.

### MAC-2 — Only this Mac

- `MAC-2.1` The server listens on 127.0.0.1 only.
- `MAC-2.2` Requests with a `Host` other than localhost/127.0.0.1/[::1] get 403.
- `MAC-2.3` Data-changing requests with a foreign `Origin` (or `Sec-Fetch-Site: cross-site`) get 403. No password.

### MAC-3 — Shows which version is running _(added in 1.1.0)_

- `MAC-3.1` **The build records what it was built from.** `npm run build` writes `dist/client/build-info.json`:
  `{ "version": "1.1.0", "commit": "abc1234", "builtAt": "<ISO time>" }`. `version` comes from `package.json`,
  `commit` is the 7-character commit of the checkout (`null` if git can't tell), `builtAt` is the build time.
- `MAC-3.2` The same version and commit are compiled into the app's code, so the app in a browser knows which build it
  is.
- `MAC-3.3` **`GET /api/version`** answers `{ "version", "commit", "builtAt" }`:
  - `MAC-3.4` `version` is the server's own `package.json` version;
  - `MAC-3.5` `commit` and `builtAt` come from `build-info.json` in the served client folder, or are `null` when there
    is none (development without a build);
  - `MAC-3.6` the same access rules as any other read (ADR 0005, ADR 0010); nothing personal in it.
- `MAC-3.7` **Diagnostics** shows, at the top of the tools table:
  - **On the Mac:** the server's version, commit and build time, e.g. "1.1.0 (abc1234), built 16 Dec 2026, 19:40";
  - **On this device:** the version and commit compiled into the app the browser is running.
- `MAC-3.8` **Different versions:** when the device's version or commit differs from the Mac's (a phone that kept an
  older copy of the app, or a tab left open across a deploy), Diagnostics shows a notice saying both versions, that
  the app updates the next time it's opened while connected to the Mac, and a **Reload** button that loads the Mac's
  version.
- `MAC-3.9` When they match there's no notice.
- `MAC-3.10` English and Spanish.
- `MAC-3.11` **The deploy checks it:** after the restart, `npm run deploy` reads `/api/version` and fails unless
  `version` and `commit` are the ones it just deployed (`docs/process.md` § 8).
