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

Notes are kept with the conversation, in its transcript under `~/.claude`, not in the
repo. In the Code tab one sidebar session can run as several Claude Code sessions (a new
one after each rewind or `/clear`); the notes follow the conversation through them:

- A rewind puts back the list as it stood at that point: notes added later go.
- `/clear` starts an empty list.
- Every change is written into the conversation at once, as a hidden row holding the
  list (Claude never reads it, and it is not shown), so a note saved while Claude is idle
  outlasts a quit or a rewind. The list is also kept as a value the engine carries
  through a compaction, which hidden rows older than it do not outlast.
- If, when the notes are loaded (at a start, or after a resume, `/clear` or rewind in a
  terminal), the hidden rows cannot be read or the newest one's list cannot be kept, a
  toast says the list shown may be older. Changes are then off until the notes are loaded
  again (in the Code tab: quit the app and reopen the session), so a note saved now never
  hides the notes that could not be loaded. If loading keeps failing (a newest list too
  long to keep, say), changes stay off for that conversation; `/clear` starts an empty
  list, and the earlier notes stay in the conversation's transcript.
- Each change adds one hidden row with the whole list, so the transcript grows by one
  copy of the list per change until a compaction.

## Limits

- It needs the Claude Code build the desktop app ships (checked with 2.1.353). An older
  `claude` in a terminal logs "Failed to load hooks for session-notes" and runs without it.
- The mod API is early access and can change between releases.
- Notes are plain text in the conversation's transcript: Claude can read that file with
  its own tools, and anyone who can edit it can change them. Do not paste a secret into
  one. A note that comes back malformed is left out.
- If a note cannot be saved, a toast says so, and the text stays in its field.
- A change made in the moment the notes are still loading (just after a start, or a resume, `/clear`
  or rewind in a terminal) is refused with a toast saying so; try again once they have loaded.
- What is typed in a field and not saved is lost when the app redraws the pane (another
  session opened, a rewind, a `/clear`).
- A list holds at most 100,000 characters (the engine's limit for a kept value).
- Notes saved before version 0.2.0 were kept per session id in the mod's store under
  `~/.claude`; they are not read any more, but they stay there as plain text.

## Checking a change

There is no CI for it. With the desktop app's own `claude` binary:

```bash
claude plugin validate .claude/skills/session-notes
claude plugin test .claude/skills/session-notes
```
