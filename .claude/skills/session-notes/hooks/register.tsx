import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Note } from '../types'

const PANE = 'session-notes'
const TITLE = 'Notes'

// The notes go with the conversation, not a session id: the desktop app runs a
// new Claude Code session after each rewind or clear of the same sidebar
// session. Two copies, each written on every change:
// - this value, kept with the conversation (`lasts: 'transcript'`): a fork or
//   a resume brings it back, a rewind puts back the list as it stood, a
//   compaction carries it, `/clear` starts without it. The engine writes it
//   into the conversation only once per turn;
// - a hidden row holding the list (SAVED), written into the conversation at
//   once, so a note saved while Claude is idle outlasts a quit or a rewind.
//   Rows behind the last compaction cannot be read back.
// Each change numbers itself: the number is kept with the list in one value,
// written by one `update`, and the row carries the same pair. At a start the
// highest-numbered row wins when its number is above the kept one (a row that
// could not be written leaves the kept value newer); with no row, the kept
// value stands. Change the tag when a note's fields change.
const notes = atom(
  { plugin: 'session-notes', key: 'notes' } as const,
  { count: 0, notes: [] },
  { shape: 'notes-4' },
)

// A save draws the new-note field under another key: a field keeps what the
// person typed until another one is drawn, so the old text goes with the old
// field.
const saves = atom({ plugin: 'session-notes', key: 'saves' } as const, 0)
const editing = atom({ plugin: 'session-notes', key: 'editing' } as const, null)

const isNote = (one: unknown): one is Note => {
  if (typeof one !== 'object' || one === null) {
    return false
  }
  const note = one as Record<string, unknown>

  return (
    typeof note.id === 'string' &&
    typeof note.text === 'string' &&
    typeof note.createdAt === 'number' &&
    typeof note.isDone === 'boolean'
  )
}

// A kept list comes back from the conversation file, which can be edited:
// only well-formed notes are drawn or written back.
const clean = (value: unknown): Note[] =>
  Array.isArray(value) ? value.filter(isNote) : []

type Kept = { count: number; notes: Note[] }

// A kept value as it comes back, made safe to draw and to write back.
const kept = (value: unknown): Kept => {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as {
    count?: unknown
    notes?: unknown
  }

  return { count: typeof raw.count === 'number' ? raw.count : 0, notes: clean(raw.notes) }
}

const shown = async ($: EngineInterface): Promise<Note[]> =>
  kept(await read($, notes)).notes

// Writes the list into the conversation at once: a named row with no text is
// a notice the model never reads and nobody sees. Best effort: the kept value
// still reaches the conversation at the next turn.
const writeRow = async ($: EngineInterface, row: Kept): Promise<void> => {
  const isWritten = await $.session
    .append({
      message: {
        type: 'system',
        name: 'session-notes.saved',
        content: [],
        data: row,
      },
    })
    .then(written => typeof written === 'object' && written !== null && !('deny' in written))
    .catch(() => false)

  if (!isWritten) {
    $.ui.toast('Notes: saved, but kept only from your next message on.')
  }
}

// The well-formed row of the highest change number (two quick changes
// may land their rows out of order), null when the conversation has none
// since its last compaction, or 'unreadable'.
const lastRow = async ($: EngineInterface): Promise<Kept | null | 'unreadable'> => {
  try {
    const rows = await $.session.messages({ name: 'session-notes.saved' })
    if (!Array.isArray(rows)) {
      return 'unreadable'
    }
    let best: Kept | null = null
    for (const one of rows) {
      const data = one.data as { count?: unknown; notes?: unknown } | undefined
      if (
        typeof data?.count === 'number' &&
        Array.isArray(data.notes) &&
        // A row whose notes are all malformed is passed over; a row with some
        // good notes keeps them, as the kept value does.
        (data.notes.length === 0 || clean(data.notes).length > 0) &&
        // On a tie the later row wins.
        (best === null || data.count >= best.count)
      ) {
        best = { count: data.count, notes: clean(data.notes) }
      }
    }

    return best
  } catch {
    return 'unreadable'
  }
}

