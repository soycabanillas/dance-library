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

// Stands for the engine: a prompt box, the mod's store (each key with its
// version), the app's sidebar session id and the clock.
const SESSION = 'local_test-session'
const KEY = `list:session:${SESSION}`

const engine = (on: On) => {
  const box = {
    text: '',
    isBusy: false,
    isRegisterBroken: false,
    opened: 0,
    now: 1000,
    host: SESSION as string | undefined,
    store: new Map<string, { value: unknown; version: number }>(),
    // How many writes of the store landed.
    writes: 0,
    isReadBroken: false,
    isWriteBroken: false,
    isHostBroken: false,
    isPromptBroken: false,
    // Writes fail once a busy box has refused a fill.
    isWriteBrokenAfterFill: false,
    onFill: () => {},
    // When set, the next versioned read answers only once it resolves.
    readGate: null as Promise<void> | null,
    // Run once before the next conditional write lands: another session's change.
    before: null as (() => void) | null,
  }
  on('command.register', () => {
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
  on('clock.now', () => ({ value: box.now }))
  on('env.get', (_, e) => {
    if (box.isHostBroken) {
      throw new Error('not now')
    }

    return { value: e.name === 'CLAUDE_CODE_HOST_SESSION_ID' ? box.host : undefined }
  })
  on('session.root', () => ({ value: '/work/tree' }))
  on('store.get', async (_, e) => {
    if (box.isReadBroken) {
      throw new Error('locked')
    }
    const held = box.store.get(e.key) ?? { value: undefined, version: 0 }
    const gate = e.isVersioned === true ? box.readGate : null
    if (gate !== null) {
      box.readGate = null
      await gate
    }

    return e.isVersioned === true ? held : { value: held.value }
  })
  on('store.set', (_, e) => {
    if (box.isWriteBroken) {
      throw new Error('locked')
    }
    const other = box.before
    box.before = null
    other?.()
    const version = box.store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }
    box.store.set(e.key, { value: e.value, version: version + 1 })
    box.writes += 1

    return { value: { isSet: true, version: version + 1 } }
  })
  on('store.delete', (_, e) => {
    const version = box.store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isDeleted: false, version } }
    }
    box.store.delete(e.key)

    return { value: { isDeleted: true, version } }
  })
  on('store.keys', () => ({ value: [...box.store.keys()] }))
  on('prompt.read', () => {
    if (box.isPromptBroken) {
      throw new Error('no box')
    }

    return { value: { text: box.text, cursor: box.text.length } }
  })
  on('prompt.fill', (_, e) => {
    box.onFill()
    if (box.isBusy) {
      if (box.isWriteBrokenAfterFill) {
        box.isWriteBroken = true
      }

      return { isFilled: false, text: box.text, cursor: box.text.length }
    }
    box.text += e.text

    return { isFilled: true, text: box.text, cursor: box.text.length }
  })

  return box
}

const stored = (box: ReturnType<typeof engine>, key = KEY): unknown =>
  (box.store.get(key)?.value as { notes?: unknown } | undefined)?.notes

const note = (id: string, text: string, isDone = false): Note => ({
  id,
  text,
  createdAt: 1000,
  isDone,
})

const START = { cwd: '/work/tree', surface: 'desktop', isInteractive: true } as const

test('a note is written to the sidebar session\'s list, and nothing is sent', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: '  ask about the retry count  ', kind: 'submit' })

  expect((await ui.find({ type: 'Text', text: /retry/ }))?.text).toBe(
    'ask about the retry count',
  )
  expect(box.store.get(KEY)?.value).toEqual({
    notes: [note('1000-0', 'ask about the retry count')],
    changedAt: 1000,
    revision: 1,
  })
  expect(box.text).toBe('')
  // The field the note was typed in is gone: an empty one stands in its place.
  expect(await ui.find({ type: 'Input', key: 'new-note-0' })).toBeUndefined()
  expect((await ui.find({ type: 'Input', key: 'new-note-1' }))?.props.value).toBeUndefined()
  await ui.unmount()
})

test('every change of the notes is written to the store', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)
  await $.command.run(NOTES('first'))
  await $.command.run(NOTES('second'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  await ui.input({ key: 'edit-1000-0', text: 'first, reworded', kind: 'submit' })
  await ui.press({ key: 'bring-1000-0' })
  await ui.press({ key: 'restore-1000-0' })
  await ui.press({ key: 'delete-1000-1' })

  expect(box.writes).toBe(6)
  expect(stored(box)).toEqual([note('1000-0', 'first, reworded')])
  await ui.unmount()
})

