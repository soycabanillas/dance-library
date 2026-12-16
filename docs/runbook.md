# Runbook (outline: filled in after the spec gate)

How to get things done with Dance Library, for you. Each procedure names the skill Claude follows for it, and says
the same thing as that skill. The rules behind them are in `docs/process.md`.

## 0. Working with Claude in Claude Desktop

- Open Claude Desktop › **Code**, choose the folder `~/Developer/DanceVideos`, and turn on **worktree** for the
  session.
- Type what you want: `/dl-new-feature show the song on the card`, `/dl-fix-bug 15` (issue #15), `/dl-small-change …`.
- Spec gate: read the requirement and criteria Claude shows; answer "OK" or say what to change.
- Merge gate: Claude sends the PR link. Read it (on GitHub, also from the phone); say **"merge"** when you're happy.
- Claude merges, deploys, tags, checks health and closes the issue, then reports the new version.
- From the phone: open an issue with the Feature or Bug template; start it later from the Mac with its number.

## 1. Build

| Procedure              | You say                      | Skill                    |
| ---------------------- | ---------------------------- | ------------------------ |
| A new feature          | `/dl-new-feature …` or `#12` | `/dl-new-feature`        |
| A bug fix              | `/dl-fix-bug …` or `#15`     | `/dl-fix-bug`            |
| A small change         | `/dl-small-change …`         | `/dl-small-change`       |
| Changing a requirement | `/dl-change-requirement …`   | `/dl-change-requirement` |

Each: steps, where Claude stops for you, what you check, what "done" means.

## 2. Ship

| Procedure                         | Skill          |
| --------------------------------- | -------------- |
| Deploy (after your "merge")       | `/dl-deploy`   |
| Roll back to the previous version | `/dl-rollback` |
| Clean up old worktrees, branches  | `/dl-cleanup`  |

Each: what the script does, what you see, what to do if a step fails.

## 3. Maintain

| Procedure                                      | Skill                     |
| ---------------------------------------------- | ------------------------- |
| Monthly health check (scheduled, reports only) | `/dl-maintenance`         |
| npm and Node updates                           | `/dl-update-dependencies` |
| Downloads broke (yt-dlp or gallery-dl)         | `/dl-fix-downloads`       |
| Live YouTube and Instagram tests               | `/dl-maintenance`         |
| Disk space                                     | `/dl-maintenance`         |
| Logs: where they are, what's normal            | `/dl-troubleshoot`        |

## 4. Operate

| Procedure                                   | Skill                            |
| ------------------------------------------- | -------------------------------- |
| Backup and restore                          | `/dl-restore-library`            |
| A new phone, or a phone can't reach the app | `/dl-troubleshoot`               |
| Tailscale problems                          | `/dl-troubleshoot`               |
| Sync your Instagram collections             | `/dl-sync-instagram-collections` |
| The Chrome Keychain prompt                  | `/dl-troubleshoot`               |
| Moving to a new Mac                         | `/dl-restore-library`            |

## 5. Reference

- Where things are: the app, the library, logs, the pre-deploy database copies, the login item.
- Versions: how to see which version runs (Diagnostics, `/api/version`), the changelog.
- What's checked where: git hooks, Claude Code hooks, CI, the deploy script.
- The monthly scheduled task: when it runs, what it reports, how to change or pause it.
