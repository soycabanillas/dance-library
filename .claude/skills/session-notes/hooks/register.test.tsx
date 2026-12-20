import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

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

type Kept = Record<string, unknown>

// Stands for the engine: one store, one session id, a prompt box.
const engine = (
  on: On,
  kept: Kept,
  session = 'session-a',
) => {
  const box = {
    text: '',
    isBusy: false,
    isStoreBroken: false,
    isRegisterBroken: false,
    isWriteBroken: false,
    session,
    opened: 0,
    // When set, the next store.set waits for it: a slow write.
    hold: null as Promise<void> | null,
    // Set while a held store.set waits.
    isHolding: false,
    // When set, session.id answers `skip` more times, then waits for `wait`
    // and answers with the session in force once it is released.
    idGate: null as { skip: number, wait: Promise<void> } | null,
    isIdHeld: false,
    isIdBroken: false,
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
  on('session.id', async () => {
    if (box.isIdBroken) {
      throw new Error('no id')
    }
    const gate = box.idGate

    if (gate !== null) {
      if (gate.skip > 0) {
        gate.skip -= 1
      } else {
        box.idGate = null
        box.isIdHeld = true
        await gate.wait
        box.isIdHeld = false
      }
    }

    return { value: box.session }
  })
  on('clock.now', () => ({ value: 1000 }))
  // A real wait, kept short: the mod waits at most this long for a load.
  on('clock.sleep', async () => {
    const { setTimeout: later } = globalThis as unknown as {
      setTimeout: (run: () => void, ms: number) => unknown
    }
    await new Promise<void>(resolve => {
      later(resolve, 20)
    })

    return { value: undefined }
  })
  on('store.get', (_, e) => {
    if (box.isStoreBroken) {
      throw new Error('locked')
    }

    return { value: kept[e.key] }
  })
  on('store.set', async (_, e) => {
    const wait = box.hold
    box.hold = null
    if (wait) {
      box.isHolding = true
      await wait
      box.isHolding = false
    }
    if (box.isWriteBroken) {
      throw new Error('disk full')
    }
    kept[e.key] = e.value

    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    delete kept[e.key]

    return { value: undefined }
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

test('a note is written, kept under its session, and nothing is sent', async ($, on) => {
  const kept: Kept = {}
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: '  ask about the retry count  ', kind: 'submit' })

  expect((await ui.find({ type: 'Text', text: /retry/ }))?.text).toBe(
    'ask about the retry count',
  )
  expect(Object.keys(kept)).toEqual(['notes:session-a'])
  expect(box.text).toBe('')
  // The field the note was typed in is gone: an empty one stands in its place.
  expect(await ui.find({ type: 'Input', key: 'new-note-0' })).toBeUndefined()
  expect((await ui.find({ type: 'Input', key: 'new-note-1' }))?.props.value).toBeUndefined()
  await ui.unmount()
})

test('a blank note is not saved', async ($, on) => {
  const kept: Kept = {}
  engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: '   ', kind: 'submit' })

  expect(Object.keys(kept)).toEqual([])
  await ui.unmount()
})

test('a session reads its own notes back, not another session\'s', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'mine', createdAt: 1, isDone: false },
    ],
    'notes:session-b': [
      { id: '2-0', text: 'theirs', createdAt: 2, isDone: false },
    ],
  }
  engine(on, kept, 'session-a')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /mine/ }))?.text).toBe('mine')
  expect(await ui.find({ type: 'Text', text: /theirs/ })).toBeUndefined()
  await ui.unmount()
})

test('"To prompt" adds the note after the draft and marks it done', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'check the migration', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  box.text = 'half a draft'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1-0' })

  expect(box.text).toBe('half a draft\ncheck the migration')
  expect(kept['notes:session-a']).toEqual([
    { id: '1-0', text: 'check the migration', createdAt: 1, isDone: true },
  ])
  await ui.unmount()
})

test('"Edit" opens the note in a field, and saving rewrites it', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'first words', createdAt: 1, isDone: false },
    ],
  }
  engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1-0' })

  expect((await ui.find({ type: 'Input', key: 'edit-1-0' }))?.props.value).toBe(
    'first words',
  )
  await ui.input({ key: 'edit-1-0', text: 'better words', kind: 'submit' })

  expect(kept['notes:session-a']).toEqual([
    { id: '1-0', text: 'better words', createdAt: 1, isDone: false },
  ])
  expect(await ui.find({ type: 'Input', key: 'edit-1-0' })).toBeUndefined()
  await ui.unmount()
})