// A row newer than the kept value whose list could not be shown at the last
// load (this session's, not kept): the next change builds on its list and is
// numbered above it, so its notes are neither dropped nor outranked.
const unshown = atom({ plugin: 'session-notes', key: 'unshown' } as const, null)

const UNREAD = 'Notes: the latest notes could not be loaded; the list shown may be older.'

// Shows the newest row's list unless the kept value is as new or newer.
const restore = async ($: EngineInterface): Promise<void> => {
  const row = await lastRow($)
  await update($, unshown, () => null).catch(() => undefined)
  if (row === 'unreadable') {
    $.ui.toast(UNREAD)
  } else if (row !== null && row.count > kept(await read($, notes)).count) {
    await update($, notes, current => (row.count > kept(current).count ? row : current), {
      lasts: 'transcript',
    }).catch(async () => {
      await update($, unshown, () => row).catch(() => undefined)
      $.ui.toast(UNREAD)
    })
  }
}

// Resolves to whether the change was saved. `update` writes only over the
// list it read, and reads again on a miss, so two quick changes both land.
const change = async (
  $: EngineInterface,
  fn: (list: Note[]) => Note[],
): Promise<boolean> => {
  let written: Kept = { count: 0, notes: [] }
  // The time, so a change outranks every row written before it, even rows
  // that could not be read; never below the numbers already seen.
  const time = await $.clock.now()
  const behind = kept(await read($, unshown))
  const save = (isOnBehind: boolean) =>
    update(
      $,
      notes,
      current => {
        const own = kept(current)
        const before = isOnBehind && behind.count > own.count ? behind : own
        written = {
          count: Math.max(before.count + 1, behind.count + 1, time),
          notes: fn(before.notes),
        }

        return written
      },
      { lasts: 'transcript' },
    )

  // On the unshown row's notes first; if that list cannot be kept either (too
  // long), on the kept one, and the unshown notes are dropped.
  try {
    await save(true).catch(() => save(false))
    await update($, unshown, () => null).catch(() => undefined)
  } catch {
    $.ui.toast('Notes: the note could not be saved.')

    return false
  }
  await writeRow($, written)

  return true
}

// Resolves to whether the note was added and saved.
const add = async ($: EngineInterface, text: string): Promise<boolean> => {
  const trimmed = text.trim()

  if (trimmed === '') {
    return false
  }
  const now = await $.clock.now()
  const isSaved = await change($, list => {
    // Two notes never share an id, even saved in the same millisecond after a
    // delete: the buttons of a note are found by it.
    let serial = list.length
    while (list.some(one => one.id === `${now}-${serial}`)) {
      serial += 1
    }

    return [
      ...list,
      { id: `${now}-${serial}`, text: trimmed, createdAt: now, isDone: false },
    ]
  })

  // Only a saved note empties its field; an unsaved one stays to try again.
  if (isSaved) {
    await update($, saves, count => count + 1).catch(() => undefined)
  }

  return isSaved
}

// An edit left blank changes nothing: deleting is its own button. One that
// cannot be saved stays open with what was typed.
const rewrite = async (
  $: EngineInterface,
  id: string,
  text: string,
): Promise<void> => {
  const trimmed = text.trim()

  if (
    trimmed !== '' &&
    !(await change($, list =>
      list.map(one => (one.id === id ? { ...one, text: trimmed } : one)),
    ))
  ) {
    return
  }
  await update($, editing, () => null)
}

const remove = async ($: EngineInterface, id: string): Promise<void> => {
  if (await change($, list => list.filter(one => one.id !== id))) {
    await update($, editing, now => (now === id ? null : now))
  }
}

// Puts the note after whatever the prompt box holds, never over it, and sends
// nothing: the person decides when it goes.
const bring = async ($: EngineInterface, note: Note): Promise<void> => {
  const box = await $.prompt.read()
  const lead = box.text === '' || box.text.endsWith('\n') ? '' : '\n'
  const filled = await $.prompt.fill({ text: `${lead}${note.text}`, mode: 'append' })

  if (!filled.isFilled) {
    $.ui.toast('The prompt box is busy: the note stays in the list.')

    return
  }
  await change($, list =>
    list.map(one => (one.id === note.id ? { ...one, isDone: true } : one)),
  )
}

