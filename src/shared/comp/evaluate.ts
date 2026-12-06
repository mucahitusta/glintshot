// Resolve a composition at time t into plain numbers (no Animated left) for the preview renderer and the export.
import { ease, valueAt } from './animate'
import { clipEnd, crossNext, overlappedPrev } from './timing'
import {
  EFFECT_SPECS, isVisualTrack,
  type Background, type Clip, type Composition, type EffectKind, type FrameStyle, type Ms, type Rect, type ShapeKind,
  type RegionEffect, type SubtitleStyle, type TextAnim, type TextClip, type TextStyle, type Track, type TransitionKind
} from './types'

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export interface LayerTransition {
  kind: TransitionKind
  /** 0..1 linear progress through the transition window */
  progress: number
  phase: 'in' | 'out'
  /** true for a cross transition between two overlapping clips (both appear with the same progress) */
  paired: boolean
}

export interface LayerCommon {
  clipId: string
  trackId: string
  /** 'video' layers are drawn inside the frame box (and zoomed by the camera); 'overlay' layers over the whole canvas */
  group: 'video' | 'overlay'
  /** center (text: anchor, see TextStyle.align), normalized of the group's reference box */
  x: number
  y: number
  scale: number
  /** degrees */
  rotation: number
  /** 0..1, includes text animations but NOT transitions (see transitionStyle) */
  opacity: number
  /** only enabled, non-neutral effects, in application order */
  effects: { kind: EffectKind; amount: number }[]
  transition: LayerTransition | null
}

export interface VideoLayer extends LayerCommon { kind: 'video'; assetId: string; sourceTime: Ms; crop: Rect; cornerRadius: number }
export interface ImageLayer extends LayerCommon { kind: 'image'; assetId: string; crop: Rect; cornerRadius: number }
export interface TextLayerAnim {
  phase: 'in' | 'out' | 'hold'
  kind: TextAnim
  /** 0..1 linear progress through the current phase */
  progress: number
  /** 0..1 eased visible fraction (for 'wipe': how much of the text box is revealed, left to right) */
  reveal: number
}
export interface TextLayer extends LayerCommon {
  kind: 'text'
  /** already truncated for 'typewriter' */
  text: string
  style: TextStyle
  anim: TextLayerAnim
}
export interface ShapeLayer extends LayerCommon {
  kind: 'shape'; shape: ShapeKind; width: number; height: number; fill: string | null; stroke: string | null; strokeWidth: number; radius: number
}
export interface RegionLayer extends LayerCommon { kind: 'region'; effect: RegionEffect; rect: Rect; strength: number }

export type RenderLayer = VideoLayer | ImageLayer | TextLayer | ShapeLayer | RegionLayer

export interface RenderFrame {
  t: Ms
  width: number
  height: number
  background: Background
  frame: FrameStyle
  /** clamped so the view stays inside the canvas */
  camera: { x: number; y: number; scale: number }
  /** bottom -> top */
  layers: RenderLayer[]
  subtitles: { text: string; style: SubtitleStyle }[]
}

export interface EvaluateOptions {
  /** when any visual track is solo, only solo visual tracks render */
  soloAware?: boolean
}

/** Normalized distance text slides travel during slide animations. */
export const TEXT_SLIDE_DISTANCE = 0.06
/** Max blur (px at 1080p) of the blurIn text animation and the blur transition. */
export const ANIM_BLUR_PX = 20

/* ------------------------------------------------------------------ transitions */

function transitionAt(track: Track, c: Clip, t: Ms): LayerTransition | null {
  const end = clipEnd(c)
  if (c.transitionIn && c.transitionIn.durationMs > 0) {
    const prev = overlappedPrev(track, c)
    const winEnd = prev ? Math.min(clipEnd(prev), end) : c.start + c.transitionIn.durationMs
    if (t < winEnd && winEnd > c.start) {
      return { kind: c.transitionIn.kind, progress: clamp((t - c.start) / (winEnd - c.start), 0, 1), phase: 'in', paired: !!prev }
    }
  }
  const next = crossNext(track, c)
  if (next && next.transitionIn) {
    if (t >= next.start) return { kind: next.transitionIn.kind, progress: clamp((t - next.start) / (end - next.start), 0, 1), phase: 'out', paired: true }
    return null
  }
  if (c.transitionOut && c.transitionOut.durationMs > 0) {
    const from = end - c.transitionOut.durationMs
    if (t >= from) return { kind: c.transitionOut.kind, progress: clamp((t - from) / c.transitionOut.durationMs, 0, 1), phase: 'out', paired: false }
  }
  return null
}

export interface TransitionStyle {
  /** offset in canvas widths / heights */
  dx: number
  dy: number
  /** multiplies the layer scale */
  scale: number
  /** multiplies the layer opacity */
  opacity: number
  /** extra blur, px at 1080p */
  blur: number
  /** visible part of the layer, normalized of the layer's own box; null = all */
  reveal: Rect | null
  /** solid color drawn over the layer with this alpha */
  dip: { color: string; alpha: number } | null
}

