# Dance Library — guide for Claude and other maintainers

A personal web app, served from this Mac on `http://localhost:4747`, for collecting, shrinking,
organizing and practicing with swing dance videos. There is one user and no login; it is reachable only from this Mac.

## Commands

| Command                   | What it does                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------- |
| `npm run dev`             | Server on :4748 using the gitignored `./dev-library`, plus the Vite dev server on http://127.0.0.1:5173 |
| `npm start`               | Builds the client, then runs the production server on http://localhost:4747 (real library)              |
| `npm run verify`          | **Run before every commit.** typecheck + lint + format check + unit/integration + e2e + traceability    |
| `npm test`                | Unit + integration tests (Vitest)                                                                       |
| `npm run test:e2e`        | Builds the client, then runs Playwright (installed Google Chrome, temp library, fake download tools)    |
| `npm run test:live`       | Opt-in network tests against real YouTube via yt-dlp. **Not** part of verify                            |
| `npm run trace`           | Traceability check: every phase-1 requirement ID has a spec entry and a test, or is deferred            |
| `npm run trace:report`    | Writes `docs/traceability.md` (ID → tests matrix)                                                       |
| `npm run migrations:lock` | Records the checksum of a **new** migration in `src/server/db/migrations.lock.json`                     |
| `npm run format`          | Prettier write                                                                                          |

## Architecture in one screen

- **Server** (`src/server`): Node 24 runs TypeScript directly (type stripping, so only erasable syntax: no
  `enum`, `namespace` or constructor parameter properties; relative imports end in `.ts`). Fastify HTTP API on 127.0.0.1,
  SQLite through `node:sqlite`, two background job queues (`network`: yt-dlp, spaced out; `process`: ffmpeg, one at a time).
- **Client** (`src/client`): React 19 + Vite. Hash router, mobile-first CSS, i18n dictionaries in `src/shared/i18n`.
- **Shared** (`src/shared`): API types, URL parsing (source IDs), i18n and pure player logic. No Node or DOM APIs here.
- **Domain logic** (`src/server/domain`): pure functions (shrink plan, filters, practice order, clips, trash, backup plan).
  Unit-test these first.
- **Adapters** (`src/server/adapters`): every external tool sits behind an interface: yt-dlp, ffmpeg/ffprobe, the Mac Trash,
  system locale, volumes, tool updater. Fakes live in `src/server/adapters/fakes`.
- **Library on disk**: `<root>/library.sqlite`, `<root>/videos/<id>/{video.mp4,video.json,thumb.jpg,preview.mp4}`,
  `<root>/Inbox`, `<root>/Originals`, `<root>/.trash`, `<root>/.work`, `<root>/logs`. See `docs/architecture.md`.

## Rules

1. **Update the spec before the code.** Requirements live in `docs/requirements.md` (IDs like `ORG-3`); acceptance
   criteria live in `docs/specs/<area>.md`. Change those first, then tests, then code.
2. **Every requirement ID needs tests.** Test titles start with the ID: `it('ORG-3: lists videos without a value…')`.
   Several IDs: `'ADD-1, LNK-6: …'`. `npm run trace` fails if a phase-1 ID has no test, unless `docs/plan.md` defers it
   with a reason.
3. **Never weaken or delete a test to get green.** Fix the code, or change the spec first and explain why in
   `docs/progress-log.md`. `.only` fails the traceability check; `.skip` does not count as coverage.
4. **Run `npm run verify` before every commit.** Commit only when it is green. Local commits only; never push.
5. **Tests never touch real user folders.** Tests use temp dirs (the library root guard throws otherwise), fake yt-dlp,
   and a fake Trash. Nothing in tests may touch `~/Movies`, `~/Downloads` or the Mac Trash.
6. **Migrations are append-only.** Never edit a migration once committed; add `NNNN_name.sql`, then run
   `npm run migrations:lock`. The runner refuses to start if an applied migration changed.
7. **The backup format is versioned** (`backup-manifest.json` → `formatVersion`). The restore-from-fixture test in
   `tests/integration/backup-restore.test.ts` must keep passing for every old version.
8. **i18n:** every user-visible string goes through `t('key')`, and `en` and `es` have the same keys (tested).
9. **External tools only through adapters**, so they can be faked. No `child_process` in `src/` outside `src/server/adapters` (dev scripts and test helpers may run tools directly).
10. Record decisions you make alone in `docs/progress-log.md`; record lasting ones as an ADR in `docs/decisions/`.

## Where things are

- `docs/requirements.md`: what the app does (source of truth)
- `docs/specs/*.md`: acceptance criteria per requirement ID
- `docs/plan.md`: task checklist mapped to IDs, plus deferred items
- `docs/architecture.md`, `docs/testing.md`, `docs/decisions/`
- `docs/progress-log.md`: dated log of work, decisions and blockers
