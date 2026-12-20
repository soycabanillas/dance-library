import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import type { Note } from '../types'

const PANE = {
  plugin: 'session-notes',
  component: 'Pane',
  requestId: 'session-notes',
  surface: 'desktop',
  props: {
    title: 'Notes',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'session-notes',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 3,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 3 },
    view: {},
  },
} as const

const NOTES = (args: string) => ({
  command: 'notes',
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: true, columns: 80 },
})

// Stands for the engine: a prompt box, and a record of each write of the notes
// (the kit itself keeps the values).
const engine = (on: On) => {
  const box = {
    text: '',
    isBusy: false,
    isRegisterBroken: false,
    opened: 0,
    writes: [] as { value: unknown, lasts: unknown }[],
    // Writes of the notes that landed.
    landed: 0,
    // The hidden rows the mod wrote into the conversation, oldest first; a
    // test may put rows an earlier session wrote here before the start.
    rows: [] as unknown[],
    isAppendBroken: false,
    isReadBroken: false,
    // When set, reading the rows waits for it.
    gate: null as Promise<void> | null,
    atGate: () => {},
    // The gate holds the reading of the rows; otherwise, the registration of /notes.
    isReadGated: true,
    // How many of the next writes of the notes the engine refuses.
    notesRefusals: 0,
    // Whether the engine refuses to turn changes back on.
    isUnblockRefused: false,
  }
  on('command.register', async () => {
    if (box.gate !== null && !box.isReadGated) {
      box.atGate()
      await box.gate
    }
    if (box.isRegisterBroken) {
      throw new Error('name taken')
    }

    return { value: { command: 'notes' } }
  })
  on('ui.open', () => {
    box.opened += 1

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: 1000 }))
  on('state.set', async (_, e, next) => {
    if (
      box.isUnblockRefused &&
      e.plugin === 'session-notes' &&
      e.key === 'blocked' &&
      (e.value as unknown) === null
    ) {
      return { deny: 'not now' }
    }
    const isNotes = e.plugin === 'session-notes' && e.key === 'notes'
    if (isNotes && box.notesRefusals > 0) {
      box.notesRefusals -= 1

      return { deny: 'not now' }
    }
    if (isNotes) {
      // A shaped value travels as `{ shape, value }`.
      box.writes.push({ value: (e.value as { value: unknown }).value, lasts: e.lasts })
    }
    const result = await next(e)
    if (isNotes && result.value?.isSet === true) {
      box.landed += 1
    }

    return result
  })
  on('session.append', (_, e, next) => {
    if (box.isAppendBroken) {
      return { deny: 'no conversation' }
    }
    if (e.message.name === 'session-notes.saved') {
      box.rows.push(e.message.data)
    }

    return next(e)
  })
  on('session.messages', async (_, e) => {
    if (box.gate !== null && box.isReadGated) {
      box.atGate()
      await box.gate
    }
    if (box.isReadBroken) {
      return { value: { deny: 'unreadable' } }
    }
    const rows = 'name' in e && e.name === 'session-notes.saved' ? box.rows : []

    return {
      value: rows.map((data, index) => ({
        role: 'user',
        text: '',
        toolUses: [],
        uuid: `row-${index}`,
        name: 'session-notes.saved',
        data,
      })),
    }
  })
  on('prompt.read', () => ({ value: { text: box.text, cursor: box.text.length } }))
  on('prompt.fill', (_, e) => {
    if (box.isBusy) {
      return { isFilled: false, text: box.text, cursor: box.text.length }
    }
    box.text += e.text

    return { isFilled: true, text: box.text, cursor: box.text.length }
  })

  return box
}

const stored = (box: ReturnType<typeof engine>): unknown =>
  (box.writes[box.writes.length - 1]?.value as { notes?: unknown } | undefined)?.notes

// Past the engine's limit for a value kept with the conversation (100,000
// characters): a write the engine refuses.
const TOO_LONG = 'x'.repeat(100_001)

const note = (id: string, text: string, isDone = false): Note => ({
  id,
  text,
  createdAt: 1000,
  isDone,
})

