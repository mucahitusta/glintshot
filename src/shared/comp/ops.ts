// Pure, immutable edit operations on a Composition. Every op returns a new Composition, or the SAME object when the
// edit is a no-op or invalid (identity check === "rejected"). Clips on locked tracks are never edited.
import {
  constant, mapValues, reidKeyframes, removeKeyframe, scaleKeyframes, setKeyframe, shiftKeyframes, splitAnimated
} from './animate'
import { frameBox } from './geometry'
import { newId } from './ids'
import { createTrack, defaultCamera, trackName } from './factory'
import { clipEnd, findClip, isMediaClip, prevNeighbour, TIME_EPS } from './timing'
import {
  canPlace, EFFECT_SPECS, MAX_SPEED, MIN_CLIP_MS, MIN_SPEED,
  type Animated, type CameraProp, type Clip, type ClipPatch, type ClipType, type Composition, type Easing, type Effect,
  type EffectKind, type Marker, type MediaAsset, type Ms, type Track, type TrackKind, type Transform, type TransformProp,
  type Transition
} from './types'

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const byStart = (a: Clip, b: Clip): number => a.start - b.start

/* ------------------------------------------------------------------ internal helpers */

/** Apply `f` to every Animated value of a clip (transform, effect amounts, volume, region rect). */
export function mapClipAnims(clip: Clip, f: (a: Animated) => Animated): Clip {
  const t = clip.transform
  const transform: Transform = { x: f(t.x), y: f(t.y), scale: f(t.scale), rotation: f(t.rotation), opacity: f(t.opacity) }
  const effects = clip.effects.map((e) => ({ ...e, amount: f(e.amount) }))
  switch (clip.type) {
    case 'video':
    case 'audio':
      return { ...clip, transform, effects, volume: f(clip.volume) }
    case 'region':
      return {
        ...clip, transform, effects,
        rect: { x: f(clip.rect.x), y: f(clip.rect.y), width: f(clip.rect.width), height: f(clip.rect.height) }
      }
    default:
      return { ...clip, transform, effects }
  }
}

/** A deep copy of a clip with fresh ids for the clip, its effects and its keyframes. */
export function reidClip(clip: Clip): Clip {
  const c = mapClipAnims(clip, reidKeyframes)
  return { ...c, id: newId(), effects: c.effects.map((e) => ({ ...e, id: newId() })) }
}

function mapTrack(comp: Composition, trackId: string, fn: (t: Track) => Track): Composition {
  let changed = false
  const tracks = comp.tracks.map((t) => {
    if (t.id !== trackId) return t
    const n = fn(t)
    if (n !== t) changed = true
    return n
  })
  return changed ? { ...comp, tracks } : comp
}

const withClips = (track: Track, clips: Clip[]): Track => ({ ...track, clips: clips.slice().sort(byStart) })

/** Replace a clip in place (same track). */
function replaceClip(comp: Composition, next: Clip): Composition {
  return mapTrack(comp, next.trackId, (t) => withClips(t, t.clips.map((c) => (c.id === next.id ? next : c))))
}

/** Locate an editable clip (exists and its track is not locked). */
function editable(comp: Composition, clipId: string): { clip: Clip; track: Track } | null {
  const f = findClip(comp, clipId)
  return f && !f.track.locked ? f : null
}

/** Two clips on one track may coexist: no overlap, or the later one overlaps through its transitionIn. */
function pairOk(a: Clip, b: Clip): boolean {
  const [p, q] = a.start <= b.start ? [a, b] : [b, a]
  const overlap = clipEnd(p) - q.start
  if (overlap <= TIME_EPS) return true
  if (!q.transitionIn) return false
  return q.start > p.start + TIME_EPS && clipEnd(q) > clipEnd(p) + TIME_EPS && overlap <= q.transitionIn.durationMs + 1
}

/** Whether `clip` fits on `track` (ignoring itself and `ignore`d ids). */
export function fitsOnTrack(track: Track, clip: Clip, ignore: ReadonlySet<string> = new Set()): boolean {
  return track.clips.every((o) => o.id === clip.id || ignore.has(o.id) || pairOk(o, clip))
}

