# 0014 — The user's guide in the repository and as a private Claude page

- **Status:** accepted · 2026-12-17, amended 2026-12-22: links to GitHub (`docs/process.md` § 10, `docs/runbook.md` › Which skill)

## Context

The protocol (`docs/process.md`, the runbook, the `dl-` skills) is complete but long. The user needs a short page
to open before starting a session, readable on the phone: which skill, what to write, what to check at each gate.
Markdown on GitHub is readable in the GitHub app; a page in Claude is one tap from where the user talks to Claude.

## Decision

- **One source:** `docs/working-with-claude.md`, linked first in `README.md`. A test checks that it names every
  `dl-` skill and that the README links it first.
- **A private page made from it:** `scripts/render-guide.ts` turns it into one standalone HTML page (no network, no
  libraries; a small Markdown converter in `scripts/lib/markdown.ts` that escapes everything, and names links to
  repository files as code since the page lives outside the repository (see the amendment); it refuses an HTML
  comment outside fenced code, naming its line, since a note shown by mistake would be published). After every merge,
  `/dl-deploy` updates it when it's stale (the guide, the script or the converter changed since it was made, or an
  earlier update failed), once `npm run check:privacy -- --file` passes on the rendered page, read as written and as
  the browser shows it (see the amendment).
- **Addresses stay off GitHub:** the page's slug and the hash of what it was made from (the guide, the script and
  the converter) are kept in
  `.git/info/artifact-pages.json` (shared by every worktree, never committed), so `/dl-deploy` can tell a stale page
  without the address ever reaching the repository.
- **Never blocking:** if Claude's page tools aren't available, the update is skipped and reported.
- **`/dl-help`** routes a plain request to the right skill, for when the user doesn't remember which one fits.

## Consequences

- Two places to read the guide, one to edit it. A stale page is possible between a merge and the next deploy run;
  the hash makes it visible.
- The page couldn't link to repository files at first; it named them as code. Since the amendment below, it links to them.

## Amendment (2026-12-22): the page links to the documents on GitHub

- **Why:** the user wants to open the documents the guide names from its page. A GitHub address holds the account's
  name, which the privacy list refuses; the user accepts it there, because the repository is private and the page is
  only opened from sessions that already know the account.
- **The source keeps relative links**, which also work on GitHub and in an editor. `scripts/render-guide.ts` turns them
  into addresses on `main`, made from `origin` (`scripts/lib/repo-links.ts`); a link to a file that isn't in the
  repository, or that `--guide` would refuse, stops it with an error naming the link, and a test checks the guide's
  links on every PR.
- **A narrow exception:** `check:privacy -- --guide` lets through only the exact address of a file or folder of this
  repository's `main`, with or without a `#heading` of letters, digits, `_` and `-`, as the target of a link written as
  the page writes them; its path and heading are still checked. It refuses a page with any HTML the guide's page is
  never made of (a comment, `<xmp>`, `<noscript>`, CDATA, a broken tag…), where an address may not be a link: a short
  list of what the template and the converter write (`GUIDE_MARKUP`), instead of reading HTML as a browser does.
  `--file` (mockups), the commit hook and the whole-tree check have no exception.
- **Rejected:** a copy of each document as a page beside the guide (about 25 more documents on Claude's servers);
  taking the name off the privacy list (it would then pass everywhere).