test('a note is written, kept with the conversation, and nothing is sent', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: '  ask about the retry count  ', kind: 'submit' })

  expect((await ui.find({ type: 'Text', text: /retry/ }))?.text).toBe(
    'ask about the retry count',
  )
  expect(box.writes).toEqual([
    {
      value: { count: 1, notes: [note('1000-0', 'ask about the retry count')] },
      lasts: 'transcript',
    },
  ])
  expect(box.text).toBe('')
  // The field the note was typed in is gone: an empty one stands in its place.
  expect(await ui.find({ type: 'Input', key: 'new-note-0' })).toBeUndefined()
  expect((await ui.find({ type: 'Input', key: 'new-note-1' }))?.props.value).toBeUndefined()
  await ui.unmount()
})

test('every change of the notes is kept with the conversation', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('first'))
  await $.command.run(NOTES('second'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  await ui.input({ key: 'edit-1000-0', text: 'first, reworded', kind: 'submit' })
  await ui.press({ key: 'bring-1000-0' })
  await ui.press({ key: 'restore-1000-0' })
  await ui.press({ key: 'delete-1000-1' })

  expect(box.writes.length).toBe(6)
  expect(box.writes.every(write => write.lasts === 'transcript')).toBe(true)
  expect(stored(box)).toEqual([note('1000-0', 'first, reworded')])
  await ui.unmount()
})

test('a blank note is not saved', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: '   ', kind: 'submit' })

  expect(box.writes).toEqual([])
  await ui.unmount()
})

test('"To prompt" adds the note after the draft and marks it done', async ($, on) => {
  const box = engine(on)
  box.text = 'half a draft'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('check the migration'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(box.text).toBe('half a draft\ncheck the migration')
  expect(stored(box)).toEqual([note('1000-0', 'check the migration', true)])
  await ui.unmount()
})

test('"Edit" opens the note in a field, and saving rewrites it', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('first words'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })

  expect((await ui.find({ type: 'Input', key: 'edit-1000-0' }))?.props.value).toBe(
    'first words',
  )
  await ui.input({ key: 'edit-1000-0', text: 'better words', kind: 'submit' })

  expect(stored(box)).toEqual([note('1000-0', 'better words')])
  expect(await ui.find({ type: 'Input', key: 'edit-1000-0' })).toBeUndefined()
  await ui.unmount()
})

test('"Cancel" leaves the note as it was', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('first words'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  await ui.press({ key: 'cancel-1000-0' })

  expect((await ui.find({ type: 'Text', text: /first/ }))?.text).toBe('first words')
  expect(await ui.find({ type: 'Input', key: 'edit-1000-0' })).toBeUndefined()
  await ui.unmount()
})

test('deleting the last note keeps an empty list', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('drop me'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'delete-1000-0' })

  expect(stored(box)).toEqual([])
  expect((await ui.find({ type: 'Text', text: /No notes/ }))?.text).toContain('No notes')
  await ui.unmount()
})

test('the band counts the pending notes', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('one'))
  await $.command.run(NOTES('two'))
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'bring-1000-1' })
  await pane.unmount()

  const ui = await $.ui.mount(BAND)

  expect((await ui.find({ type: 'Button' }))?.props.label).toBe('Notes (1)')
  await ui.unmount()
})

test('"/notes some idea" saves the idea without opening the pane', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const result = await $.command.run(NOTES(' remember the banner '))

  expect(result.text).toBe('Note saved.')
  expect(stored(box)).toEqual([note('1000-0', 'remember the banner')])
  expect(box.opened).toBe(0)
})

