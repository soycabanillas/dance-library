---
name: dl-cleanup
description: Tidy the Dance Library repository on this Mac - finished worktrees under .claude/worktrees, local branches whose PRs were merged, stale remote-tracking branches, mockup pages that are done with. Lists the candidates and removes only what the user confirms, never anything with uncommitted work. Use after a deploy, when the user asks to clean up worktrees or branches, or when the monthly check lists candidates.
---

# Clean up

Runbook: docs/runbook.md › Clean up. Nothing here touches the app, the library or GitHub's `main`.

## Steps

1. Run from the main checkout (`~/Developer/DanceVideos`), not from inside a worktree: a session isolated in a
   worktree can't look at the others. A session of the Claude desktop app can't leave its worktree: it asks the user
   to run the commands that touch other worktrees (`git -C <path> status`, `git worktree remove`) in Terminal, in
   `~/Developer/DanceVideos`. Claude Desktop's own worktree clean-up is fine too.
2. Gather:
   - `git worktree list` and, for each, `git -C <path> status --porcelain` (uncommitted work) and its branch;
   - PRs:
     `sh scripts/gh.sh pr list --state all --limit 200 --json number,headRefName,state,mergedAt,closedAt`;
   - local branches: `git branch --format='%(refname:short) %(upstream:track)'`;
   - `git fetch --prune` to forget remote branches GitHub deleted;
   - `node scripts/mockup.ts --list`: the spec gate's mockup pages (branch, IDs, page, when it was last updated; `docs/mockups.md`).
3. A **candidate** is a worktree or branch whose PR was merged (or that has no commits `origin/main` lacks) and that
   has no uncommitted work. Squash-merged branches aren't ancestors of `main`, so go by the PR list. A mockup page is a
   candidate when its branch has no open PR and its last PR was merged or closed (`closedAt`) after the page's time.
   Otherwise it may be waiting at the spec gate (a session's branch can have an old merged PR and a new mockup), or its
   idea was dropped: list it apart and ask which.
4. Show the user the list (path, branch, PR, last commit date) and **ask which to remove**. The build-phase worktrees
   and their `claude/phase-…`/`claude/ig-…` branches are history: they stay until the user says otherwise.
5. Remove what the user confirmed: `git worktree remove <path>` (it refuses if there is uncommitted work: then ask
   again; never `--force` without the user's OK for that worktree), then `git branch -D <branch>`.
6. A mockup page the user confirmed: `delete_artifact` with its slug and title (it can't be undone; Claude asks the
   user again for each one), then `node scripts/mockup.ts --forget <branch>`. Without Claude's page tools, leave it and
   say so. Never delete the guide's page or a page that isn't in the list.
7. Never delete `main`, tags, or branches on GitHub by hand; never push old branches.
