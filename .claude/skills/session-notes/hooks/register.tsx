import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Note } from '../types'

const PANE = 'session-notes'
const TITLE = 'Notes'

// The notes belong to the sidebar session of the desktop app, not to one
// Claude Code session: the app runs a new Claude Code session after each
// rewind or `/clear`, in the same sidebar session, and that sidebar session
// may open any number of branches, worktrees and pull requests. The app names
// it in CLAUDE_CODE_HOST_SESSION_ID, the same through all of that. Outside
// the app (`claude` in a terminal) the notes belong to the folder the session
// started in.
//
// The list lives in the mod's own store under ~/.claude (one file the
// sessions share, never in the repository). Every change reads the list as
// it stands and writes only over that version, so two sessions that share a
// list never undo each other's change.

// A list nobody changed in this long belongs to a session long gone: it is
// dropped at a start.
const KEEP_MS = 180 * 24 * 60 * 60 * 1000

// How many times a change is tried again when another session changed the
// list in between.
const TRIES = 5

// The store key of this session's list; null until the start found it.
const place = atom({ plugin: 'session-notes', key: 'place' } as const, null as string | null)

// The list as last read or written, for drawing, with its revision: of two
// changes of this session, the older never replaces the newer. A load shows
// the store as it stands, whatever revision this session showed before (the
// list may have been dropped and written anew by another session); a list
// that is gone from the store stays shown, and the next change writes it
// back. The revision is kept in
// the stored list itself (a store version starts again when a key is
// dropped and written anew), and every change counts on from the higher of
// the stored and the shown one.
type Shown = { notes: Note[]; revision: number }
const notes = atom({ plugin: 'session-notes', key: 'shown' } as const, { notes: [], revision: 0 } as Shown)

// How many changes of this session have landed: a load that read the store
// before one of them landed does not draw over it. A plain variable, not a
// state value: the reads of one dispatch all see the same moment, so a load
// would never see the count move. A hot reload starts it again at 0, which
// only matters to a load running across the reload.
let landed = 0

const show = ($: EngineInterface, next: Shown) =>
  update($, notes, current => (next.revision >= (current?.revision ?? 0) ? next : current))

const revisionOf = (value: unknown): number => {
  const raw = typeof value === 'object' && value !== null ? (value as { revision?: unknown }).revision : 0

  return typeof raw === 'number' ? raw : 0
}

const drawn = async ($: EngineInterface): Promise<Note[]> => {
  const current = await read($, notes)

  return Array.isArray(current?.notes) ? current.notes : []
}

// A save draws the new-note field under another key: a field keeps what the
// person typed until another one is drawn, so the old text goes with the old
// field.
const saves = atom({ plugin: 'session-notes', key: 'saves' } as const, 0)
// The note being edited and its text when the edit began: a save is refused
// when the stored text is no longer that one, however often the pane redraws.
const editing = atom(
  { plugin: 'session-notes', key: 'edit' } as const,
  null as { id: string; from: string } | null,
)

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

// What the store holds under a key: `{ notes, changedAt, revision }`. The file can be
// edited by hand, so only well-formed notes are drawn or written back.
type Stored = { notes: Note[]; changedAt: number; revision: number }
const clean = (value: unknown): Note[] => {
  const raw = typeof value === 'object' && value !== null ? (value as { notes?: unknown }).notes : []

  return Array.isArray(raw) ? raw.filter(isNote) : []
}

const keyOf = async ($: EngineInterface): Promise<string> => {
  // Unset outside the app. A read that fails throws: guessing the folder
  // would put this session's notes where the next one never looks.
  const host = await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')

  return host !== undefined && host !== '' ? `list:session:${host}` : `list:folder:${await $.session.root()}`
}

// The key, found once per Claude Code session.
const here = async ($: EngineInterface): Promise<string> => {
  const known = await read($, place)
  if (known !== null) {
    return known
  }
  const key = await keyOf($)
  await update($, place, () => key)

  return key
}

const UNREAD = 'Notes: the notes could not be read; try again in a moment.'