test('"Cancel" leaves the note as it was', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'first words', createdAt: 1, isDone: false },
    ],
  }
  engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1-0' })
  await ui.press({ key: 'cancel-1-0' })

  expect((await ui.find({ type: 'Text', text: /first/ }))?.text).toBe('first words')
  expect(await ui.find({ type: 'Input', key: 'edit-1-0' })).toBeUndefined()
  await ui.unmount()
})

test('deleting the last note removes the session\'s key', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'drop me', createdAt: 1, isDone: false },
    ],
  }
  engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'delete-1-0' })

  expect(Object.keys(kept)).toEqual([])
  await ui.unmount()
})

test('the band counts the pending notes', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'one', createdAt: 1, isDone: false },
      { id: '2-0', text: 'two', createdAt: 2, isDone: true },
    ],
  }
  engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({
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
  })

  expect((await ui.find({ type: 'Button' }))?.props.label).toBe('Notes (1)')
  await ui.unmount()
})

test('"/notes some idea" saves the idea without opening the pane', async ($, on) => {
  const kept: Kept = {}
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({
    command: 'notes',
    args: ' remember the banner ',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 80 },
  })

  expect(kept['notes:session-a']).toEqual([
    { id: '1000-0', text: 'remember the banner', createdAt: 1000, isDone: false },
  ])
  expect(box.opened).toBe(0)
})

test('a busy prompt box leaves the note pending', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'later', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  box.isBusy = true
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'bring-1-0' })

  expect(box.text).toBe('')
  expect(kept['notes:session-a']).toEqual([
    { id: '1-0', text: 'later', createdAt: 1, isDone: false },
  ])
  await ui.unmount()
})

test('a blank edit changes nothing', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'keep me', createdAt: 1, isDone: false },
    ],
  }
  engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1-0' })
  await ui.input({ key: 'edit-1-0', text: '   ', kind: 'submit' })

  expect((await ui.find({ type: 'Text', text: /keep/ }))?.text).toBe('keep me')
  await ui.unmount()
})

test('a damaged stored list keeps its good notes and the session starts', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'good', createdAt: 1, isDone: false },
      { text: 'no id' },
      'not a note',
    ],
  }
  engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /good/ }))?.text).toBe('good')
  expect(await ui.find({ type: 'Text', text: /no id/ })).toBeUndefined()
  await ui.unmount()
})

test('a store that cannot be read does not stop the session from starting', async ($, on) => {
  const box = engine(on, {})
  box.isStoreBroken = true
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  const started = await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(started.cwd).toBe('/')
  expect(toasts.length).toBe(1)
})

const NOTES = (args: string) => ({
  command: 'notes',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 80 },
} as const)

test('a store that could not be read at the start is never overwritten', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'older', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  box.isStoreBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(NOTES('while broken'))

  // Still unreadable: nothing is written over the stored list.
  expect(kept['notes:session-a']).toEqual([
    { id: '1-0', text: 'older', createdAt: 1, isDone: false },
  ])
  expect(toasts.length).toBe(2)

  // Readable again: the stored notes are loaded first, then the new one added.
  box.isStoreBroken = false
  await $.command.run(NOTES('after'))

  expect(kept['notes:session-a']).toEqual([
    { id: '1-0', text: 'older', createdAt: 1, isDone: false },
    { id: '1000-1', text: 'after', createdAt: 1000, isDone: false },
  ])
})

test('a /notes that cannot be added still loads the notes, and says which failed', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'older', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  box.isRegisterBroken = true
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /older/ }))?.text).toBe('older')
  expect(toasts).toEqual(['Notes: the /notes command could not be added.'])
  await ui.unmount()
})

test('two quick changes are saved in the order they were made', async ($, on) => {
  const kept: Kept = {}
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  let release = () => {}
  box.hold = new Promise<void>(resolve => {
    release = resolve
  })
  const first = $.command.run(NOTES('first'))
  const second = $.command.run(NOTES('second'))
  // Let both changes run as far as they can before the first write lands.
  // The test runner has timers; the mod's own types leave them out.
  const { setTimeout: later } = globalThis as unknown as {
    setTimeout: (run: () => void, ms: number) => unknown
  }
  await new Promise<void>(resolve => {
    later(resolve, 10)
  })
  release()
  await Promise.all([first, second])

  expect(kept['notes:session-a']).toEqual([
    { id: '1000-0', text: 'first', createdAt: 1000, isDone: false },
    { id: '1000-1', text: 'second', createdAt: 1000, isDone: false },
  ])
})

