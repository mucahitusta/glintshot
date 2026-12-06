// Allow-list of local files the renderer may stream through glint-media:// (and main may read on its behalf).
import { resolve } from 'node:path'
import type { Composition } from '../../shared/comp/types'
import { listItems } from '../library'

const norm = (p: string): string => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))

/** Normalized path key (case-insensitive on Windows). */
export const pathKey = norm

const allowed = new Set<string>()

export function allowMedia(path: string | null | undefined): void {
  if (path) allowed.add(norm(path))
}

/** Allow every file a composition references (assets, cursor sidecars, background image). */
export function allowComposition(comp: Composition): void {
  for (const a of Object.values(comp.assets)) {
    allowMedia(a.path)
    allowMedia(a.cursorPath)
  }
  allowMedia(comp.background.imagePath)
}

/** Opened in an editor, produced by the app, or in the library (with its sidecars). */
export function isMediaAllowed(path: string): boolean {
  const n = norm(path)
  if (allowed.has(n)) return true
  return listItems().some((i) => norm(i.path) === n || (i.cursorPath && norm(i.cursorPath) === n) || (i.webcamPath && norm(i.webcamPath) === n))
}

/** URL the renderer uses for a local media file. */
export function mediaUrl(absPath: string): string {
  return `glint-media://file/${encodeURIComponent(absPath)}`
}
