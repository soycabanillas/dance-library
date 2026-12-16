# Test strategy

## Layers

| Layer       | Tool       | Location            | What it covers                                                                                                                                                                                                         | Runs in verify               |
| ----------- | ---------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Unit        | Vitest     | `tests/unit`        | Pure logic: shrink plan, URL parsing, filters, practice order, clips, trash, backup plan, keymap, i18n parity, migrations lock, traceability parser                                                                    | yes                          |
| Integration | Vitest     | `tests/integration` | HTTP API via `fastify.inject()` + real SQLite in a temp dir + **real ffmpeg** on tiny videos generated with `testsrc`; fake yt-dlp, fake Trash, fake drives                                                            | yes                          |
| E2E         | Playwright | `tests/e2e`         | Main flows in Google Chrome against `tests/e2e/server.ts` (temp library, fakes): import, add link, categorize, filter, practice tools, markers, clips, trash/restore, backup/restore, language switch, narrow viewport | yes                          |
| Live        | Vitest     | `tests/live`        | Real yt-dlp against public YouTube (metadata, one small download)                                                                                                                                                      | **no** (`npm run test:live`) |

## Rules

- **Traceability:** test titles start with requirement IDs (`'BRW-2: …'`). `npm run trace` fails when a phase-1
  ID has no test or spec entry, unless `docs/plan.md` defers it with a reason. `.only` is an error; `.skip`
  doesn't count.
- **No binary fixtures.** Videos are generated at test time (`tests/helpers/media.ts`: ffmpeg `testsrc` +
  `sine`, 1–6 s, tiny sizes). Text fixtures (sidecars, backup manifests) are fine.
- **No real user folders.** `tests/setup/safety.ts` sets `DL_TEST=1`. With it set, the config refuses a library
  root outside the OS temp dir, and the real Trash adapter refuses to run.
- **Deterministic time:** services take a `Clock`; tests use `FakeClock` for 30-day trash and 7-day backup rules.
- **Queues in tests:** download spacing is 0 and `ctx.queue.drain()` waits until both queues are idle.
- **Performance:** BRW-5 seeds 5,000 videos and checks that list/filter/search stay under budget.
- **Migrations:** applied migrations are checksummed in `migrations.lock.json` (a unit test compares them), and
  `tests/integration/migrations.test.ts` upgrades a database step by step, keeping its data.
- **Backup format:** `tests/fixtures/backup-v1/` is a committed version-1 backup (sidecars + manifest, no binaries);
  restoring it must keep working forever.

## Adding a feature

1. Add or modify the requirement (`docs/requirements.md`) and its acceptance criteria (`docs/specs/<area>.md`).
2. Write the failing test(s), titled with the ID.
3. Implement. Keep logic pure in `domain/` when possible.
4. `npm run verify`, then commit.
