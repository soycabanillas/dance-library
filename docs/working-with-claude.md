# Working with Claude on Dance Library

How to ask Claude for a change and what to check at each stop. Open it before you start a session. The rules behind
it are in [docs/process.md](process.md); the step-by-step procedures in [docs/runbook.md](runbook.md).

## 1. Start a session

Every change happens on its own branch in its own copy of the project (a git worktree), never on `main`. A saved
environment does that for you, so a new session is one click.

- **Start:** in Claude Desktop › **Code**, open the environment selector and pick **DanceVideos**. Type your request
  (§ 2). `Cmd+N` starts another session.
- **Check it once:** hover **DanceVideos** in the environment selector, click the gear, **Edit environment**: the
  folder is `~/Developer/DanceVideos` and **Worktree** is on.
- **If it's gone:** environment selector › **New environment** › **Local**, add the folder
  `~/Developer/DanceVideos`, turn on **Worktree**, **Create environment**.
- **From the phone:** turn on **Remote Control** for the session (or by default in Settings › Code, "Use Remote
  Control from your phone and other devices"). In the Claude app, tap **Code** and pick the session: you can read,
  answer Claude's questions and say "merge" from there. The Mac must be on, with Claude Desktop open. The deploy that
  follows is a command you type on the Mac, so the new version waits until you're there.
- **Notes:** the **Notes** button above the prompt box (or `/notes`) opens a notes pane for the session. Write an idea
  down while Claude works, then press **To prompt** to put it in the message box when you're ready; nothing in it
  is sent to Claude until you send it. `/notes some idea` saves one without opening the pane. The notes belong to the
  session in the sidebar: a rewind or `/clear` keeps them all, whatever branch or pull request the session is on
  (in a terminal, they belong to the folder). In the Code tab, after a rewind or `/clear` the button is gone until your
  next message; type `/notes` to bring it back without Claude answering. It is a plug-in of its own, installed once on
  the Mac for every project, not part of this one: it is a private repository named `session-notes`, in the same GitHub
  account, cloned into `~/.claude/skills/session-notes` (its README has the limits).

The labels can move between app versions; the steps stay the same.

## 2. Which skill

Start every request with a skill. Typing `/dl-` lists them all. Not sure? Type `/dl-help` and say what you want: it
asks one question if it needs to and starts the right skill.

| You want to…                                              | Type                                     | Stops for you                     |
| --------------------------------------------------------- | ---------------------------------------- | --------------------------------- |
| add something new the app should do                       | `/dl-new-feature …` or `… 12`            | spec gate, then merge gate        |
| fix something that doesn't work as it should              | `/dl-fix-bug …` or `… 15`                | merge gate                        |
| change wording, layout, docs, a test or tooling           | `/dl-small-change …`                     | merge gate                        |
| make something work differently, or remove it             | `/dl-change-requirement …`               | spec gate, then merge gate        |
| ship a PR you approved                                    | say **merge** (Claude runs `/dl-deploy`) | —                                 |
| go back to the previous version                           | `/dl-rollback`                           | asks before touching the database |
| find out why the app or a phone misbehaves                | `/dl-troubleshoot …`                     | asks before restarting anything   |
| downloads or collection refreshes fail                    | `/dl-fix-downloads`                      | merge gate if code must change    |
| back up, restore, or set up a new Mac                     | `/dl-restore-library`                    | asks before replacing anything    |
| sync your Instagram saved collections                     | `/dl-sync-instagram-collections`         | stops at any Instagram check      |
| update npm packages and Playwright                        | `/dl-update-dependencies`                | merge gate                        |
| a health check now (it also runs on the 1st of the month) | `/dl-maintenance`                        | reports only                      |
| check that the guides and specs still match the app       | `/dl-maintenance`                        | reports only                      |
| tidy old worktrees, branches and mockup pages             | `/dl-cleanup`                            | asks which to remove              |
| not sure                                                  | `/dl-help`                               | —                                 |

`/dl-review` runs by itself before every merge gate; you can also type `/dl-review 12` for any PR.

## 3. A good request

Claude does better with a few facts than with a long story. Include:

- **The issue number**, if there is one (`/dl-fix-bug 15`). Ideas from the phone go in a GitHub issue first.
- **What you see**, and **what you expected** instead.
- **Where:** the screen (Library, a video, Practice, Collections, Settings › …) and the steps to get there.
- **Which device and browser:** the Mac in Safari or Chrome, the iPhone, the Android phone; installed app or browser
  tab.
- **How often:** every time, sometimes, since a version (Diagnostics, in the menu, shows it).
- **Nothing personal:** describe collections, accounts and videos ("a saved collection with 40 posts") instead of
  pasting names, links or screenshots that show them.

### Templates

A bug:

```text
/dl-fix-bug
Where: <screen>, on <device and browser>, version <from Diagnostics>.
Steps: 1. … 2. … 3. …
I see: …
I expected: …
How often: every time / sometimes / since <version>.
```

A new feature:

```text
/dl-new-feature
I want to: <what you'd do in the app, in your words>.
Because: <why it matters when you practise>.
On: the Mac / the phones / both.
Done when: <what you'd check to say it works>.
Not needed: <anything you don't want>.
```

A small change:

```text
/dl-small-change
On <screen>, change <what> to <what>. Both languages.
```

Changing how something works:

```text
/dl-change-requirement
Now: <what the app does today>.
Instead: <what it should do>.
Why: <reason>.
```

Something broke on a phone or the Mac:

```text
/dl-troubleshoot
On <device>: <what happens>, since <when>. The Mac is <on/asleep>, Tailscale is <on/off>.
```

## 4. The gates

### Spec gate (new features and requirement changes)

Claude stops and shows the requirement and its acceptance criteria. Check:

- it says what you want, in words you'd use;
- each criterion is something you could check yourself in the app (each has its own number, such as `ORG-4.1`,
  which the tests name);
- nothing you need is missing, and nothing you don't want is in it.

When the change shows on a screen, Claude also sends a **mockup**: a private page with the new screens in a phone frame
and a Mac frame, in the app's own colours and sizes. Click through it, on the phone too, and check:

- what you need is on the screen, where you'd look for it, with words you understand;
- it's comfortable on the phone: the buttons you'd use while practising are easy to reach.

It's a drawing with sample data, so nothing you press is saved. Claude builds what the criteria say: if something you
like in the picture isn't in them, ask for it to be written down.

Answer **OK** to build it, or say what to change; Claude updates the same page.

### Merge gate (every change)

Claude sends the pull request (PR) link and a short summary. Check:

- **What changes and why**, in plain words, and the version (only app changes get one);
- **How it was tested**: `npm run verify` on the Mac, CI green, the phones if they're affected;
- **Independent review**: the counts (found, fixed, left in which issue). Every serious finding the PR caused is
  already fixed and its fix reviewed; Claude names any it answered as a false alarm. The reviewers' own words are
  comments on the PR;
- **Pictures**, when a screen changed or was added: Claude shows the old and new picture of each one. They come
  from CI's screenshot tests, drawn by Linux Chromium with Linux fonts, so the letters look a little different from
  your Mac and phones; check the layout and the content, and say so if a screen changed that shouldn't have. Claude
  asks before downloading new pictures from CI;
- **Decisions you should know about** and **Left for later** (issue numbers, or "Nothing").

Before this gate Claude asks you about the review in two cases only: at once, when a fix needs a new or changed
acceptance criterion or a choice between behaviours you'd notice; and when the fourth review round still finds
something serious, where you choose how to go on. It never asks whether to fix a bug the PR caused.

Say **merge** to ship it. Anything else ("change X first", a question) keeps it open. The merge takes exactly the
commit that CI and the reviewers saw: Claude Code refuses it while the review doesn't cover the PR's last commit, and
GitHub refuses it if a commit was pushed after the check.

### After "merge"

Claude merges, then asks you to run `npm run deploy` in Terminal, in `~/Developer/DanceVideos` (a session of the desktop
app can't run it there itself). It updates the app, checks its health, tags the version and closes the issue; a change
without a new version is only pulled, and its issue stays open until the next release. Tell Claude when it ends (if it
stops, paste everything from the first `✗`): it checks the result and tells you the version now running. Phones pick it up
the next time you open the app (Diagnostics, in the menu, shows the version on each device). If something is wrong,
`/dl-rollback`.

## 5. Reviewing a PR from the phone

In the GitHub app (repository `dance-library`, tab **Pull requests**):

1. **The description** (first tab): what changed, how it was tested, the review section and what's left.
2. **Checks:** a green tick next to the last commit. A red cross means don't merge yet.
3. **Comments:** the independent reviewers' findings, as they wrote them.
4. **Files changed:** skim it.

Then go back to Claude and say **merge**. Merging from the GitHub app skips the deploy: always say it to Claude.

## 6. Plan mode, models and parallel sessions

- **Plan mode** (the mode selector under the prompt box, or `Cmd+Shift+M`): Claude reads and proposes a plan but
  doesn't edit files until you accept it. The skills already stop at the spec gate, so you rarely need it. Use it for
  a big refactor, a bug nobody understands yet, or "explain how this works before we change it".
- **Model and effort** (the model picker at the right of the row under the prompt box; `Cmd+Shift+I` for the model,
  `Cmd+Shift+E` for the effort):

| Kind of task                                            | Model  | Effort                                              |
| ------------------------------------------------------- | ------ | --------------------------------------------------- |
| New feature, requirement change, anything architectural | Opus   | high                                                |
| Bug fix                                                 | Opus   | high (medium if it's obvious)                       |
| Small change, wording, docs                             | Sonnet | medium                                              |
| Dependency update                                       | Sonnet | medium (Opus if a major version needs code changes) |
| Troubleshooting, health check, a question about the app | Sonnet | medium                                              |
| A quick lookup ("which version runs on the Mac?")       | Haiku  | low                                                 |

`/dl-review` picks its own reviewers: the rules reviewer runs on a model other than the session's (Fable; Opus when
the session itself runs on Fable; Sonnet if neither can be).
Keep `max` effort for something a `high` attempt couldn't solve.

- **Parallel sessions:** one session per change, each in its own worktree (the environment does that). Two sessions
  are fine when they touch different things (a bug on the player and a docs fix); not when they change the same screen
  or files. Only one PR is merged and deployed at a time. Option-click a session in the sidebar (or right-click ›
  Open in › Split view) to see two side by side.
- **Browser tests take turns.** They use fixed ports, so only one session at a time can run them (`npm run verify`
  or `npm run test:e2e`):
  - `chrome` 4799, `webkit` 4797, `iphone` 4796, `pixel` 4795 (`playwright.config.ts`);
  - 4794 for the screenshot tests, which run only in CI (`playwright.visual.config.ts`);
  - 4798 and 4800 for the backup tests' second servers;
  - 4748 and 5173 for `npm run dev`.

  A run started while another session's run is going waits its turn and starts by itself when that one ends, also if
  it crashed. While it waits it prints which session it waits for: its branch, its folder and since when. If its own
  session ends while it waits, it stops waiting. Parallel sessions are fine for writing code, specs and reviews, but
  their browser-test runs go one after the other, so a session can be ready for "merge" later than you expect. A
  session whose branch is older than this lock, or that starts Playwright directly, takes no turn: a run that meets
  it still stops at once ("… is already used"), and the session runs it again.

- **A busy Mac slows every session.** Another project's tests or the iOS Simulator can load the Mac so much that the
  pre-commit hook's git checks time out. Close what you don't need before starting several sessions.

## 7. Never

- **Never skip a skill.** "Just change this quickly" without one skips the branch, the tests and the review.
- **Never say "merge" without looking** at the PR: the checks, the review comments, what's left.
- **Never merge on GitHub yourself:** Claude merges only the commit that was reviewed, and the deploy follows from there.
- **Never put personal data** in issues, prompts or screenshots: collection names, usernames, links to your saved
  posts, Tailscale names, emails.
- **Never ask Claude to bypass a check:** no `--no-verify`, no force-push, no editing `main`, no deleting tests.
  When a check fails, the fix is the cause, not the check.
- **Never allow a "merge" prompt you didn't ask for:** if Claude Code asks to allow `gh pr merge` and you didn't say
  "merge" for that PR, deny it.

## 8. Where things are

On this guide's private page, the links open the documents on GitHub (signed in to your account: the repository is
private). You can also read them in the project folder on the Mac, `~/Developer/DanceVideos`, or in the GitHub app on
the phone: repository `dance-library` › **Code** › `docs`.

- [docs/runbook.md](runbook.md): every procedure, step by step.
- [docs/process.md](process.md): the rules (gates, versions, deploy, compatibility, privacy).
- [docs/requirements.md](requirements.md) and [docs/specs/](specs/): what the app does, and how each piece is checked.
- [docs/architecture.md](architecture.md): how the code is built, the layer rules lint checks, and recipes for the usual changes.
- [docs/design.md](design.md): how the app looks: colours, spacing, type and touch sizes.
- [docs/testing.md](testing.md): how the app is tested: unit, integration, E2E and screenshot tests.
- [docs/mockups.md](mockups.md): how Claude makes the spec gate's mockup.
- [CHANGELOG.md](../CHANGELOG.md): what changed in each version.