test('a blank note is not saved', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: '   ', kind: 'submit' })

  expect(box.writes).toBe(0)
  await ui.unmount()
})

test('"To prompt" adds the note after the draft and marks it done', async ($, on) => {
  const box = engine(on)
  box.text = 'half a draft'
  await $.session.start(START)
  await $.command.run(NOTES('check the migration'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(box.text).toBe('half a draft\ncheck the migration')
  expect(stored(box)).toEqual([note('1000-0', 'check the migration', true)])
  await ui.unmount()
})

test('"Edit" opens the note in a field, and saving rewrites it', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)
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
  await $.session.start(START)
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
  await $.session.start(START)
  await $.command.run(NOTES('drop me'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'delete-1000-0' })

  expect(stored(box)).toEqual([])
  expect((await ui.find({ type: 'Text', text: /No notes/ }))?.text).toContain('No notes')
  await ui.unmount()
})

test('the band counts the pending notes', async ($, on) => {
  engine(on)
  await $.session.start(START)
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
  await $.session.start(START)

  const result = await $.command.run(NOTES(' remember the banner '))

  expect(result.text).toBe('Note saved.')
  expect(stored(box)).toEqual([note('1000-0', 'remember the banner')])
  expect(box.opened).toBe(0)
})

test('a busy prompt box leaves the note pending', async ($, on) => {
  const box = engine(on)
  box.isBusy = true
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('later'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(box.text).toBe('')
  expect(stored(box)).toEqual([note('1000-0', 'later')])
  await ui.unmount()
})

test('a blank edit changes nothing', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)
  await $.command.run(NOTES('keep me'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  await ui.input({ key: 'edit-1000-0', text: '   ', kind: 'submit' })

  expect((await ui.find({ type: 'Text', text: /keep/ }))?.text).toBe('keep me')
  expect(box.writes).toBe(1)
  await ui.unmount()
})

test('a stored list that comes back damaged is drawn with its good notes only', async ($, on) => {
  const box = engine(on)
  box.store.set(KEY, {
    value: { notes: [{ id: '1-0', text: 'good', createdAt: 1, isDone: false }, { text: 7 }], changedAt: 1 },
    version: 1,
  })
  await $.session.start(START)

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

  await $.session.start(START)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: 'still works', kind: 'submit' })

  expect(toasts).toEqual(['Notes: the /notes command could not be added.'])
  expect(stored(box)).toEqual([note('1000-0', 'still works')])
  await ui.unmount()
})

test('two quick changes both land', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)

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
  await $.session.start(START)
  box.isWriteBroken = true

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: 'xxx lost?', kind: 'submit' })

  expect(await ui.find({ type: 'Text', text: /xxx/ })).toBeUndefined()
  expect(await ui.find({ type: 'Input', key: 'new-note-0' })).toBeDefined()
  expect(box.writes).toBe(0)
  expect(toasts).toEqual(['Notes: the note could not be saved.'])
  await ui.unmount()
})

test('an edit that cannot be saved stays open', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('first draft'))

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  box.isWriteBroken = true
  await ui.input({ key: 'edit-1000-0', text: 'second draft', kind: 'submit' })

  expect(await ui.find({ type: 'Input', key: 'edit-1000-0' })).toBeDefined()
  expect(stored(box)).toEqual([note('1000-0', 'first draft')])
  await ui.unmount()
})

test('"/notes some idea" says so when the note could not be saved', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  box.isWriteBroken = true

  const result = await $.command.run(NOTES('lost'))

  expect(result.text).toBe('The note could not be saved.')
  expect(box.writes).toBe(0)
})


test('a new Claude Code session of the same sidebar session shows its notes', async ($, on) => {
  // After a rewind or /clear the app starts a new Claude Code session, with
  // the same sidebar session id: the list is there, whatever was rewound.
  const box = engine(on)
  box.store.set(KEY, { value: { notes: [note('1000-0', 'kept')], changedAt: 1000 }, version: 3 })
  await $.session.start(START)

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /kept/ }))?.text).toBe('kept')
  await ui.unmount()
})

test('another sidebar session has its own list', async ($, on) => {
  const box = engine(on)
  box.store.set('list:session:local_other', {
    value: { notes: [note('1000-0', 'not mine')], changedAt: 1000 },
    version: 1,
  })
  await $.session.start(START)
  await $.command.run(NOTES('mine'))

  expect(stored(box)).toEqual([note('1000-0', 'mine')])
  expect(stored(box, 'list:session:local_other')).toEqual([note('1000-0', 'not mine')])
})

