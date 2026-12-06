// Video editor project model. Times are in milliseconds of SOURCE time unless noted.
import type { Rect } from '../types'

/** A kept piece of the source video, played at `speed`. Segments play in array order. */
export interface Segment { id: string; start: number; end: number; speed: number }

/** Rects are normalized 0..1 relative to the source frame. */
export interface BlurRegion { id: string; start: number; end: number; rect: Rect; strength: number; kind: 'blur' | 'pixelate' }
export interface ZoomRegion { id: string; start: number; end: number; rect: Rect; /** ms of ease in/out */ easeMs: number }
export interface TextOverlay {
  id: string; start: number; end: number; text: string
  /** normalized position of the text's top-left */
  x: number; y: number
  /** px relative to a 1080p-tall frame */
  fontSize: number
  color: string
  background: string | null
}

export interface VideoProject {
  version: 1
  sourcePath: string
  durationMs: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
  segments: Segment[]
  blurs: BlurRegion[]
  zooms: ZoomRegion[]
  texts: TextOverlay[]
  fadeInMs: number
  fadeOutMs: number
  muted: boolean
}

export interface ExportOptions {
  format: 'mp4' | 'gif' | 'webm'
  /** output height in px, null = source */
  height: number | null
  fps: number
  /** x264 crf */
  quality: number
  outputPath: string
}
