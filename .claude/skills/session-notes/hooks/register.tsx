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
// since its last compaction, or 'unreadable'; `top` is the highest number any
// row carries, well-formed or not.
type Loaded = { best: Kept | null; top: number }
const lastRow = async ($: EngineInterface): Promise<Loaded | 'unreadable'> => {
  try {
    const rows = await $.session.messages({ name: 'session-notes.saved' })
    if (!Array.isArray(rows)) {
      return 'unreadable'
    }
    let best: Kept | null = null
    let top = 0
    for (const one of rows) {
      const data = one.data as { count?: unknown; notes?: unknown } | undefined
      if (typeof data?.count === 'number' && data.count > top) {
        top = data.count
      }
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

    return { best, top }
  } catch {
    return 'unreadable'
  }
}

// 'loading' while the notes load, 'failed' when the last load could not read
// the rows or keep the newest one's list, null otherwise (this session's, not
// kept). Changes are refused while it is set: a change built on an older list
// would outrank notes nobody sees.
const blocked = atom(
  { plugin: 'session-notes', key: 'blocked' } as const,
  null as 'loading' | 'failed' | null,
)

// The highest number a row of this conversation carried at the last load
// (this session's, not kept): a change is numbered above it, so a row the
// load passed over never outranks the change.
const seen = atom({ plugin: 'session-notes', key: 'seen' } as const, 0)

const LOADING = 'Notes: still loading the notes; try again in a moment.'

const UNREAD =
  'Notes: the latest notes could not be loaded; the list shown may be older, and changes are off until the notes are loaded again.'

// Shows the newest row's list unless the kept value is as new or newer.
const restore = async ($: EngineInterface): Promise<void> => {
  // Changes are off while the notes load, and come back on only once the
  // newest list is shown.
  const settle = (state: 'loading' | 'failed' | null) =>
    update($, blocked, () => state).then(
      () => true,
      () => false,
    )
  const block = async () => {
    const isOff = await settle('failed')
    $.ui.toast(isOff ? UNREAD : 'Notes: the latest notes could not be loaded; the list shown may be older.')
  }
  await settle('loading')
  // Anything that throws from here on is a load that failed, said so.
  await load($, settle).catch(block)
}

const load = async (
  $: EngineInterface,
  settle: (state: 'loading' | 'failed' | null) => Promise<boolean>,
): Promise<void> => {
  const block = async () => {
    throw new Error('not loaded')
  }
  // Changes back on; if even that is refused, the load counts as failed.
  const done = async () => {
    if (!(await settle(null))) {
      await block()
    }
  }
  const loaded = await lastRow($)
  const row = loaded === 'unreadable' ? 'unreadable' : loaded.best
  if (loaded !== 'unreadable') {
    await update($, seen, () => loaded.top).catch(() => undefined)
  }
  if (row === 'unreadable') {
    await block()
  } else if (row !== null && row.count > kept(await read($, notes)).count) {
    const isShown = await update(
      $,
      notes,
      current => (row.count > kept(current).count ? row : current),
      { lasts: 'transcript' },
    ).then(
      () => true,
      () => false,
    )
    await (isShown ? done() : block())
  } else {
    await done()
  }
}

// Resolves to whether the change was saved. `update` writes only over the
// list it read, and reads again on a miss, so two quick changes both land.
const change = async (
  $: EngineInterface,
  fn: (list: Note[]) => Note[],
): Promise<boolean> => {
  let written: Kept = { count: 0, notes: [] }

  try {
    const state = await read($, blocked)
    if (state !== null) {
      $.ui.toast(state === 'loading' ? LOADING : UNREAD)

      return false
    }
    const floor = await read($, seen)
    await update(
      $,
      notes,
      current => {
        const before = kept(current)
        written = { count: Math.max(before.count, floor) + 1, notes: fn(before.notes) }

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
  // Nothing goes into the prompt while changes are off: the note could not
  // be marked done, and a second press would bring it again.
  const state = await read($, blocked).catch(() => 'failed' as const)
  if (state !== null) {
    $.ui.toast(state === 'loading' ? LOADING : UNREAD)

    return
  }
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
    // Changes are off from before the swap until the new conversation's
    // notes are loaded; a skipped swap loads the same conversation again.
    await update($, blocked, () => 'loading').catch(() => undefined)
    let result: Awaited<ReturnType<typeof next>>
    try {
      result = await next(e)
    } finally {
      // Loaded whatever the swap did, refused or dismissed included.
      await restore($).catch(() => undefined)
    }
    if (typeof result !== 'object' || result === null || 'skip' in result) {
      return result
    }
    await update($, editing, () => null).catch(() => undefined)

    return result
  })

  on('session.start', async ($, e, next) => {
    // The session starts whatever happens here. A kept list has come back
    // before this runs; a row written after it replaces it. Changes are off
    // from the first moment until the notes are loaded.
    await update($, blocked, () => 'loading').catch(() => undefined)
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
