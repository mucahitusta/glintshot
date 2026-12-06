// Pure timeline math for the Glintshot video editor (no DOM, no node). Unit-tested in tests/timeline.test.ts.
//
// Time model: segments and effect clips are stored in SOURCE milliseconds (see project.ts); the timeline UI shows the
// OUTPUT timeline (cuts removed, speed applied). Everything here converts between the two or edits the model.
import type { Rect } from '../types'
import type { BlurRegion, Segment, VideoProject, ZoomRegion } from './project'
import { clampSpeed, outputDurationMs, outputToSourceTime, pixelRect, sourceToOutputTime } from './filtergraph'

export const MIN_SEGMENT_MS = 100
export const MIN_CLIP_MS = 100
export const DEFAULT_CLIP_MS = 2000
export const MIN_PX_PER_SEC = 4
export const MAX_PX_PER_SEC = 1600

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/* ------------------------------------------------------------------ px <-> ms */

export const msToPx = (ms: number, pxPerSec: number): number => (ms * pxPerSec) / 1000
export const pxToMs = (px: number, pxPerSec: number): number => (px * 1000) / pxPerSec
export const clampPxPerSec = (v: number): number => clamp(v, MIN_PX_PER_SEC, MAX_PX_PER_SEC)

/** Zoom level that fits `durationMs` into `viewportPx`. */
export function fitPxPerSec(viewportPx: number, durationMs: number): number {
  if (durationMs <= 0 || viewportPx <= 0) return 100
  return clampPxPerSec((viewportPx / durationMs) * 1000)
}

/**
 * Change zoom while keeping the time under `anchorViewportPx` (px from the left of the viewport) fixed.
 * Returns the new zoom and the scrollLeft that goes with it.
 */
export function zoomAround(
  pxPerSec: number, nextPxPerSec: number, scrollLeft: number, anchorViewportPx: number
): { pxPerSec: number; scrollLeft: number } {
  const next = clampPxPerSec(nextPxPerSec)
  const anchorMs = pxToMs(scrollLeft + anchorViewportPx, pxPerSec)
  return { pxPerSec: next, scrollLeft: Math.max(0, msToPx(anchorMs, next) - anchorViewportPx) }
}

/* ------------------------------------------------------------------ snapping */

export const snapThresholdMs = (px: number, pxPerSec: number): number => pxToMs(px, pxPerSec)

/** Snap `ms` to the closest target within `thresholdMs`. `target` is null when nothing was close enough. */
export function snapTime(ms: number, targets: readonly number[], thresholdMs: number): { ms: number; target: number | null } {
  let best: number | null = null
  let bestD = thresholdMs
  for (const t of targets) {
    const d = Math.abs(t - ms)
    if (d <= bestD) { best = t; bestD = d }
  }
  return best === null ? { ms, target: null } : { ms: best, target: best }
}

/** Snap a moving span [start, end]: whichever edge is closest to a target wins; the span keeps its length. */
export function snapSpan(
  start: number, end: number, targets: readonly number[], thresholdMs: number
): { start: number; end: number; target: number | null } {
  const a = snapTime(start, targets, thresholdMs)
  const b = snapTime(end, targets, thresholdMs)
  const da = a.target === null ? Infinity : Math.abs(a.ms - start)
  const db = b.target === null ? Infinity : Math.abs(b.ms - end)
  if (da === Infinity && db === Infinity) return { start, end, target: null }
  if (da <= db) return { start: a.ms, end: a.ms + (end - start), target: a.target }
  return { start: b.ms - (end - start), end: b.ms, target: b.target }
}

/* ------------------------------------------------------------------ frames */

export const frameMs = (fps: number): number => 1000 / (Number.isFinite(fps) && fps > 0 ? fps : 30)
export const snapToFrame = (ms: number, fps: number): number => Math.round(ms / frameMs(fps)) * frameMs(fps)

/* ------------------------------------------------------------------ segment layout & editing */

export interface SegmentLayout { id: string; start: number; end: number; speed: number; outStart: number; outEnd: number }

/** Segments with their position on the output timeline (array order, speed applied). */
export function segmentLayout(project: Pick<VideoProject, 'segments'>): SegmentLayout[] {
  let acc = 0
  const out: SegmentLayout[] = []
  for (const s of project.segments) {
    if (s.end <= s.start) continue
    const speed = clampSpeed(s.speed)
    const len = (s.end - s.start) / speed
    out.push({ id: s.id, start: Math.max(0, s.start), end: s.end, speed, outStart: acc, outEnd: acc + len })
    acc += len
  }
  return out
}

/** Index in `layout` of the segment that plays at output time `outMs` (last segment for out-of-range values). */
export function segmentIndexAtOutput(layout: readonly SegmentLayout[], outMs: number): number {
  if (layout.length === 0) return -1
  for (let i = 0; i < layout.length; i++) if (outMs < layout[i].outEnd) return i
  return layout.length - 1
}

