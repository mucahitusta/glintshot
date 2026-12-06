// Composition model (v2) for the Glintshot multi-track editor. Pure types and tables, no runtime dependencies.
//
// Conventions:
//   - All times are milliseconds. Timeline time = composition time.
//   - Positions and sizes are normalized 0..1 of the canvas unless noted; pixel sizes are "px at a 1080p-tall canvas".
//   - Tracks render bottom -> top: index 0 of `Composition.tracks` is the BOTTOM layer.
//   - Keyframe times are relative to the clip start, except for the Camera where they are composition time.
import type { Rect as SharedRect } from '../types'

export type Ms = number

/** Normalized 0..1 rect (x/y = top-left). Same shape as the app-wide Rect. */
export type Rect = SharedRect

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold' | 'back' | 'elastic' | 'bounce'
export const EASINGS: readonly Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold', 'back', 'elastic', 'bounce']

export interface Keyframe {
  id: string
  /** Relative to the clip start (composition time for Camera keyframes). */
  t: Ms
  value: number
  /** Easing of the segment that STARTS at this keyframe. */
  easing: Easing
}

/** An animatable number. When `keyframes` is empty, `value` is the constant value. */
export interface Animated { value: number; keyframes: Keyframe[] }

export interface Transform {
  /** Center of the layer, normalized 0..1 of the canvas (of the frame box for the video group). */
  x: Animated
  y: Animated
  /** 1 = media fitted inside the canvas (contain). For text: multiplies the font size. For shapes: multiplies width/height. */
  scale: Animated
  /** Degrees, clockwise. */
  rotation: Animated
  /** 0..1 */
  opacity: Animated
}
export type TransformProp = keyof Transform
export const TRANSFORM_PROPS: readonly TransformProp[] = ['x', 'y', 'scale', 'rotation', 'opacity']

/* ------------------------------------------------------------------ effects */

export type EffectKind =
  | 'blur' | 'pixelate' | 'brightness' | 'contrast' | 'saturation' | 'hue' | 'grayscale' | 'sepia' | 'vignette' | 'invert'
export const EFFECT_KINDS: readonly EffectKind[] = [
  'blur', 'pixelate', 'brightness', 'contrast', 'saturation', 'hue', 'grayscale', 'sepia', 'vignette', 'invert'
]

export interface Effect { id: string; kind: EffectKind; amount: Animated; enabled: boolean }

export type EffectUnit = 'px' | 'ratio' | 'factor' | 'offset' | 'deg'
export interface EffectSpec { min: number; max: number; default: number; /** value at which the effect does nothing */ neutral: number; unit: EffectUnit }

/**
 * Value ranges of `Effect.amount` per kind.
 * blur: gaussian radius px@1080p · pixelate: block edge px@1080p (0 = off) · brightness: additive -1..1 ·
 * contrast/saturation: multiplier · hue: rotation in degrees · grayscale/sepia/invert/vignette: strength 0..1.
 */
export const EFFECT_SPECS: Readonly<Record<EffectKind, EffectSpec>> = {
  blur: { min: 0, max: 50, default: 8, neutral: 0, unit: 'px' },
  pixelate: { min: 0, max: 100, default: 12, neutral: 0, unit: 'px' },
  brightness: { min: -1, max: 1, default: 0.15, neutral: 0, unit: 'offset' },
  contrast: { min: 0, max: 3, default: 1.3, neutral: 1, unit: 'factor' },
  saturation: { min: 0, max: 3, default: 1.5, neutral: 1, unit: 'factor' },
  hue: { min: -180, max: 180, default: 30, neutral: 0, unit: 'deg' },
  grayscale: { min: 0, max: 1, default: 1, neutral: 0, unit: 'ratio' },
  sepia: { min: 0, max: 1, default: 1, neutral: 0, unit: 'ratio' },
  vignette: { min: 0, max: 1, default: 0.5, neutral: 0, unit: 'ratio' },
  invert: { min: 0, max: 1, default: 1, neutral: 0, unit: 'ratio' }
}

/* ------------------------------------------------------------------ transitions & text animations */

export type TransitionKind =
  | 'crossfade' | 'dipBlack' | 'dipWhite'
  | 'slideLeft' | 'slideRight' | 'slideUp' | 'slideDown'
  | 'wipeLeft' | 'wipeRight' | 'wipeUp' | 'wipeDown'
  | 'zoomIn' | 'zoomOut' | 'blur'