test('a busy prompt box leaves the note pending', async ($, on) => {
  const box = engine(on)
  box.isBusy = true
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('later'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(box.text).toBe('')
  expect(stored(box)).toEqual([note('1000-0', 'later')])
  await ui.unmount()
})

test('a blank edit changes nothing', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('keep me'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  await ui.input({ key: 'edit-1000-0', text: '   ', kind: 'submit' })

  expect((await ui.find({ type: 'Text', text: /keep/ }))?.text).toBe('keep me')
  expect(box.writes.length).toBe(1)
  await ui.unmount()
})

test('a kept list that comes back damaged is drawn with its good notes only', async ($, on) => {
  engine(on)
  on('state.get', (_, e, next) =>
    e.plugin === 'session-notes' && e.key === 'notes'
      ? {
          value: {
            value: {
              shape: 'notes-4',
              value: {
                count: 1,
                notes: [{ id: '1-0', text: 'good', createdAt: 1, isDone: false }, { text: 7 }],
              },
            },
            version: 1,
          },
        }
      : next(e),
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /good/ }))?.text).toBe('good')
  await ui.unmount()
  const band = await $.ui.mount(BAND)
  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes (1)')
  await band.unmount()
})

test('a /notes that cannot be added still lets the session start and the pane work', async ($, on) => {
  const box = engine(on)
  box.isRegisterBroken = true
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: 'still works', kind: 'submit' })

  expect(toasts).toEqual(['Notes: the /notes command could not be added.'])
  expect(stored(box)).toEqual([note('1000-0', 'still works')])
  await ui.unmount()
})

test('two quick changes both land', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await Promise.all([$.command.run(NOTES('first')), $.command.run(NOTES('second'))])

  expect(stored(box)).toEqual([note('1000-0', 'first'), note('1000-1', 'second')])
})

test('a note that cannot be saved is not shown as saved, and the field keeps it', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: TOO_LONG, kind: 'submit' })

  expect(await ui.find({ type: 'Text', text: /xxx/ })).toBeUndefined()
  expect(await ui.find({ type: 'Input', key: 'new-note-0' })).toBeDefined()
  expect(box.writes).toEqual([])
  expect(toasts).toEqual(['Notes: the note could not be saved.'])
  await ui.unmount()
})

test('an edit that cannot be saved stays open', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('first draft'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  await ui.input({ key: 'edit-1000-0', text: TOO_LONG, kind: 'submit' })

  expect(await ui.find({ type: 'Input', key: 'edit-1000-0' })).toBeDefined()
  expect(stored(box)).toEqual([note('1000-0', 'first draft')])
  await ui.unmount()
})

test('"/notes some idea" says so when the note could not be saved', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const result = await $.command.run(NOTES(TOO_LONG))

  expect(result.text).toBe('The note could not be saved.')
  expect(box.writes).toEqual([])
})

test('a change after a damaged list comes back writes the good notes only', async ($, on) => {
  const box = engine(on)
  // Answers the damaged list at the kit's own version until a write lands.
  on('state.get', async (_, e, next) => {
    const real = await next(e)

    if (real.value === undefined) {
      return real
    }

    return e.plugin === 'session-notes' && e.key === 'notes' && box.landed === 0
      ? {
          value: {
            value: {
              shape: 'notes-4',
              value: {
                count: 1,
                notes: [{ id: '1-0', text: 'good', createdAt: 1, isDone: false }, { text: 7 }],
              },
            },
            version: real.value.version,
          },
        }
      : real
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.command.run(NOTES('new one'))

  expect(stored(box)).toEqual([
    { id: '1-0', text: 'good', createdAt: 1, isDone: false },
    note('1000-1', 'new one'),
  ])
})

test('every change also writes the list into the conversation at once', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.command.run(NOTES('first'))
  await $.command.run(NOTES('second'))

  expect(box.rows).toEqual([
    { count: 1, notes: [note('1000-0', 'first')] },
    { count: 2, notes: [note('1000-0', 'first'), note('1000-1', 'second')] },
  ])
})

test('a start shows the list of the newest row the conversation holds', async ($, on) => {
  const box = engine(on)
  box.rows.push(
    { count: 2, notes: [note('7-0', 'older'), note('8-1', 'saved while idle')] },
    { count: 1, notes: [note('7-0', 'older')] },
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /idle/ }))?.text).toBe('saved while idle')
  expect(stored(box)).toEqual([note('7-0', 'older'), note('8-1', 'saved while idle')])
  expect(box.writes[box.writes.length - 1]?.lasts).toBe('transcript')
  await ui.unmount()
})

