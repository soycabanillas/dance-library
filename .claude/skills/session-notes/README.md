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

Notes belong to the session as the sidebar shows it, not to one conversation: in the
Code tab one sidebar session runs as several Claude Code sessions (a new one after each
rewind or `/clear`), in whatever folder, branch or pull request it works on. The app names
the sidebar session to Claude Code, and the notes are kept under that name:

- A rewind or `/clear` keeps every note, whatever point the rewind goes back to, and undoes
  none: a note added or deleted after that point stays so.
- Another sidebar session, a fork included, has its own list.
- Outside the app (`claude` in a terminal) the notes belong to the folder the session started
  in: every terminal session started there shares them.
- They are kept in the mod's own store under `~/.claude/plugins/store/`, never in the
  repository. Every change is made on the list as it stands there, so two sessions that
  share a list (or a session reopened while the old one ends) never undo each other's change.
- A list nobody changed in 180 days is dropped at the next start of any session.

## Limits

- It needs the Claude Code build the desktop app ships (checked with 2.1.353). An older
  `claude` in a terminal logs "Failed to load hooks for session-notes" and runs without it.
- The mod API is early access and can change between releases.
- Notes are plain text in a file under `~/.claude`: Claude can read that file with its own
  tools, and anyone who can edit it can change them. Do not paste a secret into one. A note
  that comes back malformed is left out.
- If a note cannot be saved, a toast says so, and the text stays in its field.
- "To prompt" of a note brought, rewritten or deleted meanwhile (by a second press, or by
  another session sharing the list), and an edit of a note brought or rewritten meanwhile,
  are refused with a toast, and the list is read again; the typed text of such an edit is
  lost. An edit of a note deleted meanwhile is saved as a new note. Delete and "Pending
  again" go by the note alone, whatever changed meanwhile.
- In the Code tab, after a rewind or `/clear` the button and the pane are gone until the
  session runs again: the app stops the session's Claude Code and starts the next one only
  at the next message, and nothing of a plug-in is drawn before that. Typing `/notes` is
  such a message that Claude does not answer: it runs in Claude Code, opens the pane and
  brings the button back, with every note (seen in the desktop app with Claude Code
  2.1.353: `/notes` sent right after a rewind opened the pane, and Claude did not answer).
- What is typed in a field and not saved is lost when the app redraws the pane (another
  session opened, a rewind, a `/clear`).
- A change another session makes to a shared list shows here at the next `/notes`, start or
  change.
- The store holds at most 4 MiB, all sessions together (the notes of version 0.1 below
  included); past that, a change says it could not be saved.
- Notes saved by version 0.2 were kept with the conversation and are not read any more;
  they stay in the conversation's transcript. Those of version 0.1 (kept per Claude Code
  session, under keys starting `notes:`) stay in the store as plain text, unread.

## Checking a change

There is no CI for it. With the desktop app's own `claude` binary:

```bash
claude plugin validate .claude/skills/session-notes
claude plugin test .claude/skills/session-notes
```