test('outside the app, the list belongs to the folder the session started in', async ($, on) => {
  const box = engine(on)
  box.host = undefined
  await $.session.start(START)
  await $.command.run(NOTES('in a terminal'))

  expect(stored(box, 'list:folder:/work/tree')).toEqual([note('1000-0', 'in a terminal')])
})

test('a change made by another session in between is kept, not undone', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)
  await $.command.run(NOTES('mine'))
  box.before = () => {
    const held = box.store.get(KEY)
    box.store.set(KEY, {
      value: { notes: [note('1000-0', 'mine'), note('2000-0', 'theirs')], changedAt: 2000 },
      version: (held?.version ?? 0) + 1,
    })
  }

  await $.command.run(NOTES('mine again'))

  expect(stored(box)).toEqual([
    note('1000-0', 'mine'),
    note('2000-0', 'theirs'),
    note('1000-2', 'mine again'),
  ])
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /theirs/ }))?.text).toBe('theirs')
  await ui.unmount()
})

test('a list that cannot be read at a start is said so, and a change later still keeps it', async ($, on) => {
  const box = engine(on)
  box.store.set(KEY, { value: { notes: [note('1000-0', 'earlier')], changedAt: 1000 }, version: 1 })
  box.isReadBroken = true
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start(START)
  box.isReadBroken = false

  await $.command.run(NOTES('later'))

  expect(toasts).toEqual(['Notes: the notes could not be read; try again in a moment.'])
  expect(stored(box)).toEqual([note('1000-0', 'earlier'), note('1000-1', 'later')])
})

test('"/notes" reads the list again before opening the pane', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)
  box.store.set(KEY, { value: { notes: [note('1000-0', 'from elsewhere')], changedAt: 1000 }, version: 1 })

  await $.command.run(NOTES(''))
  const ui = await $.ui.mount(PANE)

  expect(box.opened).toBe(1)
  expect((await ui.find({ type: 'Text', text: /elsewhere/ }))?.text).toBe('from elsewhere')
  await ui.unmount()
})

test('a start drops the lists nobody changed in 180 days, and only those', async ($, on) => {
  const box = engine(on)
  const DAY = 24 * 60 * 60 * 1000
  box.now = 400 * DAY
  const list = (changedAt: unknown) => ({ value: { notes: [], changedAt }, version: 1 })
  box.store.set('list:session:local_old', list(100 * DAY))
  box.store.set('list:session:local_recent', list(300 * DAY))
  box.store.set('list:session:local_broken', { value: 'nonsense', version: 1 })
  box.store.set(KEY, list(1))
  box.store.set('notes:old-0.1-session', { value: [], version: 1 })
  box.store.set('something-else', { value: 1, version: 1 })

  await $.session.start(START)

  expect([...box.store.keys()].sort()).toEqual(
    [KEY, 'list:session:local_recent', 'notes:old-0.1-session', 'something-else'].sort(),
  )
})


test('a change after a damaged list comes back writes the good notes only', async ($, on) => {
  const box = engine(on)
  box.store.set(KEY, {
    value: { notes: [{ ...note('1-0', 'good'), createdAt: 1 }, { text: 7 }], changedAt: 1 },
    version: 1,
  })
  await $.session.start(START)

  await $.command.run(NOTES('new'))

  expect(stored(box)).toEqual([{ ...note('1-0', 'good'), createdAt: 1 }, note('1000-1', 'new')])
})

test('a sidebar session id that cannot be read is said so, and nothing goes to the folder', async ($, on) => {
  const box = engine(on)
  box.isHostBroken = true
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start(START)
  box.isHostBroken = false

  await $.command.run(NOTES('later'))

  expect(toasts).toEqual(['Notes: the notes could not be read; try again in a moment.'])
  expect(stored(box)).toEqual([note('1000-0', 'later')])
  expect(box.store.has('list:folder:/work/tree')).toBe(false)
})

test('a list kept with the conversation by version 0.2 is not drawn', async ($, on) => {
  engine(on)
  on('state.get', { plugin: 'session-notes', key: /^notes$/ }, () => ({
    value: { value: { shape: 'notes-4', value: { count: 1, notes: [note('1-0', 'old')] } }, version: 1 },
  }))
  await $.session.start(START)

  const band = await $.ui.mount(BAND)
  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes')
  await band.unmount()
})