// Reads the list from the store and shows it. Resolves to whether it could.
const load = async ($: EngineInterface): Promise<boolean> => {
  try {
    const before = landed
    const held = await $.store.get(await here($), { isVersioned: true })
    if (held.version !== 0) {
      const read = { notes: clean(held.value), revision: revisionOf(held.value) }
      await update($, notes, current => (landed === before ? read : current))
    }

    return true
  } catch {
    $.ui.toast(UNREAD)

    return false
  }
}

// Drops the lists nobody changed in KEEP_MS. Best effort: a list changed
// meanwhile stays, and a failure leaves them for the next start. The notes
// of version 0.1 (keys starting `notes:`) are left as they are.
const prune = async ($: EngineInterface, mine: string): Promise<void> => {
  const now = await $.clock.now()
  for (const key of await $.store.keys()) {
    if (!key.startsWith('list:') || key === mine) {
      continue
    }
    // One key that fails is left for the next start; the others go on.
    await (async () => {
      const held = await $.store.get(key, { isVersioned: true })
      const changedAt = (held.value as Partial<Stored> | undefined)?.changedAt
      if (typeof changedAt !== 'number' || now - changedAt > KEEP_MS) {
        await $.store.delete(key, { ifVersion: held.version })
      }
    })().catch(() => undefined)
  }
}

const GONE = 'Notes: that note was already brought, changed or deleted; the list is shown again.'

// Resolves to 'saved', 'gone' or 'failed'. `fn` answers null when the change
// no longer applies (its note was brought, deleted or changed meanwhile):
// nothing is written, the list is read again, and it resolves to 'gone'. It is made on the list as it
// stands in the store, and written only over that version: on a miss
// (another session changed it in between) it reads again and tries again.
const change = async (
  $: EngineInterface,
  fn: (list: Note[]) => Note[] | null,
): Promise<'saved' | 'gone' | 'failed'> => {
  try {
    const key = await here($)
    for (let tries = 0; tries < TRIES; tries += 1) {
      const held = await $.store.get(key, { isVersioned: true })
      // A list this session shows that is gone from the store was dropped
      // as unchanged for 180 days by another session's start: the change is
      // made on what is shown, so those notes come back with it.
      const before = held.version === 0 ? await drawn($) : clean(held.value)
      const list = fn(before)
      if (list === null) {
        $.ui.toast(GONE)
        await load($)

        return 'gone'
      }
      const shown = await read($, notes)
      const revision = Math.max(revisionOf(held.value), shown?.revision ?? 0) + 1
      const stored: Stored = { notes: list, changedAt: await $.clock.now(), revision }
      const written = await $.store.set(key, stored, { ifVersion: held.version })
      if (written.isSet) {
        landed += 1
        await show($, { notes: list, revision }).catch(() => undefined)

        return 'saved'
      }
    }
  } catch {
    // Said below, as a miss on every try is.
  }
  $.ui.toast('Notes: the note could not be saved.')
  await load($).catch(() => undefined)

  return 'failed'
}

// Two notes never share an id, even saved in the same millisecond after a
// delete: the buttons of a note are found by it.
const freeId = (list: Note[], now: number): string => {
  let serial = list.length
  while (list.some(one => one.id === `${now}-${serial}`)) {
    serial += 1
  }

  return `${now}-${serial}`
}

// Resolves to whether the note was added and saved.
const add = async ($: EngineInterface, text: string): Promise<boolean> => {
  const trimmed = text.trim()

  if (trimmed === '') {
    return false
  }
  const now = await $.clock.now()
  const isSaved = (await change($, list => {
    return [...list, { id: freeId(list, now), text: trimmed, createdAt: now, isDone: false }]
  })) === 'saved'

  // Only a saved note empties its field; an unsaved one stays to try again.
  if (isSaved) {
    await update($, saves, count => count + 1).catch(() => undefined)
  }

  return isSaved
}

