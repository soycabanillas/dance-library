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
  const box = { text: '', isBusy: false, isStoreBroken: false, opened: 0 }
  on('command.register', () => ({ value: { command: 'notes' } }))
  on('ui.open', () => {
    box.opened += 1

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: session }))
  on('clock.now', () => ({ value: 1000 }))
  on('store.get', (_, e) => {
    if (box.isStoreBroken) {
      throw new Error('locked')
    }

    return { value: kept[e.key] }
  })
  on('store.set', (_, e) => {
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
