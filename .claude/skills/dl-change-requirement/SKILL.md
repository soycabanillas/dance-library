---
name: dl-change-requirement
description: Change how an existing Dance Library requirement works, or remove one, following the project protocol (docs/process.md). Edits the requirement and its acceptance criteria and stops for the user's OK (spec gate), then changes tests and code on a branch, opens a PR and stops for the user's "merge". Use when the user wants an existing behaviour to work differently, when a bug fix turns out to need different behaviour than the spec, or on /dl-change-requirement.
---

# Changing a requirement

Runbook: docs/runbook.md › Changing a requirement. Rules: `docs/process.md` § 5.

## 1. Spec (then STOP)

1. Worktree and branch (§ 3): keep the session's branch, or create `change/<issue>-<slug>`. If the change starts
   from an issue that has no priority or kind label yet, set both (§ 4).
2. Edit the requirement where it is in `docs/requirements.md` and mark it `_(changed in X.Y.0)_`; add one line to
   § 12's change list saying what changed and why. Removing it: strike it through and mark `_(removed in X.Y.0)_`.
3. Update its acceptance criteria in `docs/specs/<area>.md` (§ 5 › Numbered criteria): an edited criterion keeps its
   number, a new one takes the next free number, and a removed one's number is never used again.
4. **Mockup**, when the change shows on a screen: follow `docs/mockups.md`, with the screen as it is now next to the
   new one. Write down as a criterion anything the drawing settles.
5. **Spec gate:** show the user the old and the new wording and criteria side by side and the mockup's link (or "no
   mockup" and why), and **stop until they say OK**.

## 2. Build

1. Change the tests to the new criteria first (they fail), then the code, following the layer rules and recipes of
   `docs/architecture.md`. A test that goes away because its
   requirement changed is named in the PR; no other test is weakened, skipped or deleted.
2. Keep the compatibility rules (§ 9). A change the previous phone app can't handle is done over two releases.
3. Bump the **minor** version and write the `CHANGELOG.md` section (**Changed** or **Removed**).
4. `npm run verify` green; commit through the hook.

## 3. PR (then STOP)

- `sh scripts/gh.sh pr create --base main --title "change: <what now works differently> (<ID>)" --body-file <file>`
  with the template; bind it in Claude Desktop; fix CI properly. If the job "Screenshots (Linux)" fails because a screen
  changed on purpose, look at its differences, then ask the user's OK to download the new pictures and commit them
  (`docs/testing.md` › Screenshots); never for a screen the change wasn't meant to touch.
- **Independent review:** once everything is pushed (verify green; CI may still run), run `/dl-review <N>` and act
  on its findings as its step 4 says (every serious one the PR caused is fixed and the fix reviewed; what's left
  goes into an issue), until `npm run check:pr -- <N>` passes. The merge-gate message gives the review's counts
  (found, fixed, left in which issue).
- **Merge gate:** send the link and **stop until the user says "merge"**. When pictures changed or were added, name
  those screens in the description and show the user the old and new picture of each (of a new screen, its picture).
  Then `/dl-deploy`.
