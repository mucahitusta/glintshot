// Live geometry of the mounted timeline (scroll position, viewport, row layout) shared with pointer interactions and
// the media canvases without re-rendering React: the Timeline writes it, others read it and subscribe to changes.
import type { Ms, TrackKind } from '@shared/comp/types'
import { HEAD_W, pxToMs } from './geometry'
import { useEditor } from '../store'

export interface RowGeom {
  trackId: string
  kind: TrackKind
  locked: boolean
  /** display row index */
  index: number
  /** px from the top of the first track row */
  top: number
  height: number
}

export const view = {
  el: null as HTMLDivElement | null,
  scrollLeft: 0,
  /** viewport width of the scroll area (headers included) */
  width: 0,
  rows: [] as RowGeom[],
  /** content y of the first track row (ruler + camera row) */
  rowsTop: 0
}

const listeners = new Set<() => void>()

/** Notify view subscribers (scroll / resize / layout). */
export function emitView(): void {
  for (const fn of listeners) fn()
}

export function onView(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** Lane x (px from time 0) of a client x. */
export function laneXAt(clientX: number): number {
  const el = view.el
  if (!el) return 0
  return clientX - el.getBoundingClientRect().left + el.scrollLeft - HEAD_W
}

/** Composition time at a client x (>= 0). */
export function timeAt(clientX: number): Ms {
  return Math.max(0, pxToMs(laneXAt(clientX), useEditor.getState().timelineZoom))
}

/** y relative to the top of the first track row. */
export function rowYAt(clientY: number): number {
  const el = view.el
  if (!el) return 0
  return clientY - el.getBoundingClientRect().top + el.scrollTop - view.rowsTop
}

/** The row under a client y (clamped to the first/last row), or null without rows. */
export function rowAt(clientY: number): RowGeom | null {
  const rows = view.rows
  if (rows.length === 0) return null
  const y = rowYAt(clientY)
  if (y < 0) return rows[0]
  for (const r of rows) if (y < r.top + r.height) return r
  return rows[rows.length - 1]
}

export const rowOf = (trackId: string): RowGeom | undefined => view.rows.find((r) => r.trackId === trackId)

/** Scroll horizontally when a drag gets near the left/right edge of the lanes. */
export function edgeScroll(clientX: number): void {
  const el = view.el
  if (!el) return
  const r = el.getBoundingClientRect()
  const left = r.left + HEAD_W
  const zone = 36
  if (clientX < left + zone) el.scrollLeft -= Math.ceil((left + zone - clientX) / 3)
  else if (clientX > r.right - zone) el.scrollLeft += Math.ceil((clientX - (r.right - zone)) / 3)
}
