import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Note } from '../types'

const PANE = 'session-notes'
// How long a session start waits for its notes to load. A load waits in turn
// behind any change still being saved; past this the session starts anyway,
// and the pane redraws when the load lands.
const START_WAIT_MS = 2000
const TITLE = 'Notes'

// What the pane and the band draw from: a session's list, with the store key
// it was read for (null: none read yet). The store below is the copy that
// outlives the session; this one is filled from it at every session start.
// Holding the key with the list lets a change check, in one read, that the
// list in front is the one it is about to save. Change the tag when a note's
// fields change.
const notes = atom(
  { plugin: 'session-notes', key: 'notes' } as const,
  { key: null, list: [] },
  { shape: 'notes-2' },
)

// A save draws the new-note field under another key: a field keeps what the
// person typed until another one is drawn, so the old text goes with the old
// field. A session other than the one it was drawn for draws a new one too.
const saves = atom({ plugin: 'session-notes', key: 'saves' } as const, 0)
const editing = atom({ plugin: 'session-notes', key: 'editing' } as const, null)
// The session the note field was drawn for (its store key), UNKNOWN when its
// id could not be read, or null before the first start.
const fieldFor = atom({ plugin: 'session-notes', key: 'fieldFor' } as const, null)
const UNKNOWN = '?'

// One store key per session, so each session shows its own list.
const storeKey = async ($: EngineInterface): Promise<string> =>
  `notes:${await $.session.id()}`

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

const load = async ($: EngineInterface): Promise<void> => {
  const key = await storeKey($)
  const kept = await $.store.get(key)

  // Another session started while this was read: its own load fills the atom.
  if ((await storeKey($)) !== key) {
    return
  }
  const list = Array.isArray(kept) ? kept.filter(isNote) : []
  await update($, notes, () => ({ key, list }))
}

// Loads and changes run one after another, so the store gets the lists in the
// order they were made, never an older one over a newer one, and a change
// never meets a load of another session halfway.
let queue: Promise<unknown> = Promise.resolve()

const inTurn = <T,>(run: () => Promise<T>): Promise<T> => {
  const done = queue.then(run)
  queue = done.catch(() => undefined)

  return done
}

// Empties the atom, read for no session, so nothing is drawn or written until
// this session's list is read. Best effort: it also runs where something
// failed.
const forget = async ($: EngineInterface): Promise<void> => {
  try {
    await update($, notes, () => ({ key: null, list: [] }))
  } catch {
    // Nothing more to do: the toast that follows says the notes are unread.
  }
}

// Reads the session's stored list into the atom. Until it can, the atom is
// empty and nothing is written.
const reload = ($: EngineInterface): Promise<void> =>
  inTurn(async () => {
    try {
      await load($)
    } catch {
      await forget($)
      $.ui.toast('Notes: the saved notes of this session could not be read.')
    }
  })

// The list the pane and the band draw: this session's, or none. A list read
// for another session is not drawn; `session.load` reads this one's.
const shown = async ($: EngineInterface): Promise<Note[]> => {
  const { key, list } = await read($, notes)
  // A session id that cannot be read costs the check, not the pane.
  const current = await storeKey($).catch(() => key)

  return key === current ? list : []
}

// Shows a session's own list in place of the last one's: empties the atom,
// draws a new note field if the one drawn was another session's, and reads
// the list. The same session (a rewind, a reload of the plug-in) keeps its
// field and what is typed in it. Waits for
// the read at most START_WAIT_MS (it waits in turn behind any change still
// being saved), so the session is never held up; the pane redraws when it
// lands. Nothing here throws.
const freshStart = async ($: EngineInterface): Promise<void> => {
  const current = await storeKey($).catch(() => null)
  const drawnFor = await read($, fieldFor).then(
    value => value,
    () => undefined,
  )
  await forget($)
  // A field drawn for another session (or one that cannot be told) is drawn
  // again; the first start draws the field at its first key.
  if (drawnFor !== null && (current === null || drawnFor !== current)) {
    await update($, saves, count => count + 1).catch(() => undefined)
  }
  await update($, fieldFor, () => current ?? UNKNOWN).catch(() => undefined)
  await Promise.race([
    reload($).catch(() => undefined),
    $.clock.sleep(START_WAIT_MS).catch(() => undefined),
  ])
}

