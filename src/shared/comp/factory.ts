// Constructors with sensible defaults for every model object.
import { constant } from './animate'
import { newId } from './ids'
import {
  BRAND_ACCENT, DEFAULT_IMAGE_MS, DEFAULT_TEXT_MS,
  type AudioClip, type AudioSettings, type Background, type Camera, type Composition, type FrameStyle, type ImageClip,
  type MediaAsset, type Ms, type Rect, type RegionClip, type RegionEffect, type ShapeClip, type ShapeKind,
  type SubtitleClip, type SubtitleStyle, type TextClip, type TextStyle, type Track, type TrackKind, type Transform,
  type VideoClip
} from './types'

export { newId }

/** Identity transform: centered, scale 1, no rotation, fully opaque. */
export function defaultTransform(): Transform {
  return { x: constant(0.5), y: constant(0.5), scale: constant(1), rotation: constant(0), opacity: constant(1) }
}

/** The whole source frame as a normalized crop. */
export const fullRect = (): Rect => ({ x: 0, y: 0, width: 1, height: 1 })

/** Default title style: Inter bold white, centered, soft shadow. */
export function defaultTextStyle(): TextStyle {
  return {
    fontFamily: 'Inter', fontSize: 72, fontWeight: 700, italic: false, color: '#FFFFFF', align: 'center',
    lineHeight: 1.2, letterSpacing: 0, background: null, backgroundPadding: 16, backgroundRadius: 8,
    stroke: null, strokeWidth: 0, shadow: { color: 'rgba(0,0,0,0.35)', blur: 12, x: 0, y: 4 }, maxWidth: 0.9
  }
}

/** Default caption style: white on a translucent dark box near the bottom. */
export function defaultSubtitleStyle(): SubtitleStyle {
  return {
    ...defaultTextStyle(), fontSize: 44, fontWeight: 600, background: 'rgba(0,0,0,0.6)', backgroundPadding: 12,
    backgroundRadius: 8, shadow: null, maxWidth: 0.8, position: 'bottom', marginY: 0.06
  }
}

export function defaultBackground(): Background {
  return { kind: 'color', color: '#0B0B0F', gradient: { from: BRAND_ACCENT, to: '#9B5CFF', angle: 135 }, imagePath: null, blurAmount: 40 }
}

export function defaultFrameStyle(): FrameStyle {
  return { padding: 0.06, cornerRadius: 14, shadow: 0.5, inset: false }
}

export function defaultCamera(): Camera {
  return { x: constant(0.5), y: constant(0.5), scale: constant(1) }
}

export function defaultAudioSettings(): AudioSettings {
  return { masterVolume: 1, ducking: { enabled: false, amountDb: -12, musicTrackIds: [], attackMs: 250, releaseMs: 500 } }
}

const TRACK_LABELS: Record<TrackKind, string> = { video: 'Video', overlay: 'Overlay', audio: 'Audio', subtitle: 'Subtitles' }

/** Default English name for the `n`-th track of a kind (subtitle tracks are just "Subtitles"). */
export function trackName(kind: TrackKind, n: number): string {
  return kind === 'subtitle' && n <= 1 ? TRACK_LABELS.subtitle : `${TRACK_LABELS[kind]} ${n}`
}

/** A new empty track. */
export function createTrack(kind: TrackKind, name?: string): Track {
  return { id: newId(), kind, name: name ?? trackName(kind, 1), hidden: false, locked: false, muted: false, solo: false, volume: 1, clips: [] }
}

export interface CreateCompositionOptions {
  id?: string
  name?: string
  width?: number
  height?: number
  fps?: number
  /** epoch ms for createdAt/updatedAt (defaults to Date.now()) */
  now?: number
}

/** A new 1920x1080 @ 30 fps composition with Video 1, Overlay 1, Audio 1 and Subtitles tracks. */
export function createComposition(opts: CreateCompositionOptions = {}): Composition {
  const now = opts.now ?? Date.now()
  return {
    version: 2,
    id: opts.id ?? newId(),
    name: opts.name ?? 'Untitled',
    width: opts.width ?? 1920,
    height: opts.height ?? 1080,
    fps: opts.fps ?? 30,
    background: defaultBackground(),
    frame: defaultFrameStyle(),
    camera: defaultCamera(),
    tracks: [createTrack('video', 'Video 1'), createTrack('overlay', 'Overlay 1'), createTrack('audio', 'Audio 1'), createTrack('subtitle', 'Subtitles')],
    assets: {},
    markers: [],
    subtitleStyle: defaultSubtitleStyle(),
    audio: defaultAudioSettings(),
    createdAt: now,
    updatedAt: now
  }
}

