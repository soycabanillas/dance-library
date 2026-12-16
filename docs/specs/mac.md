# Spec — Running on the Mac (MAC)

### MAC-1 — Background service at login

- `scripts/launchd/install-login-item.sh` renders `com.dancelibrary.app.plist` into `~/Library/LaunchAgents`
  (RunAtLoad, KeepAlive, logs in the library, PATH including Homebrew) and loads it with `launchctl`.
  `uninstall-login-item.sh` removes it. The template is tested; the scripts are not run by tests.
- The app is opened at `http://localhost:4747`; Safari › File › Add to Dock works because it is a normal web page
  with a title and icon.

### MAC-2 — Only this Mac

- The server listens on 127.0.0.1 only.
- Requests with a `Host` other than localhost/127.0.0.1/[::1] get 403.
- Data-changing requests with a foreign `Origin` (or `Sec-Fetch-Site: cross-site`) get 403. No password.