/** The start closest to `desired` (>= 0) at which `clip` fits on `track`. */
export function nearestFreeStart(track: Track, clip: Clip, desired: Ms): Ms {
  const want = Math.max(0, desired)
  const overlapIn = clip.transitionIn?.durationMs ?? 0
  const cands = [want, 0]
  for (const o of track.clips) {
    if (o.id === clip.id) continue
    cands.push(clipEnd(o), clipEnd(o) - overlapIn, o.start - clip.duration)
  }
  const sorted = cands.filter((s) => s >= 0).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))
  for (const s of sorted) if (fitsOnTrack(track, { ...clip, start: s })) return s
  return Math.max(0, ...track.clips.filter((o) => o.id !== clip.id).map(clipEnd))
}

/** Preferred track kind for a clip type when a new track must be created. */
export function trackKindFor(type: ClipType): TrackKind {
  if (type === 'audio') return 'audio'
  if (type === 'subtitle') return 'subtitle'
  if (type === 'video' || type === 'image') return 'video'
  return 'overlay'
}

/** Default insertion index for a new track: above the topmost track of the same kind. */
function defaultTrackIndex(comp: Composition, kind: TrackKind): number {
  let last = -1
  comp.tracks.forEach((t, i) => { if (t.kind === kind) last = i })
  if (last >= 0) return last + 1
  if (kind === 'video') return 0
  if (kind === 'overlay') {
    const firstNonVisual = comp.tracks.findIndex((t) => t.kind === 'audio' || t.kind === 'subtitle')
    return firstNonVisual < 0 ? comp.tracks.length : firstNonVisual
  }
  return comp.tracks.length
}

/** A new track of `kind` named "<Kind> n" with the next free n. */
export function nextTrack(comp: Composition, kind: TrackKind): Track {
  const n = comp.tracks.filter((t) => t.kind === kind).length + 1
  return createTrack(kind, trackName(kind, n))
}

function insertClip(comp: Composition, clip: Clip): Composition {
  return mapTrack(comp, clip.trackId, (t) => withClips(t, [...t.clips, clip]))
}

/* ------------------------------------------------------------------ tracks & assets */

/** Insert a track at `index` (default: above the topmost track of the same kind). */
export function addTrack(comp: Composition, track: Track, index?: number): Composition {
  if (comp.tracks.some((t) => t.id === track.id)) return comp
  const i = clamp(index ?? defaultTrackIndex(comp, track.kind), 0, comp.tracks.length)
  const tracks = comp.tracks.slice()
  tracks.splice(i, 0, track)
  return { ...comp, tracks }
}

/** Remove a track with all its clips. */
export function removeTrack(comp: Composition, trackId: string): Composition {
  if (!comp.tracks.some((t) => t.id === trackId)) return comp
  const musicTrackIds = comp.audio.ducking.musicTrackIds.filter((id) => id !== trackId)
  return {
    ...comp, tracks: comp.tracks.filter((t) => t.id !== trackId),
    audio: { ...comp.audio, ducking: { ...comp.audio.ducking, musicTrackIds } }
  }
}

/** Move a track to `toIndex` in render order (0 = bottom). */
export function moveTrack(comp: Composition, trackId: string, toIndex: number): Composition {
  const from = comp.tracks.findIndex((t) => t.id === trackId)
  const to = clamp(Math.round(toIndex), 0, comp.tracks.length - 1)
  if (from < 0 || from === to) return comp
  const tracks = comp.tracks.slice()
  const [t] = tracks.splice(from, 1)
  tracks.splice(to, 0, t)
  return { ...comp, tracks }
}

export type TrackPatch = Partial<Omit<Track, 'id' | 'kind' | 'clips'>>

/** Update track flags/name/volume. */
export function updateTrack(comp: Composition, trackId: string, patch: TrackPatch): Composition {
  return mapTrack(comp, trackId, (t) => ({ ...t, ...patch, volume: clamp(patch.volume ?? t.volume, 0, 2) }))
}

/** Register (or replace) a media asset. */
export function addAsset(comp: Composition, asset: MediaAsset): Composition {
  return { ...comp, assets: { ...comp.assets, [asset.id]: asset } }
}

/* ------------------------------------------------------------------ adding & moving clips */

