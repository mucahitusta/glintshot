// Shared insertion helpers of the left panels: put new overlay clips at the playhead (stacked on overlay tracks like
// applyTemplate does), select them, and resolve the selected clips the transition/effect panels act on.
import { useMemo } from 'react'
import { addClip, addTrack, fitsOnTrack, newClipIds, nextTrack } from '@shared/comp/ops'
import { applyTemplate } from '@shared/comp/templates'
import { clipEnd } from '@shared/comp/timing'
import { canPlace, type Clip, type ClipType, type Composition, type Ms } from '@shared/comp/types'
import { useEditor } from '../store'

/** The first unlocked overlay track (a new one on top when there is none). */
export function baseOverlayTrack(comp: Composition): { comp: Composition; trackId: string } {
  const existing = comp.tracks.find((tr) => tr.kind === 'overlay' && !tr.locked)
  if (existing) return { comp, trackId: existing.id }
  const fresh = nextTrack(comp, 'overlay')
  return { comp: addTrack(comp, fresh), trackId: fresh.id }
}

const overlaps = (a: Clip, b: Clip): boolean => a.start < clipEnd(b) && b.start < clipEnd(a)

/** Stack `clips` (bottom -> top) on overlay tracks from `baseId` upwards, creating overlay tracks on top when needed. */
export function placeStacked(comp: Composition, clips: readonly Clip[], baseId: string): Composition {
  let out = comp
  const placed: { clip: Clip; trackId: string }[] = []
  for (const raw of clips) {
    const floor = placed
      .filter((p) => overlaps(p.clip, raw))
      .reduce((m, p) => Math.max(m, out.tracks.findIndex((t) => t.id === p.trackId) + 1), out.tracks.findIndex((t) => t.id === baseId))
    let target = out.tracks.find((t, i) => i >= floor && !t.locked && canPlace(t.kind, raw.type) && fitsOnTrack(t, { ...raw, trackId: t.id }))
    if (!target) {
      // above the topmost overlay track, so new elements land on top of what is already there
      target = nextTrack(out, 'overlay')
      out = addTrack(out, target)
    }
    const clip = { ...raw, trackId: target.id }
    out = addClip(out, clip)
    placed.push({ clip, trackId: target.id })
  }
  return out
}

function commitAndSelect(before: Composition, next: Composition): string[] {
  if (next === before) return []
  const st = useEditor.getState()
  st.commit(next)
  const ids = newClipIds(before, next)
  if (ids.length) st.select(ids)
  return ids
}

/** Build clips at the playhead (`build(start, trackId)`), add them as one undo step and select them. */
export function insertClips(build: (start: Ms, trackId: string) => Clip[], start?: Ms): string[] {
  const st = useEditor.getState()
  const at = start ?? st.playhead
  const base = baseOverlayTrack(st.comp)
  return commitAndSelect(st.comp, placeStacked(base.comp, build(at, base.trackId), base.trackId))
}

/** Apply a text template at the playhead (or `start`) on the first overlay track and select its clips. */
export function insertTemplate(templateId: string, start?: Ms): string[] {
  const st = useEditor.getState()
  const at = start ?? st.playhead
  const base = baseOverlayTrack(st.comp)
  return commitAndSelect(st.comp, applyTemplate(base.comp, templateId, at, base.trackId))
}

const VISUAL: readonly ClipType[] = ['video', 'image', 'text', 'shape']
const TRANSITIONABLE: readonly ClipType[] = ['video', 'image', 'text', 'shape', 'region']

function selectedOf(comp: Composition, ids: readonly string[], types: readonly ClipType[]): Clip[] {
  if (ids.length === 0) return []
  const out: Clip[] = []
  for (const tr of comp.tracks) {
    if (tr.locked) continue
    for (const c of tr.clips) if (ids.includes(c.id) && types.includes(c.type)) out.push(c)
  }
  return out
}

/** Selected, unlocked clips effects can apply to (video, image, text, shape). */
export const selectedVisual = (comp: Composition, ids: readonly string[]): Clip[] => selectedOf(comp, ids, VISUAL)
/** Selected, unlocked clips transitions can apply to (every visual clip, regions included). */
export const selectedTransitionable = (comp: Composition, ids: readonly string[]): Clip[] => selectedOf(comp, ids, TRANSITIONABLE)

/** React hook: the selected clips matching `pick`, recomputed when the composition or the selection changes. */
export function useSelectedClips(pick: (comp: Composition, ids: readonly string[]) => Clip[]): Clip[] {
  const comp = useEditor((st) => st.comp)
  const ids = useEditor((st) => st.selection.clipIds)
  return useMemo(() => pick(comp, ids), [pick, comp, ids])
}