/** Split the segment containing `sourceMs`. Both halves must be at least `minLen` long, otherwise null. */
export function splitSegmentAt(segments: readonly Segment[], sourceMs: number, newId: string, minLen = MIN_SEGMENT_MS): Segment[] | null {
  const i = segments.findIndex((s) => sourceMs >= s.start + minLen && sourceMs <= s.end - minLen)
  if (i < 0) return null
  const s = segments[i]
  const next = segments.slice()
  next.splice(i, 1, { ...s, end: sourceMs }, { id: newId, start: sourceMs, end: s.end, speed: s.speed })
  return next
}

/** Remove a segment (= cut that part out). The last remaining segment cannot be deleted (returns null). */
export function deleteSegment(segments: readonly Segment[], id: string): Segment[] | null {
  if (segments.length <= 1) return null
  const next = segments.filter((s) => s.id !== id)
  return next.length === segments.length ? null : next
}

/**
 * Move one edge of a segment to `sourceMs`. The result keeps at least `minLen` and never overlaps the neighbouring
 * segments in source time or leaves 0..durationMs.
 */
export function trimSegment(
  segments: readonly Segment[], id: string, edge: 'start' | 'end', sourceMs: number, durationMs: number, minLen = MIN_SEGMENT_MS
): Segment[] {
  const seg = segments.find((s) => s.id === id)
  if (!seg) return segments.slice()
  let lo = 0
  let hi = durationMs
  for (const o of segments) {
    if (o.id === id) continue
    if (o.end <= seg.start + 1e-6) lo = Math.max(lo, o.end)
    else if (o.start >= seg.end - 1e-6) hi = Math.min(hi, o.start)
  }
  return segments.map((s) => {
    if (s.id !== id) return s
    if (edge === 'start') return { ...s, start: clamp(sourceMs, lo, Math.max(lo, s.end - minLen)) }
    return { ...s, end: clamp(sourceMs, Math.min(hi, s.start + minLen), hi) }
  })
}

export function setSegmentSpeed(segments: readonly Segment[], id: string, speed: number): Segment[] {
  const v = Math.round(clampSpeed(speed) * 100) / 100
  return segments.map((s) => (s.id === id ? { ...s, speed: v } : s))
}

/**
 * Keep the content under the playhead stable across an edit that changes the output mapping (speed, trim, delete):
 * returns the output time in `after` of the source frame that was at `outMs` in `before`.
 */
export function remapOutputTime(before: VideoProject, after: VideoProject, outMs: number): number {
  const mapped = sourceToOutputTime(after, outputToSourceTime(before, outMs))
  return mapped ?? clamp(outMs, 0, outputDurationMs(after))
}

/* ------------------------------------------------------------------ effect clips */

export interface ClipLike { start: number; end: number }

/** Clamp a [start, end] source range into 0..durationMs with at least `minLen` length (moves rather than shrinks). */
export function clampClipRange(start: number, end: number, durationMs: number, minLen = MIN_CLIP_MS): { start: number; end: number } {
  const len = Math.max(minLen, end - start)
  const maxLen = Math.max(minLen, durationMs)
  const l = Math.min(len, maxLen)
  const s = clamp(start, 0, Math.max(0, durationMs - l))
  return { start: s, end: s + l }
}

/** Move a clip by `deltaMs` of source time, keeping its length. */
export function moveClip(c: ClipLike, deltaMs: number, durationMs: number): { start: number; end: number } {
  const len = c.end - c.start
  const s = clamp(c.start + deltaMs, 0, Math.max(0, durationMs - len))
  return { start: s, end: s + len }
}

/** Move one edge of a clip to `sourceMs`, keeping `minLen` and the 0..durationMs bounds. */
export function trimClip(c: ClipLike, edge: 'start' | 'end', sourceMs: number, durationMs: number, minLen = MIN_CLIP_MS): { start: number; end: number } {
  if (edge === 'start') return { start: clamp(sourceMs, 0, Math.max(0, c.end - minLen)), end: c.end }
  return { start: c.start, end: clamp(sourceMs, Math.min(durationMs, c.start + minLen), durationMs) }
}

/**
 * Where a source-time clip shows up on the output timeline: the span from the first to the last kept piece, or null
 * when it lies entirely inside cut-out parts.
 */
export function clipOutputSpan(project: Pick<VideoProject, 'segments'>, start: number, end: number): { start: number; end: number } | null {
  let from: number | null = null
  let to = 0
  for (const s of segmentLayout(project)) {
    const lo = Math.max(start, s.start)
    const hi = Math.min(end, s.end)
    if (hi <= lo) continue
    const a = s.outStart + (lo - s.start) / s.speed
    const b = s.outStart + (hi - s.start) / s.speed
    if (from === null) from = a
    to = Math.max(to, b)
  }
  return from === null ? null : { start: from, end: to }
}

