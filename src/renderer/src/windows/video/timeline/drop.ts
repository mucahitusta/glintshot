// Dropping media assets (from the media bin) and OS files onto a lane: they are placed at the drop time on that
// track, or on the nearest compatible track in display order (a new track is created when there is none).
import { createAudioClip, createImageClip, createVideoClip } from '@shared/comp/factory'
import { addAsset, addClip, addTrack, newClipIds, nextTrack, setTransition, trackKindFor } from '@shared/comp/ops'
import { applyTemplate } from '@shared/comp/templates'
import { canPlace, DEFAULT_IMAGE_MS, TRANSITION_KINDS, type Transition, type Clip, type ClipType, type Composition, type MediaAsset, type Ms } from '@shared/comp/types'
import { toast } from '@renderer/ui'
import i18n from '../../../i18n'
import { invoke } from '../../../lib/api'
import { addImported, ASSET_DRAG_TYPE, dropFiles } from '../document'
import { TEMPLATE_DRAG_TYPE, TRANSITION_DRAG_TYPE } from '../panels/dnd'
import { useEditor } from '../store'
import { displayOrder } from './geometry'

const clipTypeOf = (a: MediaAsset): ClipType => (a.kind === 'video' ? 'video' : a.kind === 'image' ? 'image' : 'audio')

/** The track for a clip type: `trackId` when compatible, else the nearest compatible one in display order. */
function pickTrack(comp: Composition, trackId: string, type: ClipType): { comp: Composition; trackId: string } {
  const rows = displayOrder(comp.tracks)
  const at = rows.findIndex((t) => t.id === trackId)
  let best: string | null = null
  let bestD = Infinity
  rows.forEach((t, i) => {
    if (t.locked || !canPlace(t.kind, type)) return
    const d = at < 0 ? i : Math.abs(i - at)
    if (d < bestD) { bestD = d; best = t.id }
  })
  if (best) return { comp, trackId: best }
  const fresh = nextTrack(comp, trackKindFor(type))
  return { comp: addTrack(comp, fresh), trackId: fresh.id }
}

function clipFor(asset: MediaAsset, start: Ms, trackId: string): Clip {
  if (asset.kind === 'video') return createVideoClip(asset, start, trackId)
  if (asset.kind === 'image') return createImageClip(asset, start, trackId)
  return createAudioClip(asset, start, trackId)
}

/** Place assets one after another from `start` on (or near) `trackId`; returns the new composition. */
export function placeAssets(comp: Composition, assets: readonly MediaAsset[], trackId: string, start: Ms): Composition {
  let next = comp
  let at = start
  for (const asset of assets) {
    if (!next.assets[asset.id]) next = addAsset(next, asset)
    const r = pickTrack(next, trackId, clipTypeOf(asset))
    next = addClip(r.comp, clipFor(asset, at, r.trackId))
    at += asset.kind === 'image' ? DEFAULT_IMAGE_MS : Math.max(0, asset.durationMs)
  }
  return next
}

function commitSelecting(before: Composition, next: Composition): void {
  if (next === before) return
  const st = useEditor.getState()
  st.commit(next)
  const ids = newClipIds(before, next)
  if (ids.length) st.select(ids)
}

/** Lane drops: media assets, OS files and text templates. */
export const isLaneDrag = (dt: DataTransfer): boolean =>
  dt.types.includes(ASSET_DRAG_TYPE) || dt.types.includes('Files') || dt.types.includes(TEMPLATE_DRAG_TYPE)

export const isTransitionDrag = (dt: DataTransfer): boolean => dt.types.includes(TRANSITION_DRAG_TYPE)

/** Parse a transition drag payload. */
export function transitionPayload(dt: DataTransfer): Transition | null {
  try {
    const v = JSON.parse(dt.getData(TRANSITION_DRAG_TYPE)) as Partial<Transition>
    if (!v || !TRANSITION_KINDS.includes(v.kind as Transition['kind'])) return null
    const durationMs = Number(v.durationMs)
    return { kind: v.kind as Transition['kind'], durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 500 }
  } catch {
    return null
  }
}

/** Apply a dropped transition to a clip: transitionIn on its left half, transitionOut on its right half. */
export function dropTransition(dt: DataTransfer, clipId: string, which: 'in' | 'out'): boolean {
  const tr = transitionPayload(dt)
  if (!tr) return false
  const st = useEditor.getState()
  st.apply(setTransition, clipId, which, tr)
  st.select([clipId])
  return true
}

/** Handle a drop on a lane at time `t` on track `trackId`. */
export async function dropOnLane(dt: DataTransfer, trackId: string, t: Ms): Promise<void> {
  const assetId = dt.getData(ASSET_DRAG_TYPE)
  const st = useEditor.getState()
  const templateId = dt.getData(TEMPLATE_DRAG_TYPE)
  if (templateId) {
    const r = pickTrack(st.comp, trackId, 'text')
    commitSelecting(st.comp, applyTemplate(r.comp, templateId, t, r.trackId))
    return
  }
  if (assetId) {
    const asset = st.comp.assets[assetId]
    if (asset) commitSelecting(st.comp, placeAssets(st.comp, [asset], trackId, t))
    return
  }
  const files = dt.files
  if (!files || files.length === 0) return
  const paths: string[] = []
  for (const f of Array.from(files)) {
    const p = window.glint.pathForFile(f)
    if (p) paths.push(p)
  }
  if (paths.some((p) => /\.glint$/i.test(p))) { await dropFiles(files, { place: true }); return }
  try {
    const items = await invoke('comp:importMedia', paths)
    if (items.length === 0) {
      toast('error', i18n.t('errors.unsupported', { ns: 'video' }))
      return
    }
    // screen recordings with a webcam sidecar keep the editor's picture-in-picture placement
    if (items.some((it) => it.webcam)) { addImported(items, t); return }
    const cur = useEditor.getState().comp
    commitSelecting(cur, placeAssets(cur, items.map((it) => it.asset), trackId, t))
  } catch {
    toast('error', i18n.t('errors.import', { ns: 'video' }))
  }
}