/**
 * Add a clip to `clip.trackId`. Rejected when the track is missing or cannot hold the clip type. When it overlaps
 * existing clips (or the track is locked) it goes to the first compatible free track (same kind first), otherwise
 * a new track of the same kind is created right above the requested one.
 */
export function addClip(comp: Composition, clip: Clip): Composition {
  const track = comp.tracks.find((t) => t.id === clip.trackId)
  if (!track || !canPlace(track.kind, clip.type)) return comp
  const c: Clip = { ...clip, start: Math.max(0, clip.start), duration: Math.max(MIN_CLIP_MS, clip.duration) }
  if (!track.locked && fitsOnTrack(track, c)) return insertClip(comp, c)
  const candidates = comp.tracks
    .filter((t) => !t.locked && canPlace(t.kind, c.type))
    .sort((a, b) => Number(b.kind === track.kind) - Number(a.kind === track.kind))
  for (const t of candidates) if (fitsOnTrack(t, { ...c, trackId: t.id })) return insertClip(comp, { ...c, trackId: t.id })
  const fresh = nextTrack(comp, track.kind)
  const withTrack = addTrack(comp, fresh, comp.tracks.indexOf(track) + 1)
  return insertClip(withTrack, { ...c, trackId: fresh.id })
}

/** Ids of clips present in `after` but not in `before` (e.g. to select what duplicate/paste created). */
export function newClipIds(before: Composition, after: Composition): string[] {
  const old = new Set<string>()
  for (const t of before.tracks) for (const c of t.clips) old.add(c.id)
  const out: string[] = []
  for (const t of after.tracks) for (const c of t.clips) if (!old.has(c.id)) out.push(c.id)
  return out
}

/**
 * Move a clip to `newStart` (clamped at 0), optionally onto another compatible track. When the spot is taken the
 * clip lands on the nearest free start of the target track.
 */
export function moveClip(comp: Composition, clipId: string, newStart: Ms, newTrackId?: string): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const target = comp.tracks.find((t) => t.id === (newTrackId ?? f.track.id))
  if (!target || target.locked || !canPlace(target.kind, f.clip.type)) return comp
  const moved: Clip = { ...f.clip, trackId: target.id }
  const start = nearestFreeStart(target, moved, newStart)
  if (target.id === f.track.id && start === f.clip.start) return comp
  const removed = mapTrack(comp, f.track.id, (t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) }))
  return insertClip(removed, { ...moved, start })
}

/* ------------------------------------------------------------------ trimming, splitting, speed */

/** Lowest allowed start for `clip` given earlier clips on its track (transitionIn permits an overlap). */
function lowerBound(track: Track, clip: Clip): Ms {
  const allowance = clip.transitionIn?.durationMs ?? 0
  let lo = 0
  for (const o of track.clips) {
    if (o.id === clip.id || o.start >= clip.start) continue
    lo = Math.max(lo, Math.max(clipEnd(o) - allowance, o.start + TIME_EPS * 2))
  }
  return lo
}

/** Highest allowed end for `clip` given later clips on its track. */
function upperBound(track: Track, clip: Clip): Ms {
  let hi = Infinity
  for (const o of track.clips) {
    if (o.id === clip.id || o.start <= clip.start) continue
    const allowance = o.transitionIn?.durationMs ?? 0
    hi = Math.min(hi, Math.min(o.start + allowance, clipEnd(o) - TIME_EPS * 2))
  }
  return hi
}

/**
 * Move the left edge to `newStart`. Media clips adjust `in` by the speed and cannot reach before source 0.
 * Keyframes shift so they stay anchored to the content.
 */
export function trimClipStart(comp: Composition, clipId: string, newStart: Ms): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const c = f.clip
  const end = clipEnd(c)
  let s = Math.min(newStart, end - MIN_CLIP_MS)
  s = Math.max(s, 0, lowerBound(f.track, c))
  if (isMediaClip(c)) s = Math.max(s, c.start - c.in / c.speed)
  s = Math.min(s, end - MIN_CLIP_MS)
  const delta = s - c.start
  if (Math.abs(delta) < 1e-6) return comp
  const shifted = mapClipAnims(c, (a) => shiftKeyframes(a, -delta))
  const next: Clip = isMediaClip(shifted)
    ? { ...shifted, start: s, duration: end - s, in: Math.max(0, shifted.in + delta * shifted.speed) }
    : { ...shifted, start: s, duration: end - s }
  return replaceClip(comp, next)
}