test('a note that cannot be saved is not shown as saved, and the field keeps it', async ($, on) => {
  const kept: Kept = {}
  const box = engine(on, kept)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.isWriteBroken = true

  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'new-note-0', text: 'lost?', kind: 'submit' })

  expect(await ui.find({ type: 'Text', text: /lost/ })).toBeUndefined()
  expect(await ui.find({ type: 'Input', key: 'new-note-0' })).toBeDefined()
  expect(toasts).toEqual(['Notes: the note could not be saved.'])
  await ui.unmount()
})

test('an edit that cannot be saved stays open', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'first draft', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'edit-button-1-0' })
  box.isWriteBroken = true
  await ui.input({ key: 'edit-1-0', text: 'second draft', kind: 'submit' })

  expect(await ui.find({ type: 'Input', key: 'edit-1-0' })).toBeDefined()
  expect(kept['notes:session-a']).toEqual([
    { id: '1-0', text: 'first draft', createdAt: 1, isDone: false },
  ])
  await ui.unmount()
})

test('a new session whose notes cannot be read shows none of the last session\'s', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'from a', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.session = 'session-b'
  box.isStoreBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect(await ui.find({ type: 'Text', text: /from a/ })).toBeUndefined()
  await ui.unmount()
})

test('"/notes some idea" says so when the note could not be saved', async ($, on) => {
  const box = engine(on, {})
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.isWriteBroken = true

  const result = await $.command.run(NOTES('buy milk'))

  expect(result.text).toBe('The note could not be saved.')
})

test('a session start does not wait for a note still being saved', async ($, on) => {
  const kept: Kept = {}
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.hold = new Promise<void>(() => {})
  const stuck = $.command.run(NOTES('stuck')).catch(() => undefined)

  const started = await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(started.cwd).toBe('/')
  void stuck
})

test('a session that starts while a note is still being saved shows none of the last one\'s', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'from a', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let release = () => {}
  box.hold = new Promise<void>(resolve => {
    release = resolve
  })
  const saving = $.command.run(NOTES('also from a'))
  const { setTimeout: later } = globalThis as unknown as {
    setTimeout: (run: () => void, ms: number) => unknown
  }
  while (!box.isHolding) {
    await new Promise<void>(resolve => {
      later(resolve, 1)
    })
  }
  box.session = 'session-b'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect(await ui.find({ type: 'Text', text: /from a/ })).toBeUndefined()
  release()
  await saving
  expect(await ui.find({ type: 'Text', text: /from a/ })).toBeUndefined()
  await ui.unmount()
})

test('a session that starts in the middle of a change never has its list written under the old session', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'from a', createdAt: 1, isDone: false },
    ],
    'notes:session-b': [
      { id: '2-0', text: 'from b', createdAt: 2, isDone: false },
    ],
  }
  const box = engine(on, kept)
  on('ui.toast', () => ({ value: undefined }))
  // Session a's list is unread, so the change reads it first.
  box.isStoreBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.isStoreBroken = false

  // The change takes session a's key, then waits as it asks for the session
  // again: session b starts in that moment.
  let release = () => {}
  box.idGate = {
    skip: 1,
    wait: new Promise<void>(resolve => {
      release = resolve
    }),
  }
  const saving = $.command.run(NOTES('late'))
  const { setTimeout: later } = globalThis as unknown as {
    setTimeout: (run: () => void, ms: number) => unknown
  }
  while (!box.isIdHeld) {
    await new Promise<void>(resolve => {
      later(resolve, 1)
    })
  }
  box.session = 'session-b'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  release()
  await saving

  expect(kept['notes:session-a']).toEqual([
    { id: '1-0', text: 'from a', createdAt: 1, isDone: false },
  ])
  expect(kept['notes:session-b']).toEqual([
    { id: '2-0', text: 'from b', createdAt: 2, isDone: false },
  ])
})

