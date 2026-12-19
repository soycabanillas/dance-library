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
      notes: Shaped<Note[]>
      /** How many notes this session saved: the new-note field's key, so a save draws an empty field. */
      saves: number
      /** The id of the note being edited, or null. */
      editing: string | null
      /** Whether this session's stored list has been read; nothing is written until it has. */
      isLoaded: boolean
    }
  }
}
