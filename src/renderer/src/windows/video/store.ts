// Editor state: the composition with undo/redo history (rapid edits sharing a coalesce key merge into one step), the
// selection, playhead/transport flags and view settings. Every model op is exposed as a typed action (see `ops`).
import { create } from 'zustand'
import * as O from '@shared/comp/ops'
import { createComposition } from '@shared/comp/factory'
import { findClip } from '@shared/comp/timing'
import type { Composition, Ms } from '@shared/comp/types'
import type { EditorDocument } from '@shared/comp/io'

const HISTORY_LIMIT = 200
const COALESCE_MS = 600

/**
 * The selected keyframe. `prop` names the animated value: a TransformProp ('x', 'y', 'scale', 'rotation', 'opacity'),
 * 'volume', `effect:<effectId>` or `rect.<x|y|width|height>` for regions.
 */
export interface KeyframeRef { clipId: string; prop: string; keyframeId: string }
export interface Selection { clipIds: string[]; keyframe: KeyframeRef | null }

export interface CommitOptions {
  /** Commits with the same key within 600 ms of each other become a single undo step (slider drags, canvas drags). */
  coalesceKey?: string
}

export const MIN_TIMELINE_ZOOM = 4
export const MAX_TIMELINE_ZOOM = 1200
export const DEFAULT_TIMELINE_ZOOM = 80

export interface EditorState {
  comp: Composition
  filePath: string | null
  dirty: boolean
  /** the document was restored from an autosave */
  recovered: boolean
  /** a document was received from main (or a new one created) */
  loaded: boolean
  past: Composition[]
  future: Composition[]
  lastKey: string | null
  lastAt: number
  selection: Selection
  playhead: Ms
  playing: boolean
  loop: boolean
  /** px per second */
  timelineZoom: number
  snapping: boolean
  /** id of the side panel shown on the left (see panels.ts) */
  activePanel: string
  exportOpen: boolean
  /** preview-only output volume 0..1 */
  previewVolume: number
  previewMuted: boolean

  load: (doc: EditorDocument | null) => void
  commit: (next: Composition, opts?: CommitOptions) => void
  /** Run a model op on the current composition; commits (and returns true) only when it returned a new object. */
  apply: <A extends unknown[]>(fn: (comp: Composition, ...args: A) => Composition, ...args: A) => boolean
  applyWith: <A extends unknown[]>(opts: CommitOptions, fn: (comp: Composition, ...args: A) => Composition, ...args: A) => boolean
  /** End the current coalescing gesture: the next commit starts a new undo step. */
  endGesture: () => void
  undo: () => void
  redo: () => void
  markSaved: (filePath: string) => void
  select: (clipIds: string[], mode?: 'replace' | 'add' | 'toggle') => void
  selectKeyframe: (kf: KeyframeRef | null) => void
  clearSelection: () => void
  setPlayhead: (t: Ms) => void
  setPlaying: (playing: boolean) => void
  setLoop: (loop: boolean) => void
  setTimelineZoom: (pxPerSecond: number) => void
  setSnapping: (on: boolean) => void
  setActivePanel: (id: string) => void
  setExportOpen: (open: boolean) => void
  setPreviewVolume: (v: number) => void
  setPreviewMuted: (m: boolean) => void
  dismissRecovered: () => void
}

const EMPTY_SELECTION: Selection = { clipIds: [], keyframe: null }