/** Move the right edge to `newEnd`. Media clips cannot extend past the end of their source. */
export function trimClipEnd(comp: Composition, clipId: string, newEnd: Ms): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const c = f.clip
  let e = Math.min(newEnd, upperBound(f.track, c))
  if (isMediaClip(c)) {
    const asset = comp.assets[c.assetId]
    if (asset && asset.durationMs > 0) e = Math.min(e, c.start + (asset.durationMs - c.in) / c.speed)
  }
  e = Math.max(e, c.start + MIN_CLIP_MS)
  const duration = e - c.start
  if (Math.abs(duration - c.duration) < 1e-6) return comp
  return replaceClip(comp, { ...c, duration })
}

/**
 * Split a clip at timeline time `t` into two clips with new ids. Keyframes are partitioned and rebased; the left
 * part keeps transitionIn/fadeIn, the right part gets transitionOut/fadeOut.
 */
export function splitClip(comp: Composition, clipId: string, t: Ms): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const c = f.clip
  const cut = t - c.start
  if (cut < MIN_CLIP_MS || c.duration - cut < MIN_CLIP_MS) return comp
  const leftBase = mapClipAnims(c, (a) => splitAnimated(a, cut)[0])
  const rightBase = mapClipAnims(c, (a) => splitAnimated(a, cut)[1])
  let left: Clip = { ...leftBase, id: newId(), duration: cut, transitionOut: null }
  let right: Clip = {
    ...rightBase, id: newId(), start: t, duration: c.duration - cut, transitionIn: null,
    effects: rightBase.effects.map((e) => ({ ...e, id: newId() }))
  }
  if (left.type === 'video' || left.type === 'audio') left = { ...left, fadeOutMs: 0 }
  if (right.type === 'video' || right.type === 'audio') right = { ...right, in: right.in + cut * right.speed, fadeInMs: 0 }
  return mapTrack(comp, f.track.id, (tr) => withClips(tr, [...tr.clips.filter((x) => x.id !== clipId), left, right]))
}

/** Remove a clip and close the gap: later clips on the same track shift left. */
export function rippleDelete(comp: Composition, clipId: string): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const c = f.clip
  const later = f.track.clips.filter((o) => o.id !== clipId && o.start > c.start)
  const firstLater = later.length ? Math.min(...later.map((o) => o.start)) : Infinity
  const shift = Math.max(0, Math.min(c.duration, firstLater - c.start))
  return mapTrack(comp, f.track.id, (tr) => withClips(tr, tr.clips
    .filter((o) => o.id !== clipId)
    .map((o) => (o.start > c.start ? { ...o, start: o.start - shift } : o))))
}

/** Delete clips (those on locked tracks are kept). */
export function deleteClips(comp: Composition, ids: readonly string[]): Composition {
  const del = new Set(ids)
  let changed = false
  const tracks = comp.tracks.map((t) => {
    if (t.locked || !t.clips.some((c) => del.has(c.id))) return t
    changed = true
    return { ...t, clips: t.clips.filter((c) => !del.has(c.id)) }
  })
  return changed ? { ...comp, tracks } : comp
}

/** Copy clips `offset` ms later with new ids (placed like addClip; use newClipIds to get them). */
export function duplicateClips(comp: Composition, ids: readonly string[], offset: Ms): Composition {
  const want = new Set(ids)
  const src: Clip[] = []
  for (const t of comp.tracks) for (const c of t.clips) if (want.has(c.id)) src.push(c)
  let out = comp
  for (const c of src.sort(byStart)) out = addClip(out, { ...reidClip(c), start: c.start + offset })
  return out
}

/** Patch clip fields (not id/type/trackId; use moveClip to change start/track with overlap checks). */
export function updateClip(comp: Composition, clipId: string, patch: ClipPatch): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const next = { ...f.clip, ...patch, id: f.clip.id, type: f.clip.type, trackId: f.clip.trackId } as Clip
  return replaceClip(comp, { ...next, duration: Math.max(MIN_CLIP_MS, next.duration), start: Math.max(0, next.start) })
}

