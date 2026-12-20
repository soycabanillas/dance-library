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
// At a start the newest row wins (every change writes one, so it is never
// older than the kept value); with none, the kept value stands. Change the tag
// when a note's fields change.
const notes = atom(
  { plugin: 'session-notes', key: 'notes' } as const,
  [],
  { shape: 'notes-3' },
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

const shown = async ($: EngineInterface): Promise<Note[]> =>
  clean(await read($, notes))

// Writes the list into the conversation at once: a named row with no text is
// a notice the model never reads and nobody sees. Best effort: the kept value
// still reaches the conversation at the next turn.
const writeRow = async ($: EngineInterface, list: Note[]): Promise<void> => {
  const isWritten = await $.session
    .append({
      message: { type: 'system', name: 'session-notes.saved', content: [], data: list },
    })
    .then(
      written => !('deny' in written),
      () => false,
    )

  if (!isWritten) {
    $.ui.toast('Notes: saved, but kept only from your next message on.')
  }
}

// The newest list a row holds, or null when the conversation has none since
// its last compaction (or it cannot be read).
const lastRow = async ($: EngineInterface): Promise<Note[] | null> => {
  try {
    const rows = await $.session.messages({ name: 'session-notes.saved', last: 1 })

    const newest = Array.isArray(rows) ? rows[rows.length - 1] : undefined

    return newest === undefined ? null : clean(newest.data)
  } catch {
    return null
  }
}

// Resolves to whether the change was saved. `update` writes only over the
// list it read, and reads again on a miss, so two quick changes both land.
const change = async (
  $: EngineInterface,
  fn: (list: Note[]) => Note[],
): Promise<boolean> => {
  let written: Note[] = []

  try {
    await update(
      $,
      notes,
      list => {
        written = fn(clean(list))

        return written
      },
      { lasts: 'transcript' },
    )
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
    const saved = await lastRow($)
    if (saved !== null) {
      await update($, notes, () => saved, { lasts: 'transcript' }).catch(() => undefined)
    }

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