export const TRANSITION_KINDS: readonly TransitionKind[] = [
  'crossfade', 'dipBlack', 'dipWhite', 'slideLeft', 'slideRight', 'slideUp', 'slideDown',
  'wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'zoomIn', 'zoomOut', 'blur'
]

/**
 * `transitionIn` of a clip blends it with the previous clip on the same track: the clips overlap by `durationMs`
 * (the incoming clip starts durationMs before the previous one ends). Without an overlapping previous clip it is a
 * solo transition (fade from transparent / slide in from the edge). `transitionOut` is always solo.
 */
export interface Transition { kind: TransitionKind; durationMs: Ms }

export type TextAnim =
  | 'none' | 'fade' | 'slideUp' | 'slideDown' | 'slideLeft' | 'slideRight' | 'pop' | 'typewriter' | 'wipe' | 'blurIn' | 'scaleIn'
export const TEXT_ANIMS: readonly TextAnim[] = [
  'none', 'fade', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'pop', 'typewriter', 'wipe', 'blurIn', 'scaleIn'
]
export interface TextAnimation { kind: TextAnim; durationMs: Ms }

export interface TextShadow { color: string; blur: number; x: number; y: number }

export interface TextStyle {
  fontFamily: string
  /** px at a 1080p canvas height */
  fontSize: number
  fontWeight: number
  italic: boolean
  color: string
  /** Also the horizontal anchor: the layer x is the left edge / center / right edge of the text box. */
  align: 'left' | 'center' | 'right'
  /** multiple of fontSize */
  lineHeight: number
  /** px at 1080p */
  letterSpacing: number
  background: string | null
  /** px at 1080p */
  backgroundPadding: number
  /** px at 1080p */
  backgroundRadius: number
  stroke: string | null
  /** px at 1080p */
  strokeWidth: number
  shadow: TextShadow | null
  /** normalized of the canvas width; text wraps beyond it */
  maxWidth: number
}

/* ------------------------------------------------------------------ media & clips */

export type AssetKind = 'video' | 'image' | 'audio'
export interface MediaAsset {
  id: string
  kind: AssetKind
  path: string
  name: string
  /** 0 for images */
  durationMs: Ms
  width: number
  height: number
  fps: number
  hasAudio: boolean
  /** Sidecar JSON with cursor samples, for screen recordings. */
  cursorPath?: string
}

export interface ClipBase {
  id: string
  trackId: string
  start: Ms
  duration: Ms
  name?: string
  transform: Transform
  effects: Effect[]
  transitionIn: Transition | null
  transitionOut: Transition | null
}

export interface VideoClip extends ClipBase {
  type: 'video'
  assetId: string
  /** source start */
  in: Ms
  /** 0.1..16 */
  speed: number
  /** 0..2 linear gain */
  volume: Animated
  muted: boolean
  fadeInMs: Ms
  fadeOutMs: Ms
  /** normalized source crop */
  crop: Rect
  /** px at 1080p */
  cornerRadius: number
}

export interface ImageClip extends ClipBase { type: 'image'; assetId: string; crop: Rect; cornerRadius: number }

/** `transform` is unused for audio but present for uniformity. */
export interface AudioClip extends ClipBase {
  type: 'audio'
  assetId: string
  in: Ms
  speed: number
  volume: Animated
  muted: boolean
  fadeInMs: Ms
  fadeOutMs: Ms
}