/**
 * Change a media clip's speed (0.1..16) keeping its source span, so the duration changes. Later clips on the same
 * track ripple by the duration delta; keyframes scale with the content.
 */
export function setClipSpeed(comp: Composition, clipId: string, speed: number): Composition {
  const f = editable(comp, clipId)
  if (!f || !isMediaClip(f.clip)) return comp
  const c = f.clip
  const v = Math.round(clamp(Number.isFinite(speed) ? speed : 1, MIN_SPEED, MAX_SPEED) * 100) / 100
  if (v === c.speed) return comp
  const duration = Math.max(MIN_CLIP_MS, (c.duration * c.speed) / v)
  const delta = duration - c.duration
  const oldEnd = clipEnd(c)
  const scaled = mapClipAnims(c, (a) => scaleKeyframes(a, c.speed / v))
  const next = { ...scaled, speed: v, duration } as Clip
  return mapTrack(comp, f.track.id, (tr) => withClips(tr, tr.clips.map((o) => {
    if (o.id === clipId) return next
    return o.start >= oldEnd - (o.transitionIn?.durationMs ?? 0) - TIME_EPS && o.start > c.start ? { ...o, start: o.start + delta } : o
  })))
}

/* ------------------------------------------------------------------ transitions & effects */

/** Shift `clip` and every later clip on its track by `delta`. */
function shiftFrom(track: Track, clip: Clip, delta: Ms, update: (c: Clip) => Clip): Track {
  return withClips(track, track.clips.map((o) => {
    if (o.id === clip.id) return update({ ...o, start: o.start + delta })
    return o.start > clip.start ? { ...o, start: o.start + delta } : o
  }))
}

/**
 * Set or clear a transition. Durations are clamped to half of the clip (and of the previous clip for 'in').
 * A transitionIn next to an adjacent/overlapping previous clip makes the clips overlap by its duration: this clip
 * and all later clips on the track shift so the overlap matches; clearing it shifts them back to adjacency.
 */
export function setTransition(comp: Composition, clipId: string, which: 'in' | 'out', tr: Transition | null): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const c = f.clip
  if (which === 'out') {
    const t = tr ? { ...tr, durationMs: clamp(tr.durationMs, 0, c.duration / 2) } : null
    return replaceClip(comp, { ...c, transitionOut: t })
  }
  const prev = prevNeighbour(f.track, c)
  const overlap = prev ? Math.max(0, clipEnd(prev) - c.start) : 0
  if (!tr) {
    if (!c.transitionIn) return comp
    return mapTrack(comp, f.track.id, (t) => shiftFrom(t, c, overlap, (x) => ({ ...x, transitionIn: null })))
  }
  const maxDur = Math.min(c.duration / 2, prev ? prev.duration / 2 : Infinity)
  const dur = clamp(tr.durationMs, 0, maxDur)
  const transitionIn: Transition = { kind: tr.kind, durationMs: dur }
  if (!prev) return replaceClip(comp, { ...c, transitionIn })
  const delta = clipEnd(prev) - dur - c.start
  return mapTrack(comp, f.track.id, (t) => shiftFrom(t, c, delta, (x) => ({ ...x, transitionIn })))
}

/** Append an effect with its default amount; returns the comp unchanged for missing/locked clips. */
export function addEffect(comp: Composition, clipId: string, kind: EffectKind, amount?: number): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const effect: Effect = { id: newId(), kind, amount: constant(amount ?? EFFECT_SPECS[kind].default), enabled: true }
  return replaceClip(comp, { ...f.clip, effects: [...f.clip.effects, effect] })
}

/** Patch an effect (amount clamped to its spec range). */
export function updateEffect(comp: Composition, clipId: string, effectId: string, patch: Partial<Omit<Effect, 'id'>>): Composition {
  const f = editable(comp, clipId)
  if (!f || !f.clip.effects.some((e) => e.id === effectId)) return comp
  const effects = f.clip.effects.map((e) => {
    if (e.id !== effectId) return e
    const n = { ...e, ...patch, id: e.id }
    const spec = EFFECT_SPECS[n.kind]
    return { ...n, amount: mapValues(n.amount, (v) => clamp(v, spec.min, spec.max)) }
  })
  return replaceClip(comp, { ...f.clip, effects })
}

