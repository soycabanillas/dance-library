# session-notes

A mod for the Claude desktop app's Code tab: a notes pane for each session. The user
writes an idea down while reading a session and brings it to the chat later, so the
agent's current answer keeps its focus. Nothing in the pane is sent to Claude until the
user presses "To prompt" and sends the message themself.

It is not a skill: there is no `SKILL.md`. Claude Code loads a folder under
`.claude/skills/` that holds a `.claude-plugin/plugin.json` as a plug-in. In a worktree
session it is read from the **main checkout**, so a change here takes effect once it is
on `main` and the main checkout has it.

## What it adds

- A "Notes" button above the prompt box, with the count of pending notes.
- `/notes` opens the pane; `/notes some idea` saves the idea without opening it.
- In the pane: a field to write a note (Enter saves), and on each note "To prompt"
  (adds it after the draft in the message box), "Edit" and "Delete".

Notes are kept per session, in the mod's own store under `~/.claude`, not in the repo.

## Limits

- It needs the Claude Code build the desktop app ships (2.1.335 when written). An older
  `claude` in a terminal logs "Failed to load hooks for session-notes" and runs without it.
- The mod API is early access and can change between releases.
- Notes are plain text on this computer and are never cleaned up: the notes of an old
  session stay in the store. Do not paste a secret into one.
- If the saved notes cannot be read or written, a toast says so and nothing is
  changed: the pane shows no notes until they can be read, and never writes an
  empty or older list over the stored one.
- A session that gets a new id (`/clear`, `/resume`, `/branch`) shows that session's
  own list: empty for a new one. The earlier notes stay under the old session, and
  come back when it is resumed. A rewind keeps the id, and the notes.

## Checking a change

There is no CI for it. With the desktop app's own `claude` binary:

```bash
claude plugin validate .claude/skills/session-notes
claude plugin test .claude/skills/session-notes
```
