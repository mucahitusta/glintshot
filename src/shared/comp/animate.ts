// Easing and keyframe interpolation for Animated values. Pure, immutable.
import { newId } from './ids'
import type { Animated, Easing, Keyframe, Ms } from './types'

/** Keyframes closer than this are considered the same keyframe. */
export const KEYFRAME_EPS_MS = 1

const clamp01 = (p: number): number => (Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0)

function bounceOut(p: number): number {
  const n1 = 7.5625
  const d1 = 2.75
  if (p < 1 / d1) return n1 * p * p
  if (p < 2 / d1) { const q = p - 1.5 / d1; return n1 * q * q + 0.75 }
  if (p < 2.5 / d1) { const q = p - 2.25 / d1; return n1 * q * q + 0.9375 }
  const q = p - 2.625 / d1
  return n1 * q * q + 0.984375
}

/** Eased progress for `p` in 0..1 (back/elastic/bounce are the Penner "out" variants and may overshoot). */
export function ease(easing: Easing, p: number): number {
  const x = clamp01(p)
  switch (easing) {
    case 'linear': return x
    case 'easeIn': return x * x * x
    case 'easeOut': return 1 - (1 - x) ** 3
    case 'easeInOut': return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
    case 'hold': return x < 1 ? 0 : 1
    case 'back': {
      const c1 = 1.70158
      const c3 = c1 + 1
      return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2
    }
    case 'elastic': {
      if (x === 0 || x === 1) return x
      const c4 = (2 * Math.PI) / 3
      return 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1
    }
    case 'bounce': return bounceOut(x)
  }
}

/** A constant (non-animated) value. */
export const constant = (value: number): Animated => ({ value, keyframes: [] })

/** True when the value has at least one keyframe. */
export const isAnimated = (anim: Animated): boolean => anim.keyframes.length > 0

const byT = (a: Keyframe, b: Keyframe): number => a.t - b.t

function sorted(kfs: readonly Keyframe[]): readonly Keyframe[] {
  for (let i = 1; i < kfs.length; i++) if (kfs[i].t < kfs[i - 1].t) return kfs.slice().sort(byT)
  return kfs
}

/** Value at time `t` (same time base as the keyframes). Holds before the first and after the last keyframe. */
export function valueAt(anim: Animated, t: Ms): number {
  const kfs = sorted(anim.keyframes)
  if (kfs.length === 0) return anim.value
  if (t <= kfs[0].t) return kfs[0].value
  const last = kfs[kfs.length - 1]
  if (t >= last.t) return last.value
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i]
    const b = kfs[i + 1]
    if (t < b.t) {
      const span = b.t - a.t
      if (span <= 0) return b.value
      return a.value + (b.value - a.value) * ease(a.easing, (t - a.t) / span)
    }
  }
  return last.value
}

/** Add a keyframe at `t`, or replace the one within 1 ms (keeping its easing unless one is given). */
export function setKeyframe(anim: Animated, t: Ms, value: number, easing?: Easing): Animated {
  const existing = anim.keyframes.find((k) => Math.abs(k.t - t) <= KEYFRAME_EPS_MS)
  if (existing) {
    const next: Keyframe = { ...existing, value, easing: easing ?? existing.easing }
    return { ...anim, keyframes: anim.keyframes.map((k) => (k === existing ? next : k)).sort(byT) }
  }
  const kf: Keyframe = { id: newId(), t, value, easing: easing ?? 'easeInOut' }
  return { ...anim, keyframes: [...anim.keyframes, kf].sort(byT) }
}

/** Remove a keyframe. Removing the last one keeps its value as the constant value. */
export function removeKeyframe(anim: Animated, keyframeId: string): Animated {
  const kf = anim.keyframes.find((k) => k.id === keyframeId)
  if (!kf) return anim
  const keyframes = anim.keyframes.filter((k) => k !== kf)
  return { value: keyframes.length === 0 ? kf.value : anim.value, keyframes }
}

/** Move a keyframe to `t` (optionally changing its value); another keyframe within 1 ms of `t` is replaced. */
export function moveKeyframe(anim: Animated, keyframeId: string, t: Ms, value?: number): Animated {
  const kf = anim.keyframes.find((k) => k.id === keyframeId)
  if (!kf) return anim
  const moved: Keyframe = { ...kf, t, value: value ?? kf.value }
  const rest = anim.keyframes.filter((k) => k !== kf && Math.abs(k.t - t) > KEYFRAME_EPS_MS)
  return { ...anim, keyframes: [...rest, moved].sort(byT) }
}

/** Change the easing of one keyframe. */
export function setKeyframeEasing(anim: Animated, keyframeId: string, easing: Easing): Animated {
  if (!anim.keyframes.some((k) => k.id === keyframeId)) return anim
  return { ...anim, keyframes: anim.keyframes.map((k) => (k.id === keyframeId ? { ...k, easing } : k)) }
}

/** Shift all keyframe times by `dt`. */
export function shiftKeyframes(anim: Animated, dt: Ms): Animated {
  if (anim.keyframes.length === 0 || dt === 0) return anim
  return { ...anim, keyframes: anim.keyframes.map((k) => ({ ...k, t: k.t + dt })) }
}

/** Multiply all keyframe times by `factor` (used when a clip's speed changes). */
export function scaleKeyframes(anim: Animated, factor: number): Animated {
  if (anim.keyframes.length === 0 || factor === 1) return anim
  return { ...anim, keyframes: anim.keyframes.map((k) => ({ ...k, t: k.t * factor })) }
}

/** Apply `fn` to the constant value and every keyframe value. */
export function mapValues(anim: Animated, fn: (v: number) => number): Animated {
  return { value: fn(anim.value), keyframes: anim.keyframes.map((k) => ({ ...k, value: fn(k.value) })) }
}

/** Give every keyframe a fresh id. */
export function reidKeyframes(anim: Animated): Animated {
  if (anim.keyframes.length === 0) return anim
  return { ...anim, keyframes: anim.keyframes.map((k) => ({ ...k, id: newId() })) }
}

/**
 * Split at `cut`: the left part keeps keyframes before the cut, the right part those after it rebased to 0.
 * A boundary keyframe with the interpolated value is inserted on both sides so the animation stays continuous.
 */
export function splitAnimated(anim: Animated, cut: Ms): [Animated, Animated] {
  const kfs = sorted(anim.keyframes)
  if (kfs.length === 0) return [anim, { ...anim, keyframes: [] }]
  const v = valueAt(anim, cut)
  let segEasing: Easing = kfs[0].easing
  for (const k of kfs) if (k.t <= cut) segEasing = k.easing
  const left = kfs.filter((k) => k.t < cut - KEYFRAME_EPS_MS)
  const right = kfs.filter((k) => k.t > cut + KEYFRAME_EPS_MS).map((k) => ({ ...k, id: newId(), t: k.t - cut }))
  const leftOut: Keyframe[] = [...left, { id: newId(), t: cut, value: v, easing: segEasing }]
  const rightOut: Keyframe[] = [{ id: newId(), t: 0, value: v, easing: segEasing }, ...right]
  return [{ value: anim.value, keyframes: leftOut }, { value: anim.value, keyframes: rightOut }]
}