test('a row that cannot be written still saves the note, and says when it is kept', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.isAppendBroken = true

  const result = await $.command.run(NOTES('still here'))

  expect(result.text).toBe('Note saved.')
  expect(stored(box)).toEqual([note('1000-0', 'still here')])
  expect(toasts).toEqual(['Notes: saved, but kept only from your next message on.'])
})

test('a kept list newer than every row stands at a start', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('first'))
  box.isAppendBroken = true
  await $.command.run(NOTES('second, row refused'))
  box.isAppendBroken = false

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(stored(box)).toEqual([note('1000-0', 'first'), note('1000-1', 'second, row refused')])
})

test('a damaged row is passed over, not shown as an empty list', async ($, on) => {
  const box = engine(on)
  box.rows.push(
    { count: 1, notes: [note('7-0', 'good')] },
    { count: 2, notes: {} },
    { count: 3, notes: [{}] },
    'junk',
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(stored(box)).toEqual([note('7-0', 'good')])
})

test('two quick changes write rows that each carry their own list and number', async ($, on) => {
  const box = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await Promise.all([$.command.run(NOTES('one')), $.command.run(NOTES('two'))])

  const rows = box.rows as { count: number; notes: Note[] }[]
  expect(rows.map(row => [row.count, row.notes.length]).sort()).toEqual([
    [1, 1],
    [2, 2],
  ])
})

test('a change after a restored row is numbered after it, and the next start keeps it', async ($, on) => {
  const box = engine(on)
  box.rows.push(
    { count: 1, notes: [note('7-0', 'one')] },
    { count: 2, notes: [note('7-0', 'one'), note('8-1', 'two')] },
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.command.run(NOTES('three'))
  const writes = box.writes.length
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const rows = box.rows as { count: number; notes: Note[] }[]
  expect(rows[rows.length - 1]?.count).toBe(3)
  expect((stored(box) as Note[]).map(one => one.text)).toEqual(['one', 'two', 'three'])
  // The kept value stood: the second start wrote nothing.
  expect(box.writes.length).toBe(writes)
})

test('a row with some malformed notes still wins, with its good notes', async ($, on) => {
  const box = engine(on)
  box.rows.push(
    { count: 4, notes: [note('7-0', 'a')] },
    { count: 5, notes: [note('7-0', 'a'), note('8-1', 'c'), { text: 7 }] },
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(stored(box)).toEqual([note('7-0', 'a'), note('8-1', 'c')])
})

test('rows that cannot be read are said so at a start', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  box.isReadBroken = true

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(toasts).toEqual([
    'Notes: the latest notes could not be loaded; the list shown may be older, and changes are off until the notes are loaded again.',
  ])
})

test('a newer row whose list cannot be kept is said so, and nothing is written', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  box.rows.push({ count: 1, notes: [note('7-0', TOO_LONG)] })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(toasts).toEqual([
    'Notes: the latest notes could not be loaded; the list shown may be older, and changes are off until the notes are loaded again.',
  ])
  expect(box.landed).toBe(0)
})

test('after rows that could not be read, changes are off until a load reads them', async ($, on) => {
  const box = engine(on)
  box.rows.push({ count: 900, notes: [note('7-0', 'saved while idle')] })
  box.isReadBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const result = await $.command.run(NOTES('new one'))
  box.isReadBroken = false
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(result.text).toBe('The note could not be saved.')
  expect(stored(box)).toEqual([note('7-0', 'saved while idle')])

  // Loaded again: changes are back on, after the restored row.
  expect((await $.command.run(NOTES('new one'))).text).toBe('Note saved.')
  const rows = box.rows as { count: number; notes: Note[] }[]
  expect(rows[rows.length - 1]?.count).toBe(901)
  expect(rows[rows.length - 1]?.notes.map(one => one.text)).toEqual(['saved while idle', 'new one'])
})

test('after a row that could not be shown, changes are off and its notes stay', async ($, on) => {
  const box = engine(on)
  box.rows.push({ count: 5, notes: [note('7-0', 'a'), note('8-1', 'b')] })
  // The restore's write is refused.
  box.notesRefusals = 1
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const result = await $.command.run(NOTES('c'))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(result.text).toBe('The note could not be saved.')
  expect(stored(box)).toEqual([note('7-0', 'a'), note('8-1', 'b')])

  // Loaded again: changes are back on.
  expect((await $.command.run(NOTES('c'))).text).toBe('Note saved.')
  expect((stored(box) as Note[]).map(one => one.text)).toEqual(['a', 'b', 'c'])
})

test('of two rows with the same number, the later one is shown', async ($, on) => {
  const box = engine(on)
  box.rows.push(
    { count: 3, notes: [note('7-0', 'earlier')] },
    { count: 3, notes: [note('8-0', 'later')] },
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(stored(box)).toEqual([note('8-0', 'later')])
})

test('a change is numbered above a row the load passed over', async ($, on) => {
  const box = engine(on)
  box.rows.push({ count: 3, notes: [note('7-0', 'shown')] }, { count: 9, notes: [{}] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.command.run(NOTES('new one'))

  const rows = box.rows as { count: number; notes: Note[] }[]
  expect(rows[rows.length - 1]?.count).toBe(10)
})

test('a change while the notes are still loading is refused as such, then works', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  let open = () => {}
  box.gate = new Promise(resolve => {
    open = resolve
  })
  box.rows.push({ count: 4, notes: [note('7-0', 'saved while idle')] })
  const reached = new Promise<void>(resolve => {
    box.atGate = resolve
  })

  const starting = $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await reached
  const early = await $.command.run(NOTES('too early'))
  open()
  await starting
  const later = await $.command.run(NOTES('in time'))

  expect(early.text).toBe('The note could not be saved.')
  expect(toasts).toEqual(['Notes: still loading the notes; try again in a moment.'])
  expect(later.text).toBe('Note saved.')
  expect((stored(box) as Note[]).map(one => one.text)).toEqual(['saved while idle', 'in time'])
})

test('a load that throws part way turns changes off and says so', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  box.rows.push({ count: 4, notes: [note('7-0', 'a')] })
  // Reading the kept notes is refused, after the rows were read.
  on('state.get', (_, e, next) =>
    e.plugin === 'session-notes' && e.key === 'notes' ? { deny: 'not now' } : next(e),
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const result = await $.command.run(NOTES('x'))

  const failed =
    'Notes: the latest notes could not be loaded; the list shown may be older, and changes are off until the notes are loaded again.'
  expect(result.text).toBe('The note could not be saved.')
  expect(toasts).toEqual([failed, failed])
})

test('a change before the load has begun, while /notes is being added, is refused too', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  let open = () => {}
  box.gate = new Promise(resolve => {
    open = resolve
  })
  box.isReadGated = false
  const reached = new Promise<void>(resolve => {
    box.atGate = resolve
  })

  const starting = $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await reached
  const early = await $.command.run(NOTES('too early'))
  open()
  await starting

  expect(early.text).toBe('The note could not be saved.')
  expect(toasts).toEqual(['Notes: still loading the notes; try again in a moment.'])
})

test('a load whose last step, turning changes back on, is refused ends as a failed load', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  box.isUnblockRefused = true

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const result = await $.command.run(NOTES('x'))

  const failed =
    'Notes: the latest notes could not be loaded; the list shown may be older, and changes are off until the notes are loaded again.'
  expect(result.text).toBe('The note could not be saved.')
  expect(toasts).toEqual([failed, failed])
})

test('"To prompt" while changes are off leaves the prompt as it was', async ($, on) => {
  const box = engine(on)
  box.text = 'half a draft'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('check the migration'))
  box.isReadBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(box.text).toBe('half a draft')
  expect(stored(box)).toEqual([note('1000-0', 'check the migration')])
  await ui.unmount()
})
