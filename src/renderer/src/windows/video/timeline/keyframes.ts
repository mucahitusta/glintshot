// Keyframe access for the timeline: every animated value of a clip (by KeyframeRef prop name) and of the camera,
// grouped by time for display, plus immutable move/remove helpers.
import { moveKeyframe, removeKeyframe } from '@shared/comp/animate'
import { updateClip } from '@shared/comp/ops'
import { findClip } from '@shared/comp/timing'
import {
  TRANSFORM_PROPS, type Animated, type Camera, type CameraProp, type Clip, type ClipPatch, type Composition, type Ms, type TransformProp
} from '@shared/comp/types'

export interface AnimEntry { prop: string; anim: Animated }
export interface KfRefLite { prop: string; id: string }
export interface KfGroup { t: Ms; refs: KfRefLite[] }

const RECT_KEYS = ['x', 'y', 'width', 'height'] as const
type RectKey = (typeof RECT_KEYS)[number]
export const CAMERA_PROPS: readonly CameraProp[] = ['x', 'y', 'scale']

/** Every Animated value of a clip with its KeyframeRef prop name. */
export function animEntries(clip: Clip): AnimEntry[] {
  const out: AnimEntry[] = TRANSFORM_PROPS.map((p) => ({ prop: p, anim: clip.transform[p] }))
  if (clip.type === 'video' || clip.type === 'audio') out.push({ prop: 'volume', anim: clip.volume })
  for (const e of clip.effects) out.push({ prop: `effect:${e.id}`, anim: e.amount })
  if (clip.type === 'region') for (const k of RECT_KEYS) out.push({ prop: `rect.${k}`, anim: clip.rect[k] })
  return out
}

export function getAnim(clip: Clip, prop: string): Animated | null {
  if ((TRANSFORM_PROPS as readonly string[]).includes(prop)) return clip.transform[prop as TransformProp]
  if (prop === 'volume') return clip.type === 'video' || clip.type === 'audio' ? clip.volume : null
  if (prop.startsWith('effect:')) return clip.effects.find((e) => e.id === prop.slice(7))?.amount ?? null
  if (prop.startsWith('rect.') && clip.type === 'region') {
    const k = prop.slice(5) as RectKey
    return RECT_KEYS.includes(k) ? clip.rect[k] : null
  }
  return null
}

/** The clip patch replacing the Animated named `prop`. */
export function patchAnim(clip: Clip, prop: string, anim: Animated): ClipPatch | null {
  if ((TRANSFORM_PROPS as readonly string[]).includes(prop)) return { transform: { ...clip.transform, [prop]: anim } }
  if (prop === 'volume') return clip.type === 'video' || clip.type === 'audio' ? { volume: anim } : null
  if (prop.startsWith('effect:')) {
    const id = prop.slice(7)
    if (!clip.effects.some((e) => e.id === id)) return null
    return { effects: clip.effects.map((e) => (e.id === id ? { ...e, amount: anim } : e)) }
  }
  if (prop.startsWith('rect.') && clip.type === 'region') {
    const k = prop.slice(5) as RectKey
    return RECT_KEYS.includes(k) ? { rect: { ...clip.rect, [k]: anim } } : null
  }
  return null
}

const GROUP_EPS = 1

/** Keyframes of several Animated values merged into one diamond per time. */
export function groupKeyframes(entries: readonly AnimEntry[]): KfGroup[] {
  const all: { t: Ms; ref: KfRefLite }[] = []
  for (const e of entries) for (const k of e.anim.keyframes) all.push({ t: k.t, ref: { prop: e.prop, id: k.id } })
  all.sort((a, b) => a.t - b.t)
  const out: KfGroup[] = []
  for (const k of all) {
    const last = out[out.length - 1]
    if (last && k.t - last.t <= GROUP_EPS) last.refs.push(k.ref)
    else out.push({ t: k.t, refs: [k.ref] })
  }
  return out
}

/** True when any value of the clip is animated. */
export const clipHasKeyframes = (clip: Clip): boolean => animEntries(clip).some((e) => e.anim.keyframes.length > 0)

/** Move the keyframes `refs` of a clip to clip-relative time `t`. */
export function moveClipKeyframes(comp: Composition, clipId: string, refs: readonly KfRefLite[], t: Ms): Composition {
  let out = comp
  for (const r of refs) {
    const f = findClip(out, clipId)
    if (!f) return out
    const anim = getAnim(f.clip, r.prop)
    if (!anim) continue
    const patch = patchAnim(f.clip, r.prop, moveKeyframe(anim, r.id, t))
    if (patch) out = updateClip(out, clipId, patch)
  }
  return out
}

/** Remove one keyframe of a clip. */
export function removeClipKeyframe(comp: Composition, clipId: string, prop: string, keyframeId: string): Composition {
  const f = findClip(comp, clipId)
  if (!f) return comp
  const anim = getAnim(f.clip, prop)
  if (!anim) return comp
  const patch = patchAnim(f.clip, prop, removeKeyframe(anim, keyframeId))
  return patch ? updateClip(comp, clipId, patch) : comp
}

/* ------------------------------------------------------------------ camera */

export const cameraEntries = (camera: Camera): AnimEntry[] => CAMERA_PROPS.map((p) => ({ prop: p, anim: camera[p] }))
export const cameraAnimated = (comp: Composition): boolean => CAMERA_PROPS.some((p) => comp.camera[p].keyframes.length > 0)

/** Move camera keyframes to composition time `t`. */
export function moveCameraKeyframes(comp: Composition, refs: readonly KfRefLite[], t: Ms): Composition {
  const camera = { ...comp.camera }
  for (const r of refs) {
    const p = r.prop as CameraProp
    if (CAMERA_PROPS.includes(p)) camera[p] = moveKeyframe(camera[p], r.id, Math.max(0, t))
  }
  return { ...comp, camera }
}