/** Remove an effect. */
export function removeEffect(comp: Composition, clipId: string, effectId: string): Composition {
  const f = editable(comp, clipId)
  if (!f || !f.clip.effects.some((e) => e.id === effectId)) return comp
  return replaceClip(comp, { ...f.clip, effects: f.clip.effects.filter((e) => e.id !== effectId) })
}

/** Reorder effects (they apply in array order). */
export function moveEffect(comp: Composition, clipId: string, effectId: string, toIndex: number): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const from = f.clip.effects.findIndex((e) => e.id === effectId)
  if (from < 0) return comp
  const effects = f.clip.effects.slice()
  const [e] = effects.splice(from, 1)
  effects.splice(clamp(toIndex, 0, effects.length), 0, e)
  return replaceClip(comp, { ...f.clip, effects })
}

/* ------------------------------------------------------------------ keyframes */

/** Add/replace a keyframe of a transform property at clip-relative time `tRelative`. */
export function setTransformKeyframe(
  comp: Composition, clipId: string, prop: TransformProp, tRelative: Ms, value: number, easing?: Easing
): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const transform = { ...f.clip.transform, [prop]: setKeyframe(f.clip.transform[prop], tRelative, value, easing) }
  return replaceClip(comp, { ...f.clip, transform })
}

/** Remove a transform keyframe by id. */
export function removeTransformKeyframe(comp: Composition, clipId: string, prop: TransformProp, keyframeId: string): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const a = f.clip.transform[prop]
  const n = removeKeyframe(a, keyframeId)
  if (n === a) return comp
  return replaceClip(comp, { ...f.clip, transform: { ...f.clip.transform, [prop]: n } })
}

/** Set a transform property: as a constant when not animated, else as a keyframe at `tRelative`. */
export function setTransformValue(comp: Composition, clipId: string, prop: TransformProp, value: number, tRelative: Ms): Composition {
  const f = editable(comp, clipId)
  if (!f) return comp
  const a = f.clip.transform[prop]
  const n = a.keyframes.length === 0 ? { ...a, value } : setKeyframe(a, tRelative, value)
  return replaceClip(comp, { ...f.clip, transform: { ...f.clip.transform, [prop]: n } })
}

/* ------------------------------------------------------------------ markers & camera */

/** Add a marker at `t`. */
export function addMarker(comp: Composition, t: Ms, label = '', color = '#3034FF'): Composition {
  const m: Marker = { id: newId(), t: Math.max(0, t), label, color }
  return { ...comp, markers: [...comp.markers, m].sort((a, b) => a.t - b.t) }
}

/** Patch a marker. */
export function updateMarker(comp: Composition, markerId: string, patch: Partial<Omit<Marker, 'id'>>): Composition {
  if (!comp.markers.some((m) => m.id === markerId)) return comp
  return { ...comp, markers: comp.markers.map((m) => (m.id === markerId ? { ...m, ...patch } : m)).sort((a, b) => a.t - b.t) }
}

/** Remove a marker. */
export function removeMarker(comp: Composition, markerId: string): Composition {
  if (!comp.markers.some((m) => m.id === markerId)) return comp
  return { ...comp, markers: comp.markers.filter((m) => m.id !== markerId) }
}

/** Add/replace a camera keyframe at composition time `t`. */
export function setCameraKeyframe(comp: Composition, prop: CameraProp, t: Ms, value: number, easing?: Easing): Composition {
  return { ...comp, camera: { ...comp.camera, [prop]: setKeyframe(comp.camera[prop], t, value, easing) } }
}

/** Remove a camera keyframe by id. */
export function removeCameraKeyframe(comp: Composition, prop: CameraProp, keyframeId: string): Composition {
  const a = comp.camera[prop]
  const n = removeKeyframe(a, keyframeId)
  return n === a ? comp : { ...comp, camera: { ...comp.camera, [prop]: n } }
}

/** Remove all camera animation (no zoom). */
export function resetCamera(comp: Composition): Composition {
  return { ...comp, camera: defaultCamera() }
}

/* ------------------------------------------------------------------ cursor auto-zoom */

