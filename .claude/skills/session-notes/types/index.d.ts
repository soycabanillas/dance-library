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
      /** The notes and their change number (each hidden row carries its number), kept with the conversation: a rewind puts back the list as it stood, `/clear` starts without it. */
      notes: Shaped<{ count: number; notes: Note[] }>
      /** 'loading' while the notes load, 'failed' after a load that failed, else null; changes are refused while set; not kept. */
      blocked: 'loading' | 'failed' | null
      /** The highest number a row carried at the last load; not kept. */
      seen: number
      /** How many notes were saved: the new-note field's key, so a save draws an empty field. */
      saves: number
      /** The id of the note being edited, or null. */
      editing: string | null
    }
  }
}
