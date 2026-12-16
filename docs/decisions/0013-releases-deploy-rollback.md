# 0013 — Numbered releases, a scripted deploy, and rollback to the previous tag

- **Status:** accepted · 2026-12-16 (1.1.0, MAC-3, `docs/process.md` § 7–9)

## Context

Up to 1.0.0 the app was deployed by running `scripts/launchd/install-login-item.sh` in the main checkout after each
phase. There was no record of which code was running, no copy of the database before an update, and no way back
other than finding an old commit by hand. Phones keep running the app they stored (service worker) while the Mac
runs a newer one.

## Decision

- **Semantic versions** in `package.json`, a plain-language `CHANGELOG.md` section per release, and an annotated git
  tag `vX.Y.Z` pushed to the private GitHub repository. The running app reports its version, commit and build time
  (`GET /api/version`, Diagnostics; MAC-3), stamped at build time from `package.json` and git.
- **`npm run deploy`** (`scripts/deploy.ts`) is the only way a release reaches the running app, in the main
  checkout, after the user's "merge": preflight (on `main`, equal to GitHub, CI green, untagged version with a
  changelog section), a `sqlite3 .backup` copy of the database into `<library>/.deploy-backups/` (last 5 kept),
  `npm ci` when the lockfile changed, the install script, health checks (health, version and commit, `/sw.js`, the
  manifest, no log errors since the restart), then the tag. A failed health check leaves the release untagged and
  prints the rollback command.
- **`npm run rollback`** (`scripts/rollback.ts`) checks out the previous tag (detached) in the main checkout and
  reinstalls. The migration runner only checks the migrations it knows and ignores newer applied ones, and
  migrations only add, so an older release starts on a newer database. When a migration came with the release
  being undone, the script stops and the user chooses between the pre-deploy copy (recommended) and the current
  database. `main` is never rewritten; the fix is a new patch release.
- **Compatibility for one release:** additive migrations, the `backup-v1` fixture frozen, and an API the previous
  phone app can still use.

## Consequences

- Every running state of the app maps to a tag and a changelog entry; Diagnostics shows when a phone lags behind.
- A rollback by one release is safe without restoring data; going back further, or past a migration, is a choice the
  user makes with the list of what would be lost.
- Removing or renaming a column, field or endpoint takes two releases.
- The scripts refuse to run outside the main checkout, because the login item serves the folder the install script
  runs in; Claude sessions working in a worktree leave it for the deploy, or ask the user to run it.