/** Source range for a new effect clip created at the playhead: ~`outLengthMs` of output time, clamped to the source. */
export function defaultClipRange(project: VideoProject, playheadOutMs: number, outLengthMs = DEFAULT_CLIP_MS): { start: number; end: number } {
  const layout = segmentLayout(project)
  const i = segmentIndexAtOutput(layout, playheadOutMs)
  const speed = i >= 0 ? layout[i].speed : 1
  const start = outputToSourceTime(project, playheadOutMs)
  return clampClipRange(start, start + outLengthMs * speed, project.durationMs)
}

/** A centered default rect for new effects (normalized). */
export function defaultRect(kind: 'blur' | 'zoom'): Rect {
  return kind === 'zoom' ? { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } : { x: 0.3, y: 0.35, width: 0.4, height: 0.3 }
}

/* ------------------------------------------------------------------ rect manipulation (normalized) */

export type RectHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export function moveRect(r: Rect, dx: number, dy: number): Rect {
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.width), y: clamp(r.y + dy, 0, 1 - r.height) }
}

/** Resize `r` by dragging `handle` by (dx, dy) normalized units, never smaller than `min` and never outside 0..1. */
export function resizeRect(r: Rect, handle: RectHandle, dx: number, dy: number, min = 0.03): Rect {
  let left = r.x
  let top = r.y
  let right = r.x + r.width
  let bottom = r.y + r.height
  if (handle.includes('w')) left = clamp(left + dx, 0, right - min)
  if (handle.includes('e')) right = clamp(right + dx, left + min, 1)
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - min)
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + min, 1)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/* ------------------------------------------------------------------ preview effect math (mirrors filtergraph.ts) */

/** Eased 0..1 factor of a zoom region at source time `t` (seconds). Same expression as the ffmpeg graph. */
export function zoomEaseAt(z: ZoomRegion, tSec: number): number {
  const e = Math.max(0.001, z.easeMs / 1000)
  return clamp(Math.min((tSec - z.start / 1000) / e, (z.end / 1000 - tSec) / e), 0, 1)
}

export interface ZoomTransform {
  /** Combined zoom factor (>= 1). */
  zoom: number
  /** True when anything is zoomed at this time. */
  active: boolean
  /** Scaled frame size (even pixels, as ffmpeg produces it) and crop origin inside it. */
  scaledW: number
  scaledH: number
  cropX: number
  cropY: number
  /** The visible window expressed in SOURCE pixels: draw it stretched over the whole output frame. */
  sx: number
  sy: number
  sw: number
  sh: number
}

/**
 * The merged scale+crop the export applies at source time `sourceMs` (zoom regions add up, eased in/out).
 * W/H are the source frame size in pixels.
 */
export function zoomTransformAt(zooms: readonly ZoomRegion[], sourceMs: number, W: number, H: number): ZoomTransform {
  const t = sourceMs / 1000
  let zs = 0
  let cxs = 0
  let cys = 0
  for (const z of zooms) {
    if (z.end <= z.start) continue
    const rw = clamp(z.rect.width, 0.05, 1)
    const rh = clamp(z.rect.height, 0.05, 1)
    const target = clamp(1 / Math.max(rw, rh), 1, 8)
    const cx = clamp(z.rect.x + z.rect.width / 2, 0, 1)
    const cy = clamp(z.rect.y + z.rect.height / 2, 0, 1)
    const p = zoomEaseAt(z, t)
    zs += (target - 1) * p
    cxs += (cx - 0.5) * p
    cys += (cy - 0.5) * p
  }
  const w = Math.max(2, Math.round(W))
  const h = Math.max(2, Math.round(H))
  const zoom = Math.max(1, 1 + zs)
  if (zoom <= 1 + 1e-9) {
    return { zoom: 1, active: false, scaledW: w, scaledH: h, cropX: 0, cropY: 0, sx: 0, sy: 0, sw: w, sh: h }
  }
  const scaledW = Math.trunc((w * zoom) / 2) * 2
  const scaledH = Math.trunc((h * zoom) / 2) * 2
  const cropX = Math.min(Math.max((0.5 + cxs) * scaledW - w / 2, 0), scaledW - w)
  const cropY = Math.min(Math.max((0.5 + cys) * scaledH - h / 2, 0), scaledH - h)
  return {
    zoom, active: true, scaledW, scaledH, cropX, cropY,
    sx: (cropX * w) / scaledW, sy: (cropY * h) / scaledH, sw: (w * w) / scaledW, sh: (h * h) / scaledH
  }
}