export interface CursorSample { t: Ms; /** normalized 0..1 of the recording */ x: number; y: number }
export interface AutoZoomOptions {
  /** zoom factor while dwelling, e.g. 1.8 */
  zoom: number
  /** how long the cursor must stay in a small area to zoom in */
  minHoldMs: Ms
  /** normalized units per second above which a move between dwells zooms out */
  maxSpeed: number
  /** half size of the dwell box (normalized), default 0.1 */
  dwellRadius?: number
  /** zoom in/out ramp duration, default 700 */
  rampMs?: Ms
}

interface Dwell { start: Ms; end: Ms; cx: number; cy: number }

const MIN_KF_GAP = 300

function findDwells(s: readonly CursorSample[], radius: number, minHold: Ms): Dwell[] {
  const out: Dwell[] = []
  let i = 0
  while (i < s.length) {
    let minX = s[i].x, maxX = s[i].x, minY = s[i].y, maxY = s[i].y
    let j = i
    while (j + 1 < s.length) {
      const p = s[j + 1]
      const nx0 = Math.min(minX, p.x), nx1 = Math.max(maxX, p.x), ny0 = Math.min(minY, p.y), ny1 = Math.max(maxY, p.y)
      if (nx1 - nx0 > radius * 2 || ny1 - ny0 > radius * 2) break
      minX = nx0; maxX = nx1; minY = ny0; maxY = ny1; j++
    }
    if (s[j].t - s[i].t >= minHold) {
      out.push({ start: s[i].t, end: s[j].t, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 })
      i = j + 1
    } else i++
  }
  return out
}

/** Average speed (normalized units / s) of the cursor path between two times. */
function pathSpeed(s: readonly CursorSample[], from: Ms, to: Ms): number {
  let len = 0
  for (let i = 1; i < s.length; i++) {
    if (s[i].t <= from || s[i - 1].t >= to) continue
    len += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y)
  }
  return to > from ? (len * 1000) / (to - from) : 0
}

/** Drop keyframes closer than MIN_KF_GAP to the previously kept one. */
function spaced(kfs: { t: Ms; v: number }[]): { t: Ms; v: number }[] {
  const out: { t: Ms; v: number }[] = []
  for (const k of kfs.sort((a, b) => a.t - b.t)) if (out.length === 0 || k.t - out[out.length - 1].t >= MIN_KF_GAP) out.push(k)
  return out
}

const toAnimated = (fallback: number, kfs: { t: Ms; v: number }[]): Animated => ({
  value: fallback, keyframes: spaced(kfs).map((k) => ({ id: newId(), t: k.t, value: k.v, easing: 'easeInOut' as const }))
})

/**
 * Replace the camera animation with keyframes that follow the cursor: zoom in when it dwells in a small area for
 * `minHoldMs`, pan between nearby dwells, zoom out on large/fast moves. Samples use composition time and coordinates
 * normalized to the recording (mapped into the frame box when the frame is inset). Keyframes are >= 300 ms apart.
 */