/** Drop selected ids (and the keyframe) that no longer exist in `comp`. */
function pruneSelection(comp: Composition, sel: Selection): Selection {
  const clipIds = sel.clipIds.filter((id) => findClip(comp, id) !== null)
  const keyframe = sel.keyframe && findClip(comp, sel.keyframe.clipId) ? sel.keyframe : null
  if (clipIds.length === sel.clipIds.length && keyframe === sel.keyframe) return sel
  return { clipIds, keyframe }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export const useEditor = create<EditorState>((set, get) => ({
  comp: createComposition(),
  filePath: null,
  dirty: false,
  recovered: false,
  loaded: false,
  past: [],
  future: [],
  lastKey: null,
  lastAt: 0,
  selection: EMPTY_SELECTION,
  playhead: 0,
  playing: false,
  loop: false,
  timelineZoom: DEFAULT_TIMELINE_ZOOM,
  snapping: true,
  activePanel: 'media',
  exportOpen: false,
  previewVolume: 1,
  previewMuted: false,

  load: (doc) => set({
    comp: doc?.comp ?? createComposition(),
    filePath: doc?.filePath ?? null,
    recovered: doc?.recovered ?? false,
    dirty: doc?.recovered ?? false,
    loaded: true,
    past: [], future: [], lastKey: null, lastAt: 0,
    selection: EMPTY_SELECTION, playhead: 0, playing: false
  }),

  commit: (next, opts = {}) => {
    const { comp, past, lastKey, lastAt, selection } = get()
    if (next === comp) return
    const now = Date.now()
    const key = opts.coalesceKey ?? null
    const coalesce = key !== null && key === lastKey && now - lastAt < COALESCE_MS
    set({
      comp: next,
      past: coalesce ? past : [...past, comp].slice(-HISTORY_LIMIT),
      future: [],
      dirty: true,
      lastKey: key,
      lastAt: now,
      selection: pruneSelection(next, selection)
    })
  },

  apply: (fn, ...args) => get().applyWith({}, fn, ...args),

  applyWith: (opts, fn, ...args) => {
    const comp = get().comp
    const next = fn(comp, ...args)
    if (next === comp) return false
    get().commit(next, opts)
    return true
  },

  endGesture: () => set({ lastKey: null }),

  undo: () => {
    const { comp, past, future, selection } = get()
    if (past.length === 0) return
    const prev = past[past.length - 1]
    set({ comp: prev, past: past.slice(0, -1), future: [comp, ...future], lastKey: null, dirty: true, selection: pruneSelection(prev, selection) })
  },

  redo: () => {
    const { comp, past, future, selection } = get()
    if (future.length === 0) return
    const next = future[0]
    set({ comp: next, past: [...past, comp], future: future.slice(1), lastKey: null, dirty: true, selection: pruneSelection(next, selection) })
  },

  markSaved: (filePath) => set({ filePath, dirty: false, recovered: false }),

  select: (clipIds, mode = 'replace') => {
    const cur = get().selection.clipIds
    let ids: string[]
    if (mode === 'replace') ids = [...clipIds]
    else if (mode === 'add') ids = [...cur, ...clipIds.filter((id) => !cur.includes(id))]
    else {
      ids = cur.filter((id) => !clipIds.includes(id))
      for (const id of clipIds) if (!cur.includes(id)) ids.push(id)
    }
    const kf = get().selection.keyframe
    set({ selection: { clipIds: ids, keyframe: kf && ids.includes(kf.clipId) ? kf : null } })
  },
  selectKeyframe: (keyframe) => {
    const sel = get().selection
    const clipIds = keyframe && !sel.clipIds.includes(keyframe.clipId) ? [keyframe.clipId] : sel.clipIds
    set({ selection: { clipIds, keyframe } })
  },
  clearSelection: () => set({ selection: EMPTY_SELECTION }),
  setPlayhead: (t) => set({ playhead: Math.max(0, t) }),
  setPlaying: (playing) => set({ playing }),
  setLoop: (loop) => set({ loop }),
  setTimelineZoom: (z) => set({ timelineZoom: clamp(z, MIN_TIMELINE_ZOOM, MAX_TIMELINE_ZOOM) }),
  setSnapping: (snapping) => set({ snapping }),
  setActivePanel: (activePanel) => set({ activePanel }),
  setExportOpen: (exportOpen) => set({ exportOpen }),
  setPreviewVolume: (v) => set({ previewVolume: clamp(v, 0, 1), previewMuted: false }),
  setPreviewMuted: (previewMuted) => set({ previewMuted }),
  dismissRecovered: () => set({ recovered: false })
}))

/* ------------------------------------------------------------------ typed op actions */

type CompOp<A extends unknown[]> = (comp: Composition, ...args: A) => Composition
type Bound<F> = F extends (comp: Composition, ...args: infer A) => Composition ? (...args: A) => boolean : never

const OP_TABLE = {
  addTrack: O.addTrack,
  removeTrack: O.removeTrack,
  moveTrack: O.moveTrack,
  updateTrack: O.updateTrack,
  addAsset: O.addAsset,
  addClip: O.addClip,
  moveClip: O.moveClip,
  trimClipStart: O.trimClipStart,
  trimClipEnd: O.trimClipEnd,
  splitClip: O.splitClip,
  rippleDelete: O.rippleDelete,
  deleteClips: O.deleteClips,
  duplicateClips: O.duplicateClips,
  updateClip: O.updateClip,
  setClipSpeed: O.setClipSpeed,
  setTransition: O.setTransition,
  addEffect: O.addEffect,
  updateEffect: O.updateEffect,
  removeEffect: O.removeEffect,
  moveEffect: O.moveEffect,
  setTransformKeyframe: O.setTransformKeyframe,
  removeTransformKeyframe: O.removeTransformKeyframe,
  setTransformValue: O.setTransformValue,
  addMarker: O.addMarker,
  updateMarker: O.updateMarker,
  removeMarker: O.removeMarker,
  setCameraKeyframe: O.setCameraKeyframe,
  removeCameraKeyframe: O.removeCameraKeyframe,
  resetCamera: O.resetCamera,
  applyCursorAutoZoom: O.applyCursorAutoZoom,
  pasteClips: O.pasteClips
} as const

/** Every composition op of src/shared/comp/ops.ts bound to the store; each returns true when it changed something. */
export type CompOps = { [K in keyof typeof OP_TABLE]: Bound<(typeof OP_TABLE)[K]> }

function bindOps(opts: CommitOptions): CompOps {
  const out: Partial<Record<keyof typeof OP_TABLE, unknown>> = {}
  for (const name of Object.keys(OP_TABLE) as (keyof typeof OP_TABLE)[]) {
    const fn = OP_TABLE[name] as CompOp<unknown[]>
    out[name] = (...args: unknown[]): boolean => useEditor.getState().applyWith(opts, fn, ...args)
  }
  return out as CompOps
}

/** Typed op actions committing one undo step each, e.g. `ops.splitClip(id, t)`. */
export const ops: CompOps = bindOps({})

const coalesced = new Map<string, CompOps>()
/** The same actions, merging every commit made with `key` within 600 ms into one undo step. */
export function opsWith(key: string): CompOps {
  let o = coalesced.get(key)
  if (!o) {
    if (coalesced.size > 64) coalesced.clear()
    o = bindOps({ coalesceKey: key })
    coalesced.set(key, o)
  }
  return o
}

let gestureCounter = 0
/** A unique coalesce key for one drag gesture (each drag becomes its own undo step). */
export const gestureKey = (name: string): string => `${name}#${++gestureCounter}`

/** Clip-relative time of the playhead for `clipId` (clamped into the clip), or 0 when missing. */
export function playheadRel(clipId: string): Ms {
  const st = useEditor.getState()
  const f = findClip(st.comp, clipId)
  if (!f) return 0
  return clamp(st.playhead - f.clip.start, 0, f.clip.duration)
}
