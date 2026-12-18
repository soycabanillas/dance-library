# 0014 — The user's guide in the repository and as a private Claude page

- **Status:** accepted · 2026-12-17 (`docs/process.md` § 10, `docs/runbook.md` › Which skill)

## Context

The protocol (`docs/process.md`, the runbook, the `dl-` skills) is complete but long. The user needs a short page
to open before starting a session, readable on the phone: which skill, what to write, what to check at each gate.
Markdown on GitHub is readable in the GitHub app; a page in Claude is one tap from where the user talks to Claude.

## Decision

- **One source:** `docs/working-with-claude.md`, linked first in `README.md`. A test checks that it names every
  `dl-` skill and that the README links it first.
- **A private page made from it:** `scripts/render-guide.ts` turns it into one standalone HTML page (no network, no
  libraries; a small Markdown converter in `scripts/lib/markdown.ts` that escapes everything, and names links to
  repository files as code since the page lives outside the repository; it refuses an HTML comment outside fenced
  code, naming its line, since a note shown by mistake would be published). After every merge, `/dl-deploy` updates it when
  it's stale (the guide, the script or the converter changed since it was made, or an earlier update failed), once
  `npm run check:privacy -- --file` passes on the rendered page, read as written and as the browser shows it.
- **Addresses stay off GitHub:** the page's slug and the hash of what it was made from (the guide, the script and
  the converter) are kept in
  `.git/info/artifact-pages.json` (shared by every worktree, never committed), so `/dl-deploy` can tell a stale page
  without the address ever reaching the repository.
- **Never blocking:** if Claude's page tools aren't available, the update is skipped and reported.
- **`/dl-help`** routes a plain request to the right skill, for when the user doesn't remember which one fits.

## Consequences

- Two places to read the guide, one to edit it. A stale page is possible between a merge and the next deploy run;
  the hash makes it visible.
- The page can't link to repository files; it names them as code instead.