const open = ($: EngineInterface) =>
  $.ui.open({ id: PANE, title: TITLE, focus: true })

export const register: Register = on => {
  // A resume, clear, branch or rewind inside a running terminal session swaps
  // the conversation without a start: once the swap has landed (kept values
  // included), show the new conversation's newest row and close any edit.
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    if (typeof result !== 'object' || result === null || 'skip' in result) {
      return result
    }
    await restore($).catch(() => undefined)
    await update($, editing, () => null).catch(() => undefined)

    return result
  })

  on('session.start', async ($, e, next) => {
    // The session starts whatever happens here. A kept list has come back
    // before this runs; a row written after it replaces it.
    try {
      await $.command.register({
        name: 'notes',
        description: 'Open the notes of this session',
      })
    } catch {
      $.ui.toast('Notes: the /notes command could not be added.')
    }
    await restore($).catch(() => undefined)

    return next(e)
  })

  on('command.run', { command: 'notes' }, async ($, e) => {
    // `/notes some idea` writes the idea down without opening anything.
    if (e.args.trim() !== '') {
      const isAdded = await add($, e.args)

      return {
        text: isAdded ? 'Note saved.' : 'The note could not be saved.',
        isTextDisplayOnly: true,
      }
    }
    await open($)

    return { text: 'Notes opened.', isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }
    const { Box, Button } = $.ui.resolve(e)
    const pending = (await shown($)).filter(note => !note.isDone).length

    return (
      <Box>
        <Button
          key="open-notes"
          plain
          label={pending === 0 ? 'Notes' : `Notes (${pending})`}
          onPress={() => open($)}
        />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const list = await shown($)
    const fieldKey = `new-note-${await read($, saves)}`
    const edited = await read($, editing)
    const pending = list.filter(note => !note.isDone)
    const done = list.filter(note => note.isDone)

    return (
      <Box flexDirection="column" gap={1}>
        <Input
          key={fieldKey}
          placeholder="Write a note for later"
          submitLabel="save"
          rows={3}
          autoFocus
          onSubmit={text => add($, text)}
        />
        {list.length === 0 && (
          <Text dimColor>
            No notes in this session yet. Nothing here is sent to Claude.
          </Text>
        )}
        {pending.map(note =>
          note.id === edited ? (
            <Box flexDirection="column">
              <Input
                key={`edit-${note.id}`}
                value={note.text}
                submitLabel="save"
                rows={3}
                autoFocus
                onSubmit={text => rewrite($, note.id, text)}
              />
              <Box gap={1}>
                <Button
                  key={`cancel-${note.id}`}
                  label="Cancel"
                  onPress={() => update($, editing, () => null)}
                />
              </Box>
            </Box>
          ) : (
            <Box flexDirection="column">
              <Text>{note.text}</Text>
              <Box gap={1}>
                <Button
                  key={`bring-${note.id}`}
                  label="To prompt"
                  onPress={() => bring($, note)}
                />
                <Button
                  key={`edit-button-${note.id}`}
                  label="Edit"
                  onPress={() => update($, editing, () => note.id)}
                />
                <Button
                  key={`delete-${note.id}`}
                  label="Delete"
                  onPress={() => remove($, note.id)}
                />
              </Box>
            </Box>
          ),
        )}
        {done.length > 0 && <Text dimColor>Brought to the chat</Text>}
        {done.map(note => (
          <Box flexDirection="column">
            <Text dimColor>{note.text}</Text>
            <Box gap={1}>
              <Button
                key={`restore-${note.id}`}
                label="Pending again"
                onPress={() =>
                  change($, all =>
                    all.map(one =>
                      one.id === note.id ? { ...one, isDone: false } : one,
                    ),
                  )
                }
              />
              <Button
                key={`delete-${note.id}`}
                label="Delete"
                onPress={() => remove($, note.id)}
              />
            </Box>
          </Box>
        ))}
      </Box>
    )
  })
}
