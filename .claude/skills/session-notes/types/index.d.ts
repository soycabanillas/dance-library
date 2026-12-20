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
      /** The store key of the session the note field was drawn for, '?' when its id could not be read, or null before the first start: a field drawn for another session (or an unknown one) is drawn again. */
      fieldFor: string | null
    }
  }
}
