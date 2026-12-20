export type Note = {
  id: string
  text: string
  createdAt: number
  /** Brought to the chat already: kept, drawn dim, until deleted. */
  isDone: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'session-notes': {
      /** The list in front, and the store key it was read for (null: none read yet). */
      notes: Shaped<{ key: string | null, list: Note[] }>
      /** How many notes this session saved: the new-note field's key, so a save draws an empty field. */
      saves: number
      /** The id of the note being edited, or null. */
      editing: string | null
      /** Whether a session has started before this one: each start after the first draws a new note field. */
      hasStarted: boolean
    }
  }
}