test('a list dropped by another session while this one shows it comes back with the next change', async ($, on) => {
  const box = engine(on)
  box.store.set(KEY, { value: { notes: [note('1000-0', 'old idea')], changedAt: 1, revision: 4 }, version: 4 })
  await $.session.start(START)
  box.store.delete(KEY)

  await $.command.run(NOTES('new idea'))

  expect(stored(box)).toEqual([note('1000-0', 'old idea'), note('1000-1', 'new idea')])
  const band = await $.ui.mount(BAND)
  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes (2)')
  await band.unmount()
  await $.command.run(NOTES(''))
  const again = await $.ui.mount(BAND)
  expect((await again.find({ type: 'Button' }))?.props.label).toBe('Notes (2)')
  await again.unmount()
})

test('of two changes, the pane keeps the newer list whichever lands last', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)
  await Promise.all([$.command.run(NOTES('first')), $.command.run(NOTES('second'))])

  const band = await $.ui.mount(BAND)
  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes (2)')
  await band.unmount()
  expect(stored(box)).toEqual([note('1000-0', 'first'), note('1000-1', 'second')])
})

test('a list another session wrote anew after a clean-up shows at the next /notes', async ($, on) => {
  const box = engine(on)
  box.store.set(KEY, { value: { notes: [note('1000-0', 'old')], changedAt: 1, revision: 4 }, version: 4 })
  await $.session.start(START)
  box.store.set(KEY, { value: { notes: [note('2000-0', 'theirs')], changedAt: 2000, revision: 1 }, version: 1 })

  await $.command.run(NOTES(''))
  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /theirs/ }))?.text).toBe('theirs')
  expect(await ui.find({ type: 'Text', text: /^old$/ })).toBeUndefined()
  await ui.unmount()
})

test('a list dropped while this session shows it stays shown after /notes, and comes back with the next change', async ($, on) => {
  const box = engine(on)
  box.store.set(KEY, { value: { notes: [note('1000-0', 'old idea')], changedAt: 1 }, version: 2 })
  await $.session.start(START)
  box.store.delete(KEY)

  await $.command.run(NOTES(''))
  const band = await $.ui.mount(BAND)
  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes (1)')
  await band.unmount()
  await $.command.run(NOTES('new idea'))

  expect(stored(box)).toEqual([note('1000-0', 'old idea'), note('1000-1', 'new idea')])
})

test('"To prompt" leaves the prompt as it was when the note cannot be marked done', async ($, on) => {
  const box = engine(on)
  box.text = 'draft'
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('later'))
  box.isWriteBroken = true

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(box.text).toBe('draft')
  expect(stored(box)).toEqual([note('1000-0', 'later')])
  await ui.unmount()
})

test('a /notes that read the list before a change landed does not draw over it', async ($, on) => {
  const box = engine(on)
  await $.session.start(START)
  await $.command.run(NOTES('first'))
  // The read of /notes waits until the change has landed.
  let release = () => {}
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  box.readGate = held
  const opening = $.command.run(NOTES(''))
  await $.command.run(NOTES('in between'))
  release()
  await opening

  const band = await $.ui.mount(BAND)
  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes (2)')
  await band.unmount()
})

test('"To prompt" whose prompt box cannot be read puts the note back as pending', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start(START)
  await $.command.run(NOTES('later'))
  box.isPromptBroken = true

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(stored(box)).toEqual([note('1000-0', 'later')])
  expect(toasts).toEqual(['Notes: the note could not be put in the prompt box; it stays in the list.'])
  await ui.unmount()
})

test('"To prompt" whose note cannot be put back as pending says to press "Pending again"', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start(START)
  await $.command.run(NOTES('stuck'))
  box.isBusy = true
  box.isWriteBrokenAfterFill = true

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(stored(box)).toEqual([note('1000-0', 'stuck', true)])
  expect(toasts).toEqual([
    'Notes: the note could not be saved.',
    'Notes: the note was not brought to the prompt, but is marked as brought; press "Pending again".',
  ])
  await ui.unmount()
})

test('"To prompt" pressed twice brings the note once', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start(START)
  await $.command.run(NOTES('once'))

  const ui = await $.ui.mount(PANE)
  await Promise.all([ui.press({ key: 'bring-1000-0' }), ui.press({ key: 'bring-1000-0' })])

  expect(box.text).toBe('once')
  expect(stored(box)).toEqual([note('1000-0', 'once', true)])
  expect(toasts).toEqual(['Notes: that note was already brought, changed or deleted; the list is shown again.'])
  await ui.unmount()
})