export interface BlurParams {
  kind: 'blur' | 'pixelate'
  /** Integer, even pixel rect in source pixels (same rounding as the export). */
  rect: { x: number; y: number; w: number; h: number }
  /** boxblur luma radius in source px (blur only). */
  radius: number
  /** pixelate block edge in source px (pixelate only). */
  block: number
}

/** Pixel rect, boxblur radius and pixelate block size exactly as the export computes them. */
export function blurParams(b: BlurRegion, W: number, H: number): BlurParams {
  const rect = pixelRect(b.rect, W, H)
  const f = clamp(Number.isFinite(b.strength) ? b.strength : 50, 1, 100) / 100
  const small = Math.min(rect.w, rect.h)
  const limit = Math.max(1, Math.floor(small / 4))
  const radius = clamp(Math.round((f * small) / 4), Math.min(2, limit), limit)
  const block = Math.max(2, Math.round((f * small) / 4))
  return { kind: b.kind, rect, radius, block }
}

/** Gaussian sigma (px) whose look matches a two-pass boxblur of the given radius. */
export const blurSigma = (radius: number): number => radius * 0.82

/** Opacity (0..1) of the black fade overlay at output time `outMs`. */
export function fadeAlpha(outMs: number, outDurMs: number, fadeInMs: number, fadeOutMs: number): number {
  const fi = clamp(fadeInMs, 0, outDurMs)
  const fo = clamp(fadeOutMs, 0, outDurMs)
  let a = 0
  if (fi > 0 && outMs < fi) a = Math.max(a, 1 - outMs / fi)
  if (fo > 0 && outMs > outDurMs - fo) a = Math.max(a, (outMs - (outDurMs - fo)) / fo)
  return clamp(a, 0, 1)
}

/* ------------------------------------------------------------------ ruler & formatting */

const TICK_STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000, 1800000]

export interface RulerTick { ms: number; major: boolean; label?: string }

const pad = (n: number, w = 2): string => String(Math.floor(n)).padStart(w, '0')

/** `mm:ss.mmm` (or `h:mm:ss.mmm` past an hour). */
export function formatTime(ms: number): string {
  const v = Math.max(0, Math.round(ms))
  const h = Math.floor(v / 3600000)
  const m = Math.floor((v % 3600000) / 60000)
  const s = Math.floor((v % 60000) / 1000)
  const f = v % 1000
  return `${h > 0 ? `${h}:${pad(m)}` : pad(m)}:${pad(s)}.${pad(f, 3)}`
}

/** Short label for ruler ticks: `m:ss`, plus tenths/hundredths for fine steps. */
export function formatRulerLabel(ms: number, stepMs: number): string {
  const v = Math.max(0, Math.round(ms))
  const m = Math.floor(v / 60000)
  const s = Math.floor((v % 60000) / 1000)
  const f = v % 1000
  const base = `${m}:${pad(s)}`
  if (stepMs >= 1000) return base
  if (stepMs >= 100) return `${base}.${Math.floor(f / 100)}`
  return `${base}.${pad(f / 10)}`
}

/** Major step (ms) for a zoom level so labels are at least `minLabelPx` apart. */
export function rulerStep(pxPerSec: number, minLabelPx = 90): number {
  for (const s of TICK_STEPS) if (msToPx(s, pxPerSec) >= minLabelPx) return s
  return TICK_STEPS[TICK_STEPS.length - 1]
}

/** Ruler ticks covering [fromMs, toMs] with adaptive density. */
export function rulerTicks(pxPerSec: number, fromMs: number, toMs: number, minLabelPx = 90): RulerTick[] {
  const step = rulerStep(pxPerSec, minLabelPx)
  let minor = step
  for (const div of [10, 5, 4, 2]) {
    const m = step / div
    if (Number.isInteger(m) && msToPx(m, pxPerSec) >= 10) { minor = m; break }
  }
  const out: RulerTick[] = []
  const first = Math.max(0, Math.floor(fromMs / minor))
  const last = Math.ceil(toMs / minor)
  for (let i = first; i <= last; i++) {
    const ms = i * minor
    const major = ms % step === 0
    out.push(major ? { ms, major, label: formatRulerLabel(ms, step) } : { ms, major })
  }
  return out
}

/** Step the playhead by whole source frames (dir = +1 / -1); returns the new output time. */
export function stepFrame(project: VideoProject, outMs: number, dir: 1 | -1): number {
  const f = frameMs(project.fps)
  const total = outputDurationMs(project)
  const src = outputToSourceTime(project, outMs)
  const next = (Math.round(src / f) + dir) * f
  const mapped = sourceToOutputTime(project, clamp(next, 0, project.durationMs))
  return clamp(mapped ?? outMs + dir * f, 0, total)
}