test('a save of the last session that lands after a new one started leaves the new field alone', async ($, on) => {
  const kept: Kept = {}
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let release = () => {}
  box.hold = new Promise<void>(resolve => {
    release = resolve
  })
  const saving = $.command.run(NOTES('from a'))
  const { setTimeout: later } = globalThis as unknown as {
    setTimeout: (run: () => void, ms: number) => unknown
  }
  while (!box.isHolding) {
    await new Promise<void>(resolve => {
      later(resolve, 1)
    })
  }
  box.session = 'session-b'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  // The new session's own field, whatever its key.
  const field = (await ui.find({ type: 'Input' }))?.key
  expect(field).toBeDefined()
  release()
  await saving

  expect(kept['notes:session-a']).toEqual([
    { id: '1000-0', text: 'from a', createdAt: 1000, isDone: false },
  ])
  // The new session's field was not drawn again, so what is typed there stays.
  expect(await ui.find({ type: 'Input', key: field })).toBeDefined()
  await ui.unmount()
})

test('a new session draws its note field under a new key', async ($, on) => {
  const kept: Kept = {}
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const before = await $.ui.mount(PANE)
  const fieldA = (await before.find({ type: 'Input' }))?.key
  await before.unmount()
  box.session = 'session-b'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  const fieldB = (await ui.find({ type: 'Input' }))?.key

  expect(fieldA).toBeDefined()
  expect(fieldB).toBeDefined()
  expect(fieldB).not.toBe(fieldA)
  await ui.unmount()
})

test('a new session draws a new note field even when the last one\'s notes were never read', async ($, on) => {
  const box = engine(on, {})
  on('ui.toast', () => ({ value: undefined }))
  box.isStoreBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const before = await $.ui.mount(PANE)
  const fieldA = (await before.find({ type: 'Input' }))?.key
  await before.unmount()
  box.isStoreBroken = false
  box.session = 'session-b'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Input' }))?.key).not.toBe(fieldA)
  await ui.unmount()
})

// A swap (`/clear`, `/resume`) runs the same fresh start from its
// `session.load` hook, once the new id is bound. The test kit cannot stand in
// for the engine's new id there, so the fresh start is driven by a start under
// the new id.
test('a fresh start under a new id shows that session\'s notes in the pane and the band, never the last one\'s', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'from a', createdAt: 1, isDone: false },
      { id: '1-1', text: 'also from a', createdAt: 1, isDone: false },
    ],
    'notes:session-b': [
      { id: '2-0', text: 'from b', createdAt: 2, isDone: false },
    ],
  }
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const before = await $.ui.mount(PANE)
  const fieldA = (await before.find({ type: 'Input' }))?.key
  await before.unmount()

  box.session = 'session-b'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /from a/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /from b/ }))?.text).toBe('from b')
  expect((await ui.find({ type: 'Input' }))?.key).not.toBe(fieldA)
  await ui.unmount()
  const band = await $.ui.mount({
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
  })
  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes (1)')
  await band.unmount()
})

test('a session id that cannot be read leaves the Notes button drawn', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'later', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.isIdBroken = true

  const band = await $.ui.mount({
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
  })

  expect((await band.find({ type: 'Button' }))?.props.label).toBe('Notes (1)')
  await band.unmount()
})

// A rewind runs the same fresh start from its `session.load` hook when this
// session's list was never read; a start under the same id drives it here.
test('the same session started again keeps its note field and reads a list it could not read before', async ($, on) => {
  const kept: Kept = {
    'notes:session-a': [
      { id: '1-0', text: 'from a', createdAt: 1, isDone: false },
    ],
  }
  const box = engine(on, kept)
  on('ui.toast', () => ({ value: undefined }))
  box.isStoreBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const before = await $.ui.mount(PANE)
  const fieldA = (await before.find({ type: 'Input' }))?.key
  await before.unmount()
  box.isStoreBroken = false
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect(fieldA).toBeDefined()
  expect((await ui.find({ type: 'Input' }))?.key).toBe(fieldA)
  expect((await ui.find({ type: 'Text', text: /from a/ }))?.text).toBe('from a')
  await ui.unmount()
})

test('a field drawn while the session id could not be read is drawn again for the next session', async ($, on) => {
  const box = engine(on, {})
  on('ui.toast', () => ({ value: undefined }))
  box.isIdBroken = true
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  box.isIdBroken = false
  const before = await $.ui.mount(PANE)
  const fieldA = (await before.find({ type: 'Input' }))?.key
  await before.unmount()
  box.session = 'session-b'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(PANE)

  expect(fieldA).toBeDefined()
  expect((await ui.find({ type: 'Input' }))?.key).not.toBe(fieldA)
  await ui.unmount()
})
