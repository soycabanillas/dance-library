---
name: dl-help
description: Not sure which Dance Library skill fits? Asks the user what they want to do (build something new, fix something broken, change wording or layout, change how something works, ship or undo a release, a problem with the app or a phone, backups, maintenance, Instagram collections) and starts the right dl- skill with their words, following docs/working-with-claude.md. Use when the user types /dl-help, asks which skill or command to use, or describes a task without naming a skill.
---

# Which skill?

Runbook: docs/runbook.md › Which skill. The guide for the user is `docs/working-with-claude.md`.

## Steps

1. If the user already said what they want (in the message or as `/dl-help <words>`), pick the skill from the table
   below without asking. If it's ambiguous, ask **one** question with AskUserQuestion, at most four options, worded
   as the user would say them (for example "Something new the app should do", "Something is broken", "Change wording,
   layout or docs", "Change how something works"); "Other" lets them type.
2. Start the skill with the Skill tool, passing the user's own words (and the issue number, if they gave one) as its
   arguments. Say in one line which skill you started and why. Then follow that skill; this one is done.
3. If nothing fits, say so and point to `docs/working-with-claude.md` › "Which skill".

| The user wants to…                                             | Skill                            |
| -------------------------------------------------------------- | -------------------------------- |
| add something new the app should do (a new requirement)        | `/dl-new-feature`                |
| fix something that doesn't work as it should                   | `/dl-fix-bug`                    |
| change wording, layout, a refactor, a test, docs or tooling     | `/dl-small-change`               |
| make an existing behaviour work differently, or remove it      | `/dl-change-requirement`         |
| review a PR independently                                      | `/dl-review`                     |
| merge and ship a PR they said "merge" to                       | `/dl-deploy`                     |
| go back to the previous version                                | `/dl-rollback`                   |
| tidy old worktrees, branches and mockup pages                  | `/dl-cleanup`                    |
| run the monthly health check, or see whether docs match code   | `/dl-maintenance`                |
| update npm packages or Playwright                              | `/dl-update-dependencies`        |
| fix downloads, links or collection refreshes that fail         | `/dl-fix-downloads`              |
| find out why the app or a phone misbehaves; logs; Keychain     | `/dl-troubleshoot`               |
| back up, restore, or move to a new Mac                         | `/dl-restore-library`            |
| sync the Instagram saved collections                           | `/dl-sync-instagram-collections` |

Never start `/dl-deploy` or `/dl-rollback` from here without the user's explicit words for it ("merge", "roll
back"): those skills have their own gates.
