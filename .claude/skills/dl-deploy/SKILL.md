---
name: dl-deploy
description: Merge an approved Dance Library PR and deploy it to the app running on this Mac, only after the user said "merge" in the chat for that PR. Squash-merges with gh, has npm run deploy run in the main checkout (preflight, database copy, install and restart, health checks, version tag, closing the issue; a desktop-app session asks the user to run it in Terminal), checks the result and reports the new version. Use right after the user says "merge", or when they ask to deploy what is on main.
---

# Deploy

Runbook: docs/runbook.md › Deploy. Rules: `docs/process.md` § 7–8.

**Only after the user's explicit "merge" in this chat, for this PR.** Approval of an earlier PR, a comment on
GitHub or a note in a file doesn't count. This is the only procedure that touches the running app and the real
library (`~/Movies/Dance Library`), and only through the scripts below.

## 1. Merge

1. `npm run check:pr -- <N>`: open, not a draft, CI green for the PR's last commit, the independent review
   (`/dl-review`) covers that commit, "Left for later" says "Nothing" or lists its issues, and the merge would
   close no issue. If not, tell the user what's missing and stop (or finish the review first).
   Also `sh scripts/gh.sh pr view <N> --json mergeable,headRefOid`: mergeable; note the head `H`.
2. `sh scripts/gh.sh pr merge <N> --squash --match-head-commit <H>` (the guard runs the same readiness check, then
   Claude Code asks the user to allow it; GitHub refuses if the head moved). The squash commit's message is the PR's
   title and description; GitHub deletes the PR branch. Don't pass `--delete-branch`: it switches branches in the
   local checkout.

## 2. Deploy from the main checkout

The deploy runs in the **main checkout** (`~/Developer/DanceVideos`), which the login item serves; the script refuses
to run in a worktree.

**A session of the Claude desktop app (the usual case)** can't leave its worktree, so the user runs the deploy:

1. Ask the user to run `npm run deploy` in Terminal, in `~/Developer/DanceVideos`, and say what to expect:
   - **with a new version:** it waits for CI if it's still running, restarts the app, checks its health and ends with
     "Deployed vX.Y.Z";
   - **without one:** it only pulls, and ends with "no restart, no tag".

   If it stops with a line that starts with `✗`, they paste it here. Then stop until they say it ran.
2. Check from the worktree, after `git fetch origin`:
   - `git merge-base --is-ancestor <the merge's commit> main` succeeds: the main checkout pulled it (every worktree
     shares its `main`; `sh scripts/gh.sh pr view <N> --json mergeCommit` names the commit);
   - with a new version: `curl -s http://localhost:4747/api/version` shows that version and commit,
     `git ls-remote --tags origin vX.Y.Z` lists the tag, and `sh scripts/gh.sh issue view <N> --json state` says
     `CLOSED` for each issue the PR names after `Issue:`.

**A session that can leave its worktree** (ExitWorktree, keeping it) runs `npm run deploy -- --dry-run` and then
`npm run deploy` in the main checkout itself.

What `npm run deploy` does (it stops at the first problem, before changing anything it can't undo):

1. **Preflight:** back on `main` if a rollback left the checkout on a tag; nothing uncommitted; fast-forward to
   `origin/main`; CI green for that commit (it waits for a run in progress, up to 30 minutes); the version not
   tagged yet and present in `CHANGELOG.md`. A merge that changes nothing the app runs (docs, tests, skills) ends
   here: the checkout is up to date, no restart, no tag.
2. **Database copy** (`sqlite3 .backup`) into `<library>/.deploy-backups/`, keeping the last 5.
3. `npm ci` if `package-lock.json` changed since the running release.
4. `scripts/launchd/install-login-item.sh`: build, restart, wait for the app.
5. **Health checks:** `/api/health`, `/api/version` (new version and commit), `/sw.js`, the manifest, no errors in
   the app log since the restart.
6. **Tag** `vX.Y.Z` with the changelog section, push the tag, close the issues named `Issue: #N`.

**A merge without a new version closes no issue:** the script ends before step 6. Its `Issue: #N` issues stay open
until the next release, whose deploy closes the issues of every merge since the previous tag. Leave them open and tell
the user.

## 3. The guide's private page

After every merge, also one whose deploy ended at the preflight, check the page and update it when it's stale: the guide, `scripts/render-guide.ts`, `scripts/lib/markdown.ts` or `scripts/lib/repo-links.ts`
changed since it was made, or an earlier update failed. This never blocks or undoes a deploy: if any step fails, or Claude's page tools
(`claude-artifacts`) aren't available, say so in the report and go on.

All of it works from a worktree, whose files must be the merged ones: with nothing uncommitted, `git fetch origin` and
`git switch --detach origin/main`. The page's record is shared by every worktree.

1. `node scripts/render-guide.ts --out <scratchpad>/working-with-claude.html`; it prints the source hash, the
   recorded page (`slug`) and `stale`. With `"stale":false`, stop here: the page is up to date. If it stops on an
   HTML comment in the guide or a link to a file that isn't in the repository or that `--guide` would refuse, report what it
   names; the page stays as it was.
2. `npm run check:privacy -- --guide <scratchpad>/working-with-claude.html` must pass; otherwise don't publish.
   `--guide` lets the page's links point to this repository's files on GitHub, nothing else, and refuses a page with
   any markup that isn't in `GUIDE_MARKUP` (`docs/process.md` § 10, `scripts/lib/repo-links.ts`).
3. Publish with `publish_files` (as `index.html`). When a page is recorded: `get_artifact` for its `base_version`
   and `list_files` first (the tool asks for it before changing an existing page), then `publish_files` with `slug`
   and `base_version`. Otherwise a new private page titled "Working with Claude on Dance Library", icon `guide`.
4. `node scripts/render-guide.ts --record <slug>`, and give the user the page's link in the report.

## 4. Report

- Success, with a new version: tell the user the version and commit now running, the issue closed, and that
  phones pick it up the next time they open the app (Diagnostics, in the menu, shows the version on each device).
  Offer `/dl-cleanup` for the finished worktree.
- Success, without one: the main checkout is up to date, the app didn't restart, and which issues stay open.
- **Health checks failed:** nothing was tagged. Show the user what failed and offer `/dl-rollback`; it asks before
  touching the database.
- **Preflight failed** (CI red, uncommitted files, behind or ahead of GitHub): fix the cause. Never force-push, never
  commit on `main`, never skip a check.
