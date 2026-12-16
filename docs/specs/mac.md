# Spec — Running on the Mac (MAC)

### MAC-1 — Background service at login

- `scripts/launchd/install-login-item.sh` renders `com.dancelibrary.app.plist` into `~/Library/LaunchAgents`
  (RunAtLoad, KeepAlive, logs in the library, PATH including Homebrew) and loads it with `launchctl`.
  `uninstall-login-item.sh` removes it. The template is tested.
- **Reinstalling restarts the service reliably** (`scripts/launchd/reload-service.sh`, run by the install script):
  1. `launchctl bootout` stops the running service. It finishes asynchronously.
  2. The script polls `launchctl print gui/<uid>/com.dancelibrary.app` until the service is gone (up to 30 s).
  3. `launchctl bootstrap` loads it, retried up to 5 times, 1 s apart, if launchd still refuses (for example with
     "Bootstrap failed: 5: Input/output error").
  4. The script polls `http://localhost:4747/api/health` until the app answers (up to 60 s).
  - If a wait runs out or bootstrap keeps failing, it says what to check and exits with an error.
  - Tested with a stubbed `launchctl` and `curl` and a test label. Tests never touch the real service, and the
    install and uninstall scripts are never run by tests.
- The app is opened at `http://localhost:4747`; Safari › File › Add to Dock works because it is a normal web page
  with a title and icon.

### MAC-2 — Only this Mac

- The server listens on 127.0.0.1 only.
- Requests with a `Host` other than localhost/127.0.0.1/[::1] get 403.
- Data-changing requests with a foreign `Origin` (or `Sec-Fetch-Site: cross-site`) get 403. No password.