export function applyCursorAutoZoom(comp: Composition, samples: readonly CursorSample[], opts: AutoZoomOptions): Composition {
  const box = frameBox(comp)
  const s = samples
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ t: p.t, x: box.x + clamp(p.x, 0, 1) * box.width, y: box.y + clamp(p.y, 0, 1) * box.height }))
    .sort((a, b) => a.t - b.t)
  const zoom = clamp(opts.zoom, 1, 8)
  const ramp = Math.max(MIN_KF_GAP, opts.rampMs ?? 700)
  const dwells = findDwells(s, (opts.dwellRadius ?? 0.1) * box.width, Math.max(MIN_KF_GAP, opts.minHoldMs))
  if (dwells.length === 0 || zoom <= 1) return resetCamera(comp)

  // Group dwells that should stay zoomed (pan between them) vs. zoom out in between.
  const groups: Dwell[][] = [[dwells[0]]]
  for (let i = 1; i < dwells.length; i++) {
    const a = dwells[i - 1]
    const b = dwells[i]
    const gap = b.start - a.end
    const large = Math.hypot(b.cx - a.cx, b.cy - a.cy) > 0.35
    const fast = pathSpeed(s, a.end, b.start) > opts.maxSpeed
    const keep = gap < MIN_KF_GAP * 2 || (!large && !fast && gap <= 3000)
    if (keep) groups[groups.length - 1].push(b)
    else groups.push([b])
  }

  const lo = 0.5 / zoom
  const cx = (v: number): number => clamp(v, lo, 1 - lo)
  const sc: { t: Ms; v: number }[] = []
  const xs: { t: Ms; v: number }[] = []
  const ys: { t: Ms; v: number }[] = []
  groups.forEach((g, gi) => {
    const first = g[0]
    const last = g[g.length - 1]
    const prevEnd = gi > 0 ? groups[gi - 1][groups[gi - 1].length - 1].end : -Infinity
    const nextStart = gi < groups.length - 1 ? groups[gi + 1][0].start : Infinity
    const rampIn = Math.min(ramp, (first.start - prevEnd) / 2)
    const rampOut = Math.min(ramp, (nextStart - last.end) / 2)
    const in0 = Math.max(0, first.start - rampIn)
    const in1 = Math.max(first.start, in0 + MIN_KF_GAP)
    sc.push({ t: in0, v: 1 }, { t: in1, v: zoom }, { t: last.end, v: zoom }, { t: last.end + rampOut, v: 1 })
    xs.push({ t: in0, v: cx(first.cx) }, { t: in1, v: cx(first.cx) })
    ys.push({ t: in0, v: cx(first.cy) }, { t: in1, v: cx(first.cy) })
    g.forEach((d, i) => {
      if (i > 0) { xs.push({ t: d.start, v: cx(d.cx) }); ys.push({ t: d.start, v: cx(d.cy) }) }
      xs.push({ t: d.end, v: cx(d.cx) }); ys.push({ t: d.end, v: cx(d.cy) })
    })
  })
  return { ...comp, camera: { x: toAnimated(0.5, xs), y: toAnimated(0.5, ys), scale: toAnimated(1, sc) } }
}

/* ------------------------------------------------------------------ clipboard */

export interface ClipboardPayload {
  kind: 'glintshot/clips'
  version: 2
  /** earliest start among the copied clips */
  baseStart: Ms
  clips: Clip[]
  assets: MediaAsset[]
  /** kind of the track each clip came from, by original trackId */
  trackKinds: Record<string, TrackKind>
}

/** Serializable snapshot of clips (with the assets they use) for copy/paste. */
export function copyClips(comp: Composition, ids: readonly string[]): ClipboardPayload {
  const want = new Set(ids)
  const clips: Clip[] = []
  const trackKinds: Record<string, TrackKind> = {}
  const assets = new Map<string, MediaAsset>()
  for (const t of comp.tracks) {
    for (const c of t.clips) {
      if (!want.has(c.id)) continue
      clips.push(JSON.parse(JSON.stringify(c)) as Clip)
      trackKinds[t.id] = t.kind
      if ('assetId' in c && comp.assets[c.assetId]) assets.set(c.assetId, comp.assets[c.assetId])
    }
  }
  const baseStart = clips.length ? Math.min(...clips.map((c) => c.start)) : 0
  return { kind: 'glintshot/clips', version: 2, baseStart, clips: clips.sort(byStart), assets: [...assets.values()], trackKinds }
}

/**
 * Paste clips with new ids so the earliest lands at `at`. Each clip goes to `trackId` when compatible, else its
 * original track, else the first compatible track (a new one is created when none exists); overlaps are resolved
 * like addClip.
 */
export function pasteClips(comp: Composition, payload: ClipboardPayload, at: Ms, trackId?: string): Composition {
  let out = comp
  for (const a of payload.assets) if (!out.assets[a.id]) out = addAsset(out, a)
  for (const src of payload.clips) {
    const pick = (id: string | undefined): Track | undefined =>
      id === undefined ? undefined : out.tracks.find((t) => t.id === id && canPlace(t.kind, src.type))
    let target = pick(trackId) ?? pick(src.trackId) ?? out.tracks.find((t) => canPlace(t.kind, src.type))
    if (!target) {
      const fresh = nextTrack(out, trackKindFor(src.type))
      out = addTrack(out, fresh)
      target = fresh
    }
    out = addClip(out, { ...reidClip(src), trackId: target.id, start: at + (src.start - payload.baseStart) })
  }
  return out
}