function base(start: Ms, duration: Ms, trackId: string, name?: string): Omit<TextClip, 'type' | 'text' | 'style' | 'templateId' | 'animIn' | 'animOut'> {
  return {
    id: newId(), trackId, start: Math.max(0, start), duration, name, transform: defaultTransform(), effects: [],
    transitionIn: null, transitionOut: null
  }
}

/** A clip playing a whole video asset from its start. */
export function createVideoClip(asset: MediaAsset, start: Ms, trackId: string): VideoClip {
  return {
    ...base(start, Math.max(1, asset.durationMs), trackId, asset.name), type: 'video', assetId: asset.id, in: 0, speed: 1,
    volume: constant(1), muted: false, fadeInMs: 0, fadeOutMs: 0, crop: fullRect(), cornerRadius: 0
  }
}

/** An image clip (5 s by default). */
export function createImageClip(asset: MediaAsset, start: Ms, trackId: string, duration: Ms = DEFAULT_IMAGE_MS): ImageClip {
  return { ...base(start, duration, trackId, asset.name), type: 'image', assetId: asset.id, crop: fullRect(), cornerRadius: 0 }
}

/** A clip playing a whole audio asset. */
export function createAudioClip(asset: MediaAsset, start: Ms, trackId: string): AudioClip {
  return {
    ...base(start, Math.max(1, asset.durationMs), trackId, asset.name), type: 'audio', assetId: asset.id, in: 0, speed: 1,
    volume: constant(1), muted: false, fadeInMs: 0, fadeOutMs: 0
  }
}

/** A centered text clip (4 s, 400 ms fade in/out). */
export function createTextClip(text: string, start: Ms, trackId: string, style?: Partial<TextStyle>): TextClip {
  return {
    ...base(start, DEFAULT_TEXT_MS, trackId), type: 'text', text, style: { ...defaultTextStyle(), ...style }, templateId: null,
    animIn: { kind: 'fade', durationMs: 400 }, animOut: { kind: 'fade', durationMs: 400 }
  }
}

export interface ShapeOptions {
  width?: number
  height?: number
  fill?: string | null
  stroke?: string | null
  strokeWidth?: number
  radius?: number
  duration?: Ms
}

/** A centered shape clip (accent fill for rect/ellipse, accent stroke for line/arrow). */
export function createShapeClip(shape: ShapeKind, start: Ms, trackId: string, opts: ShapeOptions = {}): ShapeClip {
  const linear = shape === 'line' || shape === 'arrow'
  return {
    ...base(start, opts.duration ?? DEFAULT_TEXT_MS, trackId), type: 'shape', shape,
    width: opts.width ?? (linear ? 0.25 : 0.3), height: opts.height ?? (linear ? 0 : 0.2),
    fill: opts.fill !== undefined ? opts.fill : linear ? null : BRAND_ACCENT,
    stroke: opts.stroke !== undefined ? opts.stroke : linear ? BRAND_ACCENT : null,
    strokeWidth: opts.strokeWidth ?? (linear ? 8 : 0), radius: opts.radius ?? (shape === 'rect' ? 12 : 0)
  }
}

/** A region effect clip over `rect` (defaults to a centered box, strength 50). */
export function createRegionClip(effect: RegionEffect, start: Ms, trackId: string, rect?: Rect, duration: Ms = DEFAULT_TEXT_MS): RegionClip {
  const r = rect ?? { x: 0.3, y: 0.35, width: 0.4, height: 0.3 }
  return {
    ...base(start, duration, trackId), type: 'region', effect,
    rect: { x: constant(r.x), y: constant(r.y), width: constant(r.width), height: constant(r.height) }, strength: 50
  }
}

/** A subtitle cue clip. */
export function createSubtitleClip(text: string, start: Ms, duration: Ms, trackId: string): SubtitleClip {
  return { ...base(start, duration, trackId), type: 'subtitle', text }
}
