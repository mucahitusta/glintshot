import type { EditorDocument } from './types'

export const HISTORY_LIMIT = 200
export const COALESCE_WINDOW_MS = 700

export interface History {
  past: EditorDocument[]
  present: EditorDocument
  future: EditorDocument[]
  /** Key + timestamp of the last commit, for merging rapid repeated edits (nudges, slider drags). */
  coalesce?: { key: string; at: number }
  /** Increments on every present change; lets the UI compare against the last saved revision. */
  revision: number
}

export interface CommitOptions {
  coalesceKey?: string
  now?: number
  windowMs?: number
}

export function createHistory(doc: EditorDocument): History {
  return { past: [], present: doc, future: [], revision: 0 }
}

export const canUndo = (h: History): boolean => h.past.length > 0
export const canRedo = (h: History): boolean => h.future.length > 0

/** Record a new document state. Equal (===) documents are ignored. Any redo branch is truncated. */
export function commit(h: History, doc: EditorDocument, opts: CommitOptions = {}): History {
  if (doc === h.present) return h
  const now = opts.now ?? Date.now()
  const win = opts.windowMs ?? COALESCE_WINDOW_MS
  const key = opts.coalesceKey
  const merge = !!key && h.coalesce?.key === key && now - h.coalesce.at <= win && h.past.length > 0 && h.future.length === 0
  const coalesce = key ? { key, at: now } : undefined
  if (merge) return { ...h, present: doc, coalesce, revision: h.revision + 1 }
  const past = [...h.past, h.present]
  if (past.length > HISTORY_LIMIT) past.shift()
  return { past, present: doc, future: [], coalesce, revision: h.revision + 1 }
}

export function undo(h: History): History {
  if (h.past.length === 0) return h
  const past = h.past.slice(0, -1)
  return { past, present: h.past[h.past.length - 1], future: [h.present, ...h.future], revision: h.revision + 1 }
}

export function redo(h: History): History {
  if (h.future.length === 0) return h
  const [next, ...future] = h.future
  return { past: [...h.past, h.present], present: next, future, revision: h.revision + 1 }
}
