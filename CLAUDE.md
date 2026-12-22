# Dance Library — guide for Claude and other maintainers

A personal web app for collecting, shrinking, organizing and practicing with swing dance videos. It runs on this Mac
as the login item `com.dancelibrary.app` on `http://localhost:4747`, serving the main checkout
(`~/Developer/DanceVideos`); the two phones reach it through Tailscale (`tailscale serve`, ADR 0010). One user, no
login. The real library is `~/Movies/Dance Library`.

**Every change follows `docs/process.md`** through the project skills in `.claude/skills/` (all named `dl-…`; typing
`/dl-` lists them).
`docs/runbook.md` is the same procedures written for the user. Start there.

## How work happens (summary of docs/process.md)

- **Two gates.** Features and requirement changes: write the requirement and acceptance criteria, with a mockup when a
  screen changes (`docs/mockups.md`), then **stop for the user's OK**. Every change: build on a branch, open a PR,
  then **stop until the user says "merge"** in the chat. Only then merge
  (`sh scripts/gh.sh pr merge <N> --squash --match-head-commit <head>`), deploy (`/dl-deploy`), tag and check health.
- **Independent review before every merge gate** (`/dl-review`): fresh reviewers (a rules reviewer on a model other
  than the session's, plus `/code-review` when the PR has code) post their findings on the PR. Every serious finding
  the PR caused is fixed and the fix reviewed; what's left goes into an issue (`docs/process.md` § 6). The guard
  refuses `gh pr merge` until `npm run check:pr` passes for the PR's head.
- **Never on `main`.** Work in a worktree on its own branch; the main checkout stays on `main` and only the deploy
  and rollback scripts change it. Never force-push, never `--no-verify`, never push the old `claude/phase-…` or
  `claude/ig-…` branches.
- **GitHub:** the private repository `dance-library`. Run `gh` as `sh scripts/gh.sh …` (it uses the token of the
  account that owns `origin`, whichever gh account is active). The repository stays private.
- **Versions:** an app change bumps `package.json` (minor for features and requirement changes, patch for fixes,
  small changes and dependency updates) and adds a plain-language `CHANGELOG.md` section. Docs, tests, skills and
  tooling alone get no version.
- **Privacy:** no real collection names, usernames, IDs, cookies, emails, Tailscale machine or tailnet names in the
  repository, issues, PRs or commit messages (§ 10). Tests use synthetic data.

## Commands

| Command                     | What it does                                                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`               | Server on :4748 using the gitignored `./dev-library`, plus the Vite dev server on http://127.0.0.1:5173                    |
| `npm start`                 | Builds the client, then runs the production server on http://localhost:4747 (real library)                                 |
| `npm run start:built`       | The same server without building first                                                                                     |
| `npm run check:fast`        | typecheck + lint + design + format + unit tests + traceability (~15 s; the pre-commit hook runs it)                        |
| `npm run verify`            | **Before asking for "merge".** Fast checks + privacy + integration + E2E (~3 min)                                          |
| `npm test`                  | Unit + integration tests (Vitest)                                                                                          |
| `npm run test:e2e`          | Builds the client, then Playwright (`chrome`, `webkit`, `iphone`, `pixel`), temp libraries; sessions take turns            |
| `npm run test:live`         | Opt-in network tests against real YouTube via yt-dlp. **Not** part of verify                                               |
| `npm run test:visual`       | Screenshot tests (Linux only: CI's job "Screenshots (Linux)"; `docs/testing.md` › Screenshots)                             |
| `npm run trace`             | Every active requirement ID (phases and § 12) has a spec entry and a test, or is deferred; so does each numbered criterion |
| `npm run trace:report`      | Writes `docs/traceability.md` (ID and criterion → tests); `trace` fails when it's out of date                              |
| `npm run check:titles-only` | This branch changed existing tests only in their titles (when numbering criteria, `docs/process.md` § 5)                   |
| `npm run migrations:lock`   | Records the checksum of a **new** migration in `src/server/db/migrations.lock.json`                                        |
| `npm run check:design`      | Colours through the CSS variables, spacing on the scale (`docs/design.md`)                                                 |
| `npm run check:privacy`     | Personal-data patterns in the tracked files (`--staged`, `--history`, `--file <f>` also exist)                             |
| `npm run privacy:refresh`   | Rebuilds the private denylist (`.git/info/privacy-denylist`) from the running app and Tailscale                            |
| `npm run check:release`     | The app changed → higher version and a changelog section (CI runs it on PRs)                                               |
| `npm run check:pr -- <N>`   | Open, CI green, reviewed at its head, leftovers in an issue: ready for "merge" (the merge guard runs it)                   |
| `npm run health`            | Read-only report on the running app: login item, version, backups, disk, tools, log errors                                 |
| `npm run audit:drift`       | Report: guides, specs and code that stopped matching; `-- --compared <commit> <spec>…` remembers specs (`/dl-maintenance`) |
| `npm run deploy`            | Main checkout only, after "merge": preflight, DB copy, install, health checks, tag (`/dl-deploy`)                          |
| `npm run rollback`          | Main checkout only: back to the previous tag, asking about the database (`/dl-rollback`)                                   |
| `npm run format`            | Prettier write                                                                                                             |

## Architecture in one screen

- **Server** (`src/server`): Node 24 runs TypeScript directly (type stripping, so only erasable syntax: no `enum`,
  `namespace` or constructor parameter properties; relative imports end in `.ts`). Fastify HTTP API on 127.0.0.1,
  SQLite through `node:sqlite`, background job queues (`network`: yt-dlp and gallery-dl, spaced out; `process`:
  ffmpeg, one at a time). `GET /api/version` reports the running version and commit (MAC-3).
- **Client** (`src/client`): React 19 + Vite. Hash router, mobile-first CSS, i18n dictionaries in `src/shared/i18n`.
  A service worker (`src/client/sw`) makes it installable and keeps videos offline on the phones.
- **Shared** (`src/shared`): API types, URL parsing (source IDs), i18n and pure player logic. No Node or DOM APIs.
- **Domain logic** (`src/server/domain`): pure functions (shrink plan, filters, practice order, clips, trash, backup
  plan). Unit-test these first.
- **Adapters** (`src/server/adapters`): every external tool sits behind an interface: yt-dlp, gallery-dl listings,
  ffmpeg/ffprobe, the Chrome sign-in reader, Tailscale, the Mac Trash, system locale and volumes, the tool updater.
  Fakes live in `src/server/adapters/fakes`.
- **Library on disk**: `<root>/library.sqlite`, `<root>/videos/<id>/{video.mp4,video.json,thumb.jpg,preview.mp4}`,
  `<root>/Inbox`, `<root>/Originals`, `<root>/.trash`, `<root>/.work`, `<root>/logs`, `<root>/.deploy-backups`. See
  `docs/architecture.md`.
- **Layer rules** (`docs/architecture.md` › Layer rules): which part of `src/` may import which. `npm run lint`
  checks every import (`dl/layers`, table in `scripts/lib/boundaries.ts`); exceptions are listed there with a
  reason. The same guide has recipes for the usual changes: an endpoint, a service, an adapter and its fake, a
  migration, a page, a job, a setting, a translation key, an API the phones keep offline.
- **Tooling** (`scripts/`): guards for the hooks (`scripts/lib/guards.ts`, `scripts/guards/`), privacy, release,
  deploy, rollback and health scripts, the login item (`scripts/launchd/`).

## Rules

1. **Update the spec before the code.** Requirements live in `docs/requirements.md` (IDs like `ORG-3`; new ones in
   § 12 "Since 1.0.0"); acceptance criteria in `docs/specs/<area>.md`. Change those first, then tests, then code.
2. **Every acceptance criterion needs a test.** Spec files number their criteria, and unit and integration titles
   cite them: `it('MAC-2.1, MAC-2.2: …')`, never the bare `MAC-2`; an E2E journey may keep it (`docs/process.md`
   § 5). `npm run trace` fails if an active ID or criterion has no test, unless `docs/plan.md` defers it with a
   reason, and if a spec file doesn't number its criteria; CI refuses `In progress` rows. After changing a title, run
   `npm run trace:report`.
3. **Never weaken, skip or delete a test to get green**, locally or in CI. Fix the code, or change the requirement
   first (`/dl-change-requirement`) and name the removed test in the PR. `.only` fails the traceability check;
   `.skip` does not count as coverage.
4. **Commits go through the pre-commit hook** (fast checks, privacy, protected files); run `npm run verify` before
   asking for "merge". Never bypass a hook.
5. **Tests never touch real user folders.** Temp dirs only (the library root guard throws otherwise), fake yt-dlp,
   a fake Trash. Nothing in tests may touch `~/Movies`, `~/Downloads` or the Mac Trash.
6. **Migrations are append-only and additive.** Never edit one once it is on `main`; add `NNNN_name.sql`, then run
   `npm run migrations:lock`. Dropping or renaming takes two releases (rollback safety, process § 9).
7. **The backup format is versioned** (`backup-manifest.json` → `formatVersion`). `tests/fixtures/backup-v1/` never
   changes, and restoring it must keep passing.
8. **The previous phone app keeps working for one release**: new request fields optional, responses only gain
   fields, nothing the previous release uses is removed in the same release.
9. **i18n:** every user-visible string goes through `t('key')`, and `en` and `es` have the same keys (tested).
10. **External tools only through adapters**, so they can be faked. No `child_process` in `src/` outside
    `src/server/adapters` (scripts and test helpers may run tools directly); lint refuses it, and the other layer
    rules (`docs/architecture.md`).
11. **Notes:** each change's story goes in its PR description (it becomes the squash commit). Lasting decisions get
    an ADR in `docs/decisions/`. The phases' diary (`docs/history/`) is closed.

## Where things are

- `docs/working-with-claude.md`: the user's guide (which skill, request templates, what to check at each gate);
  also a private Claude page, updated by `/dl-deploy` when it's stale; `/dl-help` routes to the right skill
- `docs/process.md`: the protocol (gates, kinds of change, versions, deploy, compatibility, privacy, enforcement)
- `docs/runbook.md`: the procedures for the user; `.claude/skills/dl-*`: the same for Claude
- `docs/requirements.md`: what the app does (source of truth); `docs/specs/*.md`: acceptance criteria per ID
- `docs/plan.md`: task checklist mapped to IDs, plus deferred items
- `docs/design.md`: how the app looks (colours, spacing, type, touch sizes); `npm run check:design` checks part of it
- `docs/mockups.md`: the spec gate's mockup, a private page made by `scripts/mockup.ts`
- `docs/architecture.md` (layers, their rules and the recipes), `docs/testing.md` (what CI runs, what only the Mac
  runs), `docs/decisions/`
- `CHANGELOG.md`: one section per release; tags `vX.Y.Z`
- `docs/history/progress-log-phases-1-3.md`: the build phases' dated log