// What became of a change: not made; saved and drawn; or saved under a session
// that is no longer the one drawn (the pane in front was not touched).
type Changed = false | 'drawn' | 'saved'

const change = (
  $: EngineInterface,
  fn: (list: Note[]) => Note[],
): Promise<Changed> =>
  inTurn(async () => {
    const key = await storeKey($)

    if ((await read($, notes)).key !== key) {
      try {
        await load($)
      } catch {
        $.ui.toast('Notes: the saved notes could not be read, so nothing was changed.')

        return false
      }
    }
    const before = await read($, notes)

    // The list in front is not this session's (another session started, or
    // its list is unread): nothing is written under this key from it.
    if (before.key !== key) {
      $.ui.toast('Notes: a new session started, so nothing was changed.')

      return false
    }
    const list = fn(before.list)

    try {
      if (list.length === 0) {
        await $.store.delete(key)
      } else {
        await $.store.set(key, list)
      }
    } catch {
      $.ui.toast('Notes: the note could not be saved.')

      return false
    }
    // A session that started meanwhile has its own list: this one is saved
    // under its own session and not drawn.
    let isDrawn = false
    await update($, notes, now => {
      isDrawn = now.key === key

      return isDrawn ? { key, list } : now
    })

    return isDrawn ? 'drawn' : 'saved'
  })

// Resolves to whether the note was added and saved.
const add = async ($: EngineInterface, text: string): Promise<boolean> => {
  const trimmed = text.trim()

  if (trimmed === '') {
    return false
  }
  const now = await $.clock.now()
  const changed = await change($, list => {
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

  // Only a note drawn in this pane empties its field.
  if (changed === 'drawn') {
    await update($, saves, count => count + 1)
  }

  return changed !== false
}

// An edit left blank changes nothing: deleting is its own button.
const rewrite = async (
  $: EngineInterface,
  id: string,
  text: string,
): Promise<void> => {
  const trimmed = text.trim()

  if (trimmed !== '') {
    const changed = await change($, list =>
      list.map(one => (one.id === id ? { ...one, text: trimmed } : one)),
    )

    // Not saved: the field stays open with what was typed. Saved for a
    // session no longer in front: this pane's edit is not its to close.
    if (changed !== 'drawn') {
      return
    }
  }
  await update($, editing, () => null)
}

const remove = async ($: EngineInterface, id: string): Promise<void> => {
  if ((await change($, list => list.filter(one => one.id !== id))) === 'drawn') {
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
    // The session starts whatever happens here. Each failure is said once,
    // and one does not stop the other: a list that cannot be read is read
    // again before the first change, and never written over.
    try {
      await $.command.register({
        name: 'notes',
        description: 'Open the notes of this session',
      })
    } catch {
      $.ui.toast('Notes: the /notes command could not be added.')
    }
    // Until the load lands, nothing of the last list is drawn.
    await freshStart($)

    return next(e)
  })

  // `/clear`, `/resume` and `/branch` swap the session under a new id with no
  // session start: once the new one is bound, its own list is shown. A rewind
  // keeps the id: when this session's list is the one in the atom, nothing is
  // done; when it is not read yet, it is read, and the note field stays.
  // Nothing is read ahead of the swap.
  on('session.load', async ($, e, next) => {
    const result = await next(e)

    if (result.id !== undefined) {
      const { key } = await read($, notes).then(
        value => value,
        () => ({ key: null }),
      )
      if (key !== `notes:${result.id}`) {
        await freshStart($)
      }
    }

    return result
  }).catch(($, e, next) => next(e)) // Never stops a swap, whatever fails here.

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