const NONE: TransitionStyle = { dx: 0, dy: 0, scale: 1, opacity: 1, blur: 0, reveal: null, dip: null }

/**
 * How a layer looks at a point of its transition. Paired incoming layers are drawn above the outgoing one, so
 * e.g. a crossfade only fades the incoming layer in; solo transitions fade/slide from/to transparent.
 */
export function transitionStyle(tr: LayerTransition): TransitionStyle {
  const e = ease('easeInOut', tr.progress)
  const into = tr.phase === 'in'
  const v = into ? e : 1 - e // visible fraction
  switch (tr.kind) {
    case 'crossfade':
      return { ...NONE, opacity: into || !tr.paired ? v : 1 }
    case 'dipBlack':
    case 'dipWhite': {
      const color = tr.kind === 'dipBlack' ? '#000000' : '#FFFFFF'
      if (!tr.paired) return { ...NONE, dip: { color, alpha: 1 - v }, opacity: into ? Math.min(1, e * 4) : Math.min(1, v * 4) }
      const p = tr.progress
      if (into) return p < 0.5 ? { ...NONE, opacity: 0 } : { ...NONE, dip: { color, alpha: clamp((1 - p) * 2, 0, 1) } }
      return p >= 0.5 ? { ...NONE, opacity: 0 } : { ...NONE, dip: { color, alpha: clamp(p * 2, 0, 1) } }
    }
    case 'slideLeft':
    case 'slideRight':
    case 'slideUp':
    case 'slideDown': {
      const sign = tr.kind === 'slideLeft' || tr.kind === 'slideUp' ? 1 : -1
      const off = into ? (1 - e) * sign : -e * sign
      const horizontal = tr.kind === 'slideLeft' || tr.kind === 'slideRight'
      return { ...NONE, dx: horizontal ? off : 0, dy: horizontal ? 0 : off }
    }
    case 'wipeLeft':
    case 'wipeRight':
    case 'wipeUp':
    case 'wipeDown': {
      if (!into && tr.paired) return NONE
      const horizontal = tr.kind === 'wipeLeft' || tr.kind === 'wipeRight'
      // the visible part grows from (in) / shrinks towards (out) the side the wipe edge leaves from
      const fromEnd = (tr.kind === 'wipeLeft' || tr.kind === 'wipeUp') === into
      const pos = fromEnd ? 1 - v : 0
      return { ...NONE, reveal: horizontal ? { x: pos, y: 0, width: v, height: 1 } : { x: 0, y: pos, width: 1, height: v } }
    }
    case 'zoomIn':
      return into ? { ...NONE, scale: 0.8 + 0.2 * e, opacity: e } : { ...NONE, scale: 1 + 0.3 * e, opacity: 1 - e }
    case 'zoomOut':
      return into ? { ...NONE, scale: 1.25 - 0.25 * e, opacity: e } : { ...NONE, scale: 1 - 0.2 * e, opacity: 1 - e }
    case 'blur':
      return { ...NONE, blur: (1 - v) * ANIM_BLUR_PX, opacity: into || !tr.paired ? v : 1 }
  }
}

/* ------------------------------------------------------------------ text animations */

interface TextResolved { dx: number; dy: number; scale: number; opacity: number; blur: number; text: string; anim: TextLayerAnim }

function textAnimAt(c: TextClip, rel: Ms): TextResolved {
  const half = c.duration / 2
  const inD = c.animIn.kind === 'none' ? 0 : Math.min(c.animIn.durationMs, half)
  const outD = c.animOut.kind === 'none' ? 0 : Math.min(c.animOut.durationMs, half)
  let anim: TextLayerAnim = { phase: 'hold', kind: 'none', progress: 1, reveal: 1 }
  if (inD > 0 && rel < inD) {
    const p = clamp(rel / inD, 0, 1)
    anim = { phase: 'in', kind: c.animIn.kind, progress: p, reveal: ease('easeOut', p) }
  } else if (outD > 0 && rel > c.duration - outD) {
    const p = clamp((rel - (c.duration - outD)) / outD, 0, 1)
    anim = { phase: 'out', kind: c.animOut.kind, progress: p, reveal: 1 - ease('easeIn', p) }
  }
  const r: TextResolved = { dx: 0, dy: 0, scale: 1, opacity: 1, blur: 0, text: c.text, anim }
  const v = anim.reveal
  const into = anim.phase === 'in'
  const d = (1 - v) * TEXT_SLIDE_DISTANCE
  switch (anim.kind) {
    case 'fade': return { ...r, opacity: v }
    case 'slideUp': return { ...r, opacity: v, dy: into ? d : -d }
    case 'slideDown': return { ...r, opacity: v, dy: into ? -d : d }
    case 'slideLeft': return { ...r, opacity: v, dx: into ? d : -d }
    case 'slideRight': return { ...r, opacity: v, dx: into ? -d : d }
    case 'pop': return { ...r, scale: into ? ease('back', anim.progress) : v, opacity: Math.min(1, v * 2) }
    case 'scaleIn': return { ...r, scale: 0.6 + 0.4 * (into ? ease('back', anim.progress) : v), opacity: v }
    case 'blurIn': return { ...r, opacity: v, blur: (1 - v) * ANIM_BLUR_PX }
    case 'typewriter': {
      const chars = Array.from(c.text)
      const n = into ? Math.floor(chars.length * anim.progress) : Math.ceil(chars.length * (1 - anim.progress))
      return { ...r, text: chars.slice(0, n).join('') }
    }
    default: return r
  }
}

