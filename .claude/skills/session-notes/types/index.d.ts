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
      /** The store key of this session's list (its sidebar session's, else its folder's); null until the start found it. */
      place: string | null
      /** The list as last read from the store or written to it, for drawing, with its revision (kept in the stored list too); the store holds it. */
      shown: { notes: Note[]; revision: number }
      /** How many changes of this session landed in the store: a load read before one of them does not draw over it. */
      landed: number
      /** How many notes were saved: the new-note field's key, so a save draws an empty field. */
      saves: number
      /** The id of the note being edited, or null. */
      editing: string | null
    }
  }
}