// An edit left blank changes nothing: deleting is its own button. One that
// cannot be written stays open with what was typed; one refused because the
// note was brought or rewritten meanwhile shows the note as it now stands.
const rewrite = async (
  $: EngineInterface,
  id: string,
  from: string,
  text: string,
): Promise<void> => {
  const trimmed = text.trim()

  if (trimmed !== '') {
    // A note deleted meanwhile keeps the rewrite as a new note.
    let isGone = false
    const now = await $.clock.now()
    const result = await change($, list => {
      const stored = list.find(one => one.id === id)
      isGone = stored === undefined
      // Rewritten or brought elsewhere since the edit began: refused,
      // nothing overwritten.
      if (stored !== undefined && (stored.text !== from || stored.isDone)) {
        return null
      }

      return isGone
        ? [...list, { id: freeId(list, now), text: trimmed, createdAt: now, isDone: false }]
        : list.map(one => (one.id === id ? { ...one, text: trimmed } : one))
    })
    // A refused edit ends: the note shows as it now stands, and a new edit
    // starts from that. A failed write keeps the field open to try again.
    if (result === 'failed') {
      return
    }
    if (result === 'saved' && isGone) {
      $.ui.toast('Notes: that note was deleted meanwhile; your text is saved as a new note.')
    }
  }
  await update($, editing, () => null)
}

const remove = async ($: EngineInterface, id: string): Promise<void> => {
  if ((await change($, list => list.filter(one => one.id !== id))) === 'saved') {
    await update($, editing, now => (now?.id === id ? null : now))
  }
}

// Puts the note after whatever the prompt box holds, never over it, and sends
// nothing: the person decides when it goes. The note is marked done first:
// one that cannot be saved so is not brought, or a second press would bring
// it again.
const bring = async ($: EngineInterface, note: Note): Promise<void> => {
  // Marking it done refuses a note already brought or gone: two quick
  // presses, or a pane another session changed, never bring it twice.
  const mark = (isDone: boolean) =>
    // Put back as pending whatever text it has now: it never reached the box.
    change($, list =>
      list.some(one => one.id === note.id && one.isDone !== isDone && (!isDone || one.text === note.text))
        ? list.map(one => (one.id === note.id ? { ...one, isDone } : one))
        : null,
    )

  if ((await mark(true)) !== 'saved') {
    return
  }
  // `unanswered`: the text may be in the box, so the note stays done.
  const isBrought = await $.prompt
    .read()
    .then(box => {
      const lead = box.text === '' || box.text.endsWith('\n') ? '' : '\n'

      return $.prompt.fill({ text: `${lead}${note.text}`, mode: 'append' })
    })
    .then(
      filled => filled.isFilled || filled.refusal === 'unanswered',
      () => false,
    )

  if (!isBrought) {
    const back = await mark(false)
    if (back === 'saved') {
      $.ui.toast('Notes: the note could not be put in the prompt box; it stays in the list.')
    } else if (back === 'failed') {
      $.ui.toast('Notes: the note was not brought to the prompt, but is marked as brought; press "Pending again".')
    }
  }
}

const open = ($: EngineInterface) =>
  $.ui.open({ id: PANE, title: TITLE, focus: true })

export const register: Register = on => {
  // A resume, clear or rewind inside a running terminal session swaps the
  // conversation without a start. The list is the folder's, the same before
  // and after: show it as it stands and close any edit.
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    if (typeof result === 'object' && result !== null && !('skip' in result)) {
      await update($, editing, () => null).catch(() => undefined)
    }
    await load($).catch(() => undefined)

    return result
  })

  on('session.start', async ($, e, next) => {
    // The session starts whatever happens here.
    try {
      await $.command.register({
        name: 'notes',
        description: 'Open the notes of this session',
      })
    } catch {
      $.ui.toast('Notes: the /notes command could not be added.')
    }
    if (await load($)) {
      await prune($, await here($)).catch(() => undefined)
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
    await load($).catch(() => undefined)
    await open($)

    return { text: 'Notes opened.', isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }
    const { Box, Button } = $.ui.resolve(e)
    const pending = (await drawn($)).filter(note => !note.isDone).length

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
    const list = await drawn($)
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
          note.id === edited?.id ? (
            <Box flexDirection="column">
              <Input
                key={`edit-${note.id}`}
                value={note.text}
                submitLabel="save"
                rows={3}
                autoFocus
                onSubmit={text => rewrite($, note.id, edited?.from ?? note.text, text)}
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
                  onPress={() => update($, editing, () => ({ id: note.id, from: note.text }))}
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
