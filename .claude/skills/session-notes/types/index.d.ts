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
      /** The notes, kept with the conversation: a rewind puts back the list as it stood, `/clear` starts without it. */
      notes: Shaped<Note[]>
      /** How many notes were saved: the new-note field's key, so a save draws an empty field. */
      saves: number
      /** The id of the note being edited, or null. */
      editing: string | null
    }
  }
}
