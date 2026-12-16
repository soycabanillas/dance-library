# 0006 — Sign-in read from the Mac browser by the app, kept in memory

- **Status:** accepted · 2026-12-16 (COL-1)

## Context

Phase 2 lists your own YouTube and Instagram collections, so the download tools need your sign-in. COL-1 says the
app reuses the sign-in of your Mac browser and never asks for or stores passwords.

Both tools can read a browser themselves (`--cookies-from-browser chrome`). On macOS, Chrome encrypts its cookies
with a key stored in the login Keychain ("Chrome Safe Storage"). The tools read that key with
`/usr/bin/security find-generic-password`, and macOS shows a prompt. You chose **"Allow"** each time rather than
**"Always Allow"**. "Always Allow" would add `/usr/bin/security` to that Keychain item's access list, after which any
program running as you could read Chrome's cookie key without asking.

With "Allow" each time, letting the tools read the browser means **one prompt per tool run**. A refresh plus a batch
of 20 Instagram downloads would ask more than 20 times, and a background job would hang until someone answered.

## Decision

- **The app reads the sign-in itself, once per session** (adapter `SignInReader`, `src/server/adapters/signin.ts`),
  for Chromium browsers (Chrome, Brave, Edge, Chromium, Vivaldi):
  1. It copies `<profile>/Cookies` (or `<profile>/Network/Cookies`) to a private temp folder and opens the copy
     with `node:sqlite`.
  2. It asks `/usr/bin/security` for "<Browser> Safe Storage", which gives one Keychain prompt with a 2-minute
     timeout.
  3. It decrypts the `v10` values: AES-128-CBC, key = PBKDF2-SHA1(password, `saltysalt`, 1003 rounds, 16 bytes), IV
     of 16 spaces. When the database `meta.version` is 24 or more, it drops the 32-byte SHA-256 host prefix.
  4. It keeps only `youtube.com`, `google.com` and `instagram.com` cookies, deletes the copy, and forgets the key.
- **Memory only.** The cookies live in the server process (`SignInService`). They're forgotten after 60 minutes
  without use (setting), on "Forget sign-in now", and on restart. Concurrent callers share one pending read, so they
  get one prompt.
- **Handing them to tools.** Each yt-dlp or gallery-dl run gets one site's cookies through `--cookies <file>`. The
  file is mode 0600, in a 0700 `mkdtemp` folder under the system temp folder, deleted in `finally` after the tool
  exits. Leftovers from a crash are removed at start. The cookies never appear on a command line, where `ps` could
  show them.
- **Firefox and Safari** keep the tools' own `--cookies-from-browser` (no shared key to read; Safari would also need
  Full Disk Access). They aren't the default, and they don't get the one-prompt behaviour.
- **Never persisted:** cookies are not stored in the database, sidecars, backups, logs, job payloads or error
  messages. A test checks the database file for a known cookie value.

## Verified live (2026-12-16, your Chrome, Default profile)

- The Keychain read worked after one "Allow". The Cookies database had `meta.version` 24 (host prefix present), and
  526 cookies of the three sites decrypted with 0 failures.
- YouTube had `SAPISID`, `__Secure-3PAPISID` and `LOGIN_INFO`; Instagram had `sessionid`, `csrftoken` and
  `ds_user_id`.
- yt-dlp (`--cookies`) and gallery-dl (`--cookies`) both accepted the generated Netscape file.

## Consequences

- One prompt per session instead of one per tool run. Background work after the 60-minute window prompts again;
  if nobody answers, the job stops with "Allow it in the macOS prompt, then try again".
- Chrome may change its cookie encryption, as it has done on Windows with app-bound encryption. When that happens on
  macOS, only `signin.ts` changes. Its decryption is unit-tested with a synthetic database encrypted the same way.
- yt-dlp writes the cookie jar back to `--cookies <file>` on exit. That only touches the temp file, which is then
  deleted.
