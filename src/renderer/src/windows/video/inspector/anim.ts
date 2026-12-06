// Keyframe adapters: one interface for every animatable value the inspector edits (clip transform, volume, effect
// amounts, region rect, camera), so AnimatedField does not care where the Animated lives.
import { removeKeyframe, setKeyframe, setKeyframeEasing } from '@shared/comp/animate'
import * as O from '@shared/comp/ops'
import { findClip } from '@shared/comp/timing'
import type { Animated, CameraProp, Clip, Composition, Easing, Keyframe, Ms, TransformProp } from '@shared/comp/types'
import { ops, opsWith, useEditor } from '../store'

export interface AnimAdapter {
  /** Edit at time `t`: constant edit without keyframes, else set/insert a keyframe at `t`. */
  setValue: (v: number, t: Ms) => void
  addKey: (t: Ms, v: number) => void
  removeKey: (keyframeId: string) => void
  setEasing: (kf: Keyframe, easing: Easing) => void
}

/** Coalesce key for edits of one property of one clip (or of the composition when clipId is null). */
export const editKey = (clipId: string | null, prop: string): string => `vinspect:${clipId ?? 'comp'}:${prop}`

/** Run `fn` on the current composition as one (coalesced) undo step. */
export function editComp(key: string | null, fn: (comp: Composition) => Composition): boolean {
  return useEditor.getState().applyWith(key ? { coalesceKey: key } : {}, fn)
}

export function transformAdapter(clipId: string, prop: TransformProp): AnimAdapter {
  const o = opsWith(editKey(clipId, prop))
  return {
    setValue: (v, t) => { o.setTransformValue(clipId, prop, v, t) },
    addKey: (t, v) => { ops.setTransformKeyframe(clipId, prop, t, v) },
    removeKey: (id) => { ops.removeTransformKeyframe(clipId, prop, id) },
    setEasing: (kf, e) => { ops.setTransformKeyframe(clipId, prop, kf.t, kf.value, e) }
  }
}

/**
 * Adapter for any other Animated of a clip: `get` reads it from the fresh clip, `put` writes the new value back
 * (returning the new composition).
 */
export function clipAnimAdapter(
  clipId: string, prop: string, get: (clip: Clip) => Animated | null, put: (comp: Composition, clip: Clip, next: Animated) => Composition
): AnimAdapter {
  const key = editKey(clipId, prop)
  const modify = (fn: (a: Animated) => Animated, coalesce = false): void => {
    editComp(coalesce ? key : null, (comp) => {
      const f = findClip(comp, clipId)
      const a = f ? get(f.clip) : null
      if (!f || !a) return comp
      const n = fn(a)
      return n === a ? comp : put(comp, f.clip, n)
    })
  }
  return {
    setValue: (v, t) => modify((a) => (a.keyframes.length ? setKeyframe(a, t, v) : { ...a, value: v }), true),
    addKey: (t, v) => modify((a) => setKeyframe(a, t, v)),
    removeKey: (id) => modify((a) => removeKeyframe(a, id)),
    setEasing: (kf, e) => modify((a) => setKeyframeEasing(a, kf.id, e))
  }
}

export const volumeAdapter = (clipId: string): AnimAdapter => clipAnimAdapter(
  clipId, 'volume',
  (c) => (c.type === 'video' || c.type === 'audio' ? c.volume : null),
  (comp, _c, next) => O.updateClip(comp, clipId, { volume: next })
)

export const effectAdapter = (clipId: string, effectId: string): AnimAdapter => clipAnimAdapter(
  clipId, `effect:${effectId}`,
  (c) => c.effects.find((e) => e.id === effectId)?.amount ?? null,
  (comp, _c, next) => O.updateEffect(comp, clipId, effectId, { amount: next })
)

export type RectProp = 'x' | 'y' | 'width' | 'height'
export const regionRectAdapter = (clipId: string, prop: RectProp): AnimAdapter => clipAnimAdapter(
  clipId, `rect.${prop}`,
  (c) => (c.type === 'region' ? c.rect[prop] : null),
  (comp, c, next) => (c.type === 'region' ? O.updateClip(comp, clipId, { rect: { ...c.rect, [prop]: next } }) : comp)
)

export function cameraAdapter(prop: CameraProp): AnimAdapter {
  const key = editKey(null, `camera.${prop}`)
  return {
    setValue: (v, t) => {
      editComp(key, (comp) => {
        const a = comp.camera[prop]
        const n = a.keyframes.length ? setKeyframe(a, t, v) : { ...a, value: v }
        return { ...comp, camera: { ...comp.camera, [prop]: n } }
      })
    },
    addKey: (t, v) => { ops.setCameraKeyframe(prop, t, v) },
    removeKey: (id) => { ops.removeCameraKeyframe(prop, id) },
    setEasing: (kf, e) => { ops.setCameraKeyframe(prop, kf.t, kf.value, e) }
  }
}