export interface TextClip extends ClipBase {
  type: 'text'
  text: string
  style: TextStyle
  templateId: string | null
  animIn: TextAnimation
  animOut: TextAnimation
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow'
export interface ShapeClip extends ClipBase {
  type: 'shape'
  shape: ShapeKind
  /** normalized of the canvas (multiplied by transform.scale). For line/arrow: the vector from tail to head. */
  width: number
  height: number
  fill: string | null
  stroke: string | null
  /** px at 1080p */
  strokeWidth: number
  /** corner radius px at 1080p (rect only) */
  radius: number
}

export type RegionEffect = 'blur' | 'pixelate' | 'spotlight' | 'magnify'
/**
 * Applies to everything rendered BELOW it, inside `rect` (x/y = top-left, normalized of the canvas).
 * strength 1..100: blur/pixelate as in v1; spotlight = darkness % of the outside; magnify = factor 1 + strength / 50.
 */
export interface RegionClip extends ClipBase {
  type: 'region'
  effect: RegionEffect
  rect: { x: Animated; y: Animated; width: Animated; height: Animated }
  strength: number
}

export interface SubtitleClip extends ClipBase { type: 'subtitle'; text: string }

export type Clip = VideoClip | ImageClip | AudioClip | TextClip | ShapeClip | RegionClip | SubtitleClip
export type ClipType = Clip['type']
export type MediaClip = VideoClip | AudioClip
export type ClipOf<T extends ClipType> = Extract<Clip, { type: T }>

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
/** A partial update for any clip kind (id, type and trackId are changed only through dedicated ops). */
export type ClipPatch = Partial<DistributiveOmit<Clip, 'id' | 'type' | 'trackId'>>

/* ------------------------------------------------------------------ tracks */

export type TrackKind = 'video' | 'overlay' | 'audio' | 'subtitle'
export interface Track {
  id: string
  kind: TrackKind
  name: string
  hidden: boolean
  locked: boolean
  muted: boolean
  solo: boolean
  /** 0..2 */
  volume: number
  /** kept sorted by start */
  clips: Clip[]
}

export const TRACK_ACCEPTS: Readonly<Record<TrackKind, readonly ClipType[]>> = {
  video: ['video', 'image'],
  overlay: ['text', 'shape', 'region', 'image', 'video'],
  audio: ['audio'],
  subtitle: ['subtitle']
}

/** Whether a clip of `clipType` may live on a track of `trackKind`. */
export function canPlace(trackKind: TrackKind, clipType: ClipType): boolean {
  return TRACK_ACCEPTS[trackKind].includes(clipType)
}

/** Video and overlay tracks produce layers; audio and subtitle tracks do not. */
export const isVisualTrack = (kind: TrackKind): boolean => kind === 'video' || kind === 'overlay'

/* ------------------------------------------------------------------ composition-level settings */

export interface Background {
  kind: 'color' | 'gradient' | 'image' | 'blur'
  color: string
  gradient: { from: string; to: string; /** degrees */ angle: number }
  imagePath: string | null
  /** px at 1080p, for kind 'blur' (blurred copy of the video group) */
  blurAmount: number
}

/**
 * The screen-recording look: when `inset` is true the video tracks are drawn into a rounded box inset by
 * `padding * min(width, height)` px on every side (see frameBox), with a drop shadow, over the background.
 * When `inset` is false the video group fills the canvas and padding/cornerRadius/shadow are ignored.
 */
export interface FrameStyle {
  /** 0..0.3 */
  padding: number
  /** px at 1080p */
  cornerRadius: number
  /** 0..1 */
  shadow: number
  inset: boolean
}

/**
 * Virtual camera over background + video group (overlay tracks are not zoomed). Keyframe.t is composition time.
 * x/y = view center normalized, scale 1 = no zoom. evaluate() clamps the center so the view stays inside the canvas.
 */
export interface Camera { x: Animated; y: Animated; scale: Animated }
export type CameraProp = keyof Camera

export interface SubtitleStyle extends TextStyle {
  position: 'bottom' | 'top'
  /** normalized distance from the top/bottom edge */
  marginY: number
}

export interface DuckingSettings {
  enabled: boolean
  /** gain change applied to music while voice plays, e.g. -12 */
  amountDb: number
  musicTrackIds: string[]
  attackMs: Ms
  releaseMs: Ms
}
export interface AudioSettings { masterVolume: number; ducking: DuckingSettings }

export interface Marker { id: string; t: Ms; label: string; color: string }

export interface Composition {
  version: 2
  id: string
  name: string
  width: number
  height: number
  fps: number
  background: Background
  frame: FrameStyle
  camera: Camera
  /** Render order: index 0 is the BOTTOM layer. */
  tracks: Track[]
  assets: Record<string, MediaAsset>
  markers: Marker[]
  subtitleStyle: SubtitleStyle
  audio: AudioSettings
  /** epoch ms */
  createdAt: number
  /** epoch ms (ops do not touch it; the store sets it on save) */
  updatedAt: number
}

/* ------------------------------------------------------------------ constants */

export const MIN_CLIP_MS = 100
export const MIN_SPEED = 0.1
export const MAX_SPEED = 16
export const DEFAULT_IMAGE_MS = 5000
export const DEFAULT_TEXT_MS = 4000
export const BRAND_ACCENT = '#3034FF'
