// Timeline geometry: fixed sizes, row heights per track kind, the visual row order and ruler tick spacing.
import { isVisualTrack, type Ms, type Track, type TrackKind } from '@shared/comp/types'
import { frameMs } from '@shared/comp/timing'

/** width of the track header column */
export const HEAD_W = 248
export const RULER_H = 28
export const CAMERA_ROW_H = 28
/** empty space below the last row (drop target, marquee start) */
export const BOTTOM_PAD = 56
/** snapping distance in px */
export const SNAP_PX = 8

export const ROW_H: Readonly<Record<TrackKind, number>> = { video: 68, overlay: 48, audio: 56, subtitle: 36 }

export type TrackGroup = 'visual' | 'subtitle' | 'audio'
export const groupOf = (kind: TrackKind): TrackGroup => (isVisualTrack(kind) ? 'visual' : kind === 'subtitle' ? 'subtitle' : 'audio')

const GROUP_ORDER: readonly TrackGroup[] = ['visual', 'subtitle', 'audio']

/** Tracks in display order: visual tracks (top layer first), then subtitle tracks, then audio tracks. */
export function displayOrder(tracks: readonly Track[]): Track[] {
  const out: Track[] = []
  for (const g of GROUP_ORDER) {
    for (let i = tracks.length - 1; i >= 0; i--) if (groupOf(tracks[i].kind) === g) out.push(tracks[i])
  }
  return out
}

export const msToPx = (ms: Ms, zoom: number): number => (ms / 1000) * zoom
export const pxToMs = (px: number, zoom: number): Ms => (px / zoom) * 1000

const STEPS_MS = [100, 200, 250, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000, 1800000, 3600000]
const FRAME_STEPS = [1, 2, 5, 10]
const MAJOR_MIN_PX = 84

export interface TickSpec {
  /** major tick spacing (labelled) */
  major: Ms
  /** minor tick spacing (0 = none) */
  minor: Ms
  /** major ticks are a frame count below one second */
  frames: boolean
}

/** Adaptive ruler spacing: frame ticks at high zoom, seconds and minutes further out. */
export function tickSpec(zoom: number, fps: number): TickSpec {
  const f = frameMs(fps)
  for (const n of FRAME_STEPS) {
    const ms = n * f
    if (ms >= 100) break
    if (msToPx(ms, zoom) >= MAJOR_MIN_PX) return { major: ms, minor: msToPx(f, zoom) >= 6 && n > 1 ? f : 0, frames: true }
  }
  const major = STEPS_MS.find((ms) => msToPx(ms, zoom) >= MAJOR_MIN_PX) ?? STEPS_MS[STEPS_MS.length - 1]
  let minor = 0
  for (const div of [10, 5, 4, 2]) {
    if (msToPx(major / div, zoom) >= 8) { minor = major / div; break }
  }
  return { major, minor, frames: false }
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Ruler label: m:ss, plus frames (m:ss:ff) when ticks are closer than a second. */
export function formatTick(ms: Ms, spec: TickSpec, fps: number): string {
  const totalSec = Math.floor(ms / 1000 + 1e-6)
  const s = totalSec % 60
  const m = Math.floor(totalSec / 60) % 60
  const h = Math.floor(totalSec / 3600)
  const base = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
  if (spec.major >= 1000) return base
  const f = fps > 0 ? fps : 30
  const frame = Math.round(((ms % 1000) / 1000) * f) % Math.round(f)
  return `${base}:${pad(frame)}`
}

/** Zoom slider mapping (logarithmic) between the store's min and max zoom. */
export function zoomToSlider(zoom: number, min: number, max: number): number {
  return Math.round((Math.log(zoom / min) / Math.log(max / min)) * 1000)
}
export function sliderToZoom(v: number, min: number, max: number): number {
  return min * Math.pow(max / min, v / 1000)
}
