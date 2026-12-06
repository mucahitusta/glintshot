// Editor commands shared by shortcuts, toolbars and context menus. Each acts on the current selection / playhead.
import { addMarker, copyClips, deleteClips, duplicateClips, newClipIds, pasteClips, rippleDelete, splitClip, type ClipboardPayload } from '@shared/comp/ops'
import { clipEnd, findClip } from '@shared/comp/timing'
import type { Composition } from '@shared/comp/types'
import { useEditor } from './store'

const ZOOM_STEP = 1.25

let clipboard: ClipboardPayload | null = null

function commitSelecting(before: Composition, next: Composition): void {
  if (next === before) return
  const st = useEditor.getState()
  st.commit(next)
  const ids = newClipIds(before, next)
  if (ids.length) st.select(ids)
}

/** Delete the selected clips. */
export function deleteSelected(): void {
  const st = useEditor.getState()
  if (st.selection.clipIds.length === 0) return
  if (st.apply(deleteClips, st.selection.clipIds)) st.clearSelection()
}

/** Delete the selected clips and close the gaps they leave. */
export function rippleDeleteSelected(): void {
  const st = useEditor.getState()
  const ids = st.selection.clipIds
  if (ids.length === 0) return
  let next = st.comp
  for (const id of ids) next = rippleDelete(next, id)
  if (next !== st.comp) { st.commit(next); st.clearSelection() }
}

/** Split the selected clips under the playhead (every clip under it on unlocked tracks when nothing is selected). */
export function splitAtPlayhead(): void {
  const st = useEditor.getState()
  const t = st.playhead
  const under = (id: string): boolean => {
    const f = findClip(st.comp, id)
    return !!f && t > f.clip.start && t < clipEnd(f.clip)
  }
  let ids = st.selection.clipIds.filter(under)
  if (ids.length === 0) {
    ids = []
    for (const tr of st.comp.tracks) if (!tr.locked) for (const c of tr.clips) if (t > c.start && t < clipEnd(c)) ids.push(c.id)
  }
  let next = st.comp
  for (const id of ids) next = splitClip(next, id, t)
  if (next !== st.comp) st.commit(next)
}

/** Copy the selected clips to the editor clipboard. */
export function copySelection(): boolean {
  const st = useEditor.getState()
  if (st.selection.clipIds.length === 0) return false
  clipboard = copyClips(st.comp, st.selection.clipIds)
  return clipboard.clips.length > 0
}

/** Paste the clipboard at the playhead. */
export function pasteAtPlayhead(): void {
  if (!clipboard) return
  const st = useEditor.getState()
  commitSelecting(st.comp, pasteClips(st.comp, clipboard, st.playhead))
}

/** Duplicate the selected clips right after themselves. */
export function duplicateSelection(): void {
  const st = useEditor.getState()
  const ids = st.selection.clipIds
  if (ids.length === 0) return
  let first = Infinity
  let last = 0
  for (const id of ids) {
    const f = findClip(st.comp, id)
    if (f) { first = Math.min(first, f.clip.start); last = Math.max(last, clipEnd(f.clip)) }
  }
  if (!Number.isFinite(first)) return
  commitSelecting(st.comp, duplicateClips(st.comp, ids, last - first))
}

/** Select every clip on unlocked tracks. */
export function selectAll(): void {
  const st = useEditor.getState()
  const ids: string[] = []
  for (const tr of st.comp.tracks) if (!tr.locked) for (const c of tr.clips) ids.push(c.id)
  st.select(ids)
}

/** Add a marker at the playhead (unless one is already there). */
export function addMarkerAtPlayhead(): void {
  const st = useEditor.getState()
  const t = st.playhead
  if (st.comp.markers.some((m) => Math.abs(m.t - t) < 1)) return
  st.apply(addMarker, t)
}

/** Zoom the timeline in (+1) or out (-1). */
export function zoomTimeline(dir: 1 | -1): void {
  const st = useEditor.getState()
  st.setTimelineZoom(dir > 0 ? st.timelineZoom * ZOOM_STEP : st.timelineZoom / ZOOM_STEP)
}