test('an edit of a note another session deleted is saved as a new note, and says so', async ($, on) => {
  const box = engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start(START)
  await $.command.run(NOTES('soon gone'))
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  const held = box.store.get(KEY)
  box.store.set(KEY, { value: { notes: [], changedAt: 1000, revision: 9 }, version: (held?.version ?? 0) + 1 })

  await ui.input({ key: 'edit-1000-0', text: 'my rewrite', kind: 'submit' })

  expect(toasts).toEqual(['Notes: that note was deleted meanwhile; your text is saved as a new note.'])
  expect(stored(box)).toEqual([note('1000-0', 'my rewrite')])
  expect(await ui.find({ type: 'Input', key: 'edit-1000-0' })).toBeUndefined()
  await ui.unmount()
})

test('"To prompt" of a note rewritten elsewhere brings nothing and shows the list again', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('call Ana'))
  const ui = await $.ui.mount(PANE)
  const held = box.store.get(KEY)
  box.store.set(KEY, {
    value: { notes: [note('1000-0', 'call Ana at 5pm')], changedAt: 1000, revision: 9 },
    version: (held?.version ?? 0) + 1,
  })

  await ui.press({ key: 'bring-1000-0' })

  expect(box.text).toBe('')
  expect(stored(box)).toEqual([note('1000-0', 'call Ana at 5pm')])
  expect((await ui.find({ type: 'Text', text: /5pm/ }))?.text).toBe('call Ana at 5pm')
  await ui.unmount()
})

test('an edit of a note rewritten elsewhere since it began overwrites nothing', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('v1'))
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  const held = box.store.get(KEY)
  box.store.set(KEY, {
    value: { notes: [note('1000-0', 'v2')], changedAt: 1000, revision: 9 },
    version: (held?.version ?? 0) + 1,
  })

  await ui.input({ key: 'edit-1000-0', text: 'v3', kind: 'submit' })

  expect(stored(box)).toEqual([note('1000-0', 'v2')])
  await ui.unmount()
})

test('an edit refuses a rewrite made elsewhere even after the pane redrew', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('v1'))
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  const held = box.store.get(KEY)
  box.store.set(KEY, {
    value: { notes: [note('1000-0', 'v2')], changedAt: 1000, revision: 9 },
    version: (held?.version ?? 0) + 1,
  })
  // Another note saved here redraws the pane with the stored text.
  await $.command.run(NOTES('other'))

  await ui.input({ key: 'edit-1000-0', text: 'v3', kind: 'submit' })

  expect(stored(box)).toEqual([note('1000-0', 'v2'), note('1000-1', 'other')])
  // The refused edit has ended; a new one starts from the stored text and saves.
  expect(await ui.find({ type: 'Input', key: 'edit-1000-0' })).toBeUndefined()
  await ui.press({ key: 'edit-button-1000-0' })
  await ui.input({ key: 'edit-1000-0', text: 'v3', kind: 'submit' })
  expect(stored(box)).toEqual([note('1000-0', 'v3'), note('1000-1', 'other')])
  await ui.unmount()
})

test('an edit of a note brought elsewhere meanwhile is refused and ends', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('v1'))
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1000-0' })
  const held = box.store.get(KEY)
  box.store.set(KEY, {
    value: { notes: [note('1000-0', 'v1', true)], changedAt: 1000, revision: 9 },
    version: (held?.version ?? 0) + 1,
  })

  await ui.input({ key: 'edit-1000-0', text: 'v2', kind: 'submit' })
  await ui.press({ key: 'restore-1000-0' })

  expect(stored(box)).toEqual([note('1000-0', 'v1')])
  expect(await ui.find({ type: 'Input', key: 'edit-1000-0' })).toBeUndefined()
  await ui.unmount()
})

test('a failed "To prompt" puts the note back as pending even if it was rewritten meanwhile', async ($, on) => {
  const box = engine(on)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  await $.command.run(NOTES('v1'))
  box.isBusy = true
  // Another session rewrites the note between the mark and the put-back.
  box.onFill = () => {
    const held = box.store.get(KEY)
    box.store.set(KEY, {
      value: { notes: [note('1000-0', 'v2', true)], changedAt: 1000, revision: 9 },
      version: (held?.version ?? 0) + 1,
    })
  }

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1000-0' })

  expect(stored(box)).toEqual([note('1000-0', 'v2')])
  await ui.unmount()
})