/* ------------------------------------------------------------------ layers */

function layerFor(comp: Composition, track: Track, c: Clip, t: Ms): RenderLayer | null {
  const rel = t - c.start
  const tf = c.transform
  const common: LayerCommon = {
    clipId: c.id, trackId: track.id, group: track.kind === 'video' ? 'video' : 'overlay',
    x: valueAt(tf.x, rel), y: valueAt(tf.y, rel), scale: Math.max(0, valueAt(tf.scale, rel)),
    rotation: valueAt(tf.rotation, rel), opacity: clamp(valueAt(tf.opacity, rel), 0, 1),
    effects: c.effects
      .filter((e) => e.enabled)
      .map((e) => {
        const spec = EFFECT_SPECS[e.kind]
        return { kind: e.kind, amount: clamp(valueAt(e.amount, rel), spec.min, spec.max) }
      })
      .filter((e) => Math.abs(e.amount - EFFECT_SPECS[e.kind].neutral) > 1e-6),
    transition: transitionAt(track, c, t)
  }
  switch (c.type) {
    case 'video': {
      const asset = comp.assets[c.assetId]
      const raw = c.in + rel * c.speed
      const sourceTime = asset && asset.durationMs > 0 ? clamp(raw, 0, asset.durationMs) : Math.max(0, raw)
      return { ...common, kind: 'video', assetId: c.assetId, sourceTime, crop: c.crop, cornerRadius: c.cornerRadius }
    }
    case 'image':
      return { ...common, kind: 'image', assetId: c.assetId, crop: c.crop, cornerRadius: c.cornerRadius }
    case 'text': {
      const a = textAnimAt(c, rel)
      const effects = a.blur > 0.01 ? [...common.effects, { kind: 'blur' as const, amount: a.blur }] : common.effects
      return {
        ...common, kind: 'text', x: common.x + a.dx, y: common.y + a.dy, scale: common.scale * Math.max(0, a.scale),
        opacity: common.opacity * clamp(a.opacity, 0, 1), effects, text: a.text, style: c.style, anim: a.anim
      }
    }
    case 'shape':
      return {
        ...common, kind: 'shape', shape: c.shape, width: c.width, height: c.height, fill: c.fill, stroke: c.stroke,
        strokeWidth: c.strokeWidth, radius: c.radius
      }
    case 'region': {
      const rect: Rect = {
        x: valueAt(c.rect.x, rel), y: valueAt(c.rect.y, rel),
        width: Math.max(0, valueAt(c.rect.width, rel)), height: Math.max(0, valueAt(c.rect.height, rel))
      }
      return { ...common, kind: 'region', effect: c.effect, rect, strength: c.strength }
    }
    default:
      return null
  }
}

/** Camera at `t` with the center clamped so the zoomed view stays inside the canvas. */
export function cameraAt(comp: Composition, t: Ms): { x: number; y: number; scale: number } {
  const scale = Math.max(1, valueAt(comp.camera.scale, t))
  const lo = 0.5 / scale
  return { x: clamp(valueAt(comp.camera.x, t), lo, 1 - lo), y: clamp(valueAt(comp.camera.y, t), lo, 1 - lo), scale }
}

/** Everything visible at composition time `t`, bottom -> top, with all animation resolved. */
export function evaluate(comp: Composition, t: Ms, opts: EvaluateOptions = {}): RenderFrame {
  const anySolo = !!opts.soloAware && comp.tracks.some((tr) => isVisualTrack(tr.kind) && tr.solo)
  const layers: RenderLayer[] = []
  const subtitles: { text: string; style: SubtitleStyle }[] = []
  for (const track of comp.tracks) {
    if (track.hidden) continue
    if (track.kind === 'subtitle') {
      for (const c of track.clips) if (c.type === 'subtitle' && t >= c.start && t < clipEnd(c)) subtitles.push({ text: c.text, style: comp.subtitleStyle })
      continue
    }
    if (!isVisualTrack(track.kind) || (anySolo && !track.solo)) continue
    for (const c of track.clips) {
      if (t < c.start || t >= clipEnd(c)) continue
      const layer = layerFor(comp, track, c, t)
      if (layer) layers.push(layer)
    }
  }
  return {
    t, width: comp.width, height: comp.height, background: comp.background, frame: comp.frame,
    camera: cameraAt(comp, t), layers, subtitles
  }
}
