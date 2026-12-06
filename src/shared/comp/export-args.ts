// Pure ffmpeg argument builders for the composition export. No node/electron imports.
//
// Export pipeline (see src/main/comp/export.ts):
//   - ONE encoder ffmpeg: input 0 = raw RGBA frames composed by the renderer, piped through stdin, plus one input
//     per audible part of `audioPlan(comp)`; the audio is mixed in -filter_complex.
//   - One decoder ffmpeg per video clip on a visible video/overlay track: it emits exactly one RGBA frame (already
//     cropped to `clip.crop` and scaled to the decoder size) per export frame in which the clip is on screen.
//
// Frame timing (shared with the renderer, use `exportFrameTime`): export frame i shows composition time
//   T(i) = (startFrame + i) * 1000 / fps, where startFrame = round(range.start * fps / 1000).
// A clip is on screen in frame i when clip.start <= T(i) < clip.start + clip.duration (the same test evaluate() uses).
//
// Arguments are meant for `spawn` (no shell). Filter expressions are wrapped in single quotes so commas inside them
// need no escaping.
import { valueAt } from './animate'
import { audioPlan, duckingEnvelope, type AudioPart, type DuckingEnvelope } from './audio'
import { containSize, frameBox } from './geometry'
import { clipEnd, compositionDuration } from './timing'
import type { Animated, Composition, Keyframe, MediaAsset, Ms, Track, VideoClip } from './types'
import type { CompExportFormat, CompExportOptions } from './io'

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const even = (v: number): number => Math.max(2, Math.round(v / 2) * 2)

/** Number -> compact decimal string for ffmpeg (no exponent, at most 6 decimals, negatives in parentheses). */
export function ffNum(v: number): string {
  const n = Number.isFinite(v) ? v : 0
  let s = n.toFixed(6).replace(/\.?0+$/, '')
  if (s === '-0' || s === '') s = '0'
  return n < 0 && s !== '0' ? `(${s})` : s
}

/** Milliseconds -> ffmpeg seconds string with 3 decimals (never negative). */
export const ffSecs = (ms: Ms): string => (Math.max(0, ms) / 1000).toFixed(3)

/* ------------------------------------------------------------------ frame range */

/** The export fps: opts.fps when valid, else the composition fps, else 30. */
export function exportFps(comp: Composition, opts: Pick<CompExportOptions, 'fps'>): number {
  if (Number.isFinite(opts.fps) && opts.fps > 0) return opts.fps
  return Number.isFinite(comp.fps) && comp.fps > 0 ? comp.fps : 30
}

export interface ExportRange {
  fps: number
  /** frame index (at `fps`) of the first exported frame, counted from composition time 0 */
  startFrame: number
  /** number of frames to export */
  frames: number
  /** composition time of the first frame (= exportFrameTime(.., 0)) */
  startMs: Ms
  /** exact duration of the exported video: frames * 1000 / fps */
  durationMs: Ms
}

/** Quantized export range: `opts.range` (or the whole composition) snapped to frame boundaries at the export fps. */
export function exportRange(comp: Composition, opts: Pick<CompExportOptions, 'fps' | 'range'>): ExportRange {
  const fps = exportFps(comp, opts)
  const start = opts.range ? Math.max(0, opts.range.start) : 0
  const end = opts.range ? Math.max(start, opts.range.end) : compositionDuration(comp)
  const startFrame = Math.max(0, Math.round((start * fps) / 1000))
  const endFrame = Math.max(startFrame, Math.round((end * fps) / 1000))
  const frames = endFrame - startFrame
  return { fps, startFrame, frames, startMs: (startFrame * 1000) / fps, durationMs: (frames * 1000) / fps }
}

/** Number of frames the renderer must push for this export. */
export function exportFrameCount(comp: Composition, opts: Pick<CompExportOptions, 'fps' | 'range'>): number {
  return exportRange(comp, opts).frames
}

/** Composition time of export frame `i`. The renderer must use exactly this to evaluate frame i. */
export function exportFrameTime(range: Pick<ExportRange, 'fps' | 'startFrame'>, i: number): Ms {
  return ((range.startFrame + i) * 1000) / range.fps
}

/** Export frames [first, first + count) in which a clip spanning [start, end) is on screen. */
export function clipFrameSpan(range: ExportRange, start: Ms, end: Ms): { first: number; count: number } {
  const onScreen = (i: number): boolean => {
    const t = exportFrameTime(range, i)
    return t >= start && t < end
  }
  // first index with T(i) >= start, then the first index with T(i) >= end; fixed up with the exact predicate
  let first = clamp(Math.ceil(((start * range.fps) / 1000) - range.startFrame - 1e-9), 0, range.frames)
  while (first > 0 && exportFrameTime(range, first - 1) >= start) first--
  while (first < range.frames && exportFrameTime(range, first) < start) first++
  let last = clamp(Math.ceil(((end * range.fps) / 1000) - range.startFrame - 1e-9), first, range.frames)
  while (last > first && exportFrameTime(range, last - 1) >= end) last--
  while (last < range.frames && exportFrameTime(range, last) < end) last++
  if (first >= range.frames || !onScreen(first)) return { first, count: 0 }
  return { first, count: last - first }
}

/* ------------------------------------------------------------------ quality */

/** x264 CRF from quality 0..100 (100 -> 16, 0 -> 35). */
export const x264Crf = (quality: number): number => Math.round(35 - (clamp(quality, 0, 100) / 100) * 19)
/** VP9 CRF from quality 0..100 (100 -> 20, 0 -> 50). */
export const vp9Crf = (quality: number): number => Math.round(50 - (clamp(quality, 0, 100) / 100) * 30)
/** GIF palette size from quality 0..100 (100 -> 256, 0 -> 32). */
export const gifColors = (quality: number): number => Math.round(32 + (clamp(quality, 0, 100) / 100) * 224)

/* ------------------------------------------------------------------ volume expressions */

interface Piece { t0: Ms; t1: Ms; v0: number; v1: number }

/** Curved easings are approximated with this many linear pieces per keyframe segment. */
const CURVE_PIECES = 8

function pieces(anim: Animated): { pieces: Piece[]; first: Keyframe; last: Keyframe } | null {
  if (anim.keyframes.length === 0) return null
  const kfs = anim.keyframes.slice().sort((a, b) => a.t - b.t)
  const out: Piece[] = []
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i]
    const b = kfs[i + 1]
    if (b.t - a.t <= 0) continue
    if (a.easing === 'linear') out.push({ t0: a.t, t1: b.t, v0: a.value, v1: b.value })
    else if (a.easing === 'hold') out.push({ t0: a.t, t1: b.t, v0: a.value, v1: a.value })
    else {
      const seg: Animated = { value: a.value, keyframes: [a, b] }
      for (let k = 0; k < CURVE_PIECES; k++) {
        const t0 = a.t + ((b.t - a.t) * k) / CURVE_PIECES
        const t1 = a.t + ((b.t - a.t) * (k + 1)) / CURVE_PIECES
        out.push({ t0, t1, v0: valueAt(seg, t0), v1: k === CURVE_PIECES - 1 ? b.value : valueAt(seg, t1) })
      }
    }
  }
  return { pieces: out, first: kfs[0], last: kfs[kfs.length - 1] }
}

/**
 * ffmpeg expression in `t` (seconds) for the value of `anim` at time `offsetMs + t * 1000` (same time base as the
 * keyframes). Constant values give a plain number. Keyframed values give a flat sum of piecewise-linear terms (curved
 * easings are linearized), holding the first/last value outside the keyframes. Use with `volume=eval=frame:volume='…'`.
 */
export function volumeExpression(anim: Animated, offsetMs: Ms): string {
  const p = pieces(anim)
  if (!p) return ffNum(anim.value)
  const s = (ms: Ms): string => ffNum((ms - offsetMs) / 1000)
  const terms: string[] = [`lt(t,${s(p.first.t)})*${ffNum(p.first.value)}`]
  for (const q of p.pieces) {
    const gate = `gte(t,${s(q.t0)})*lt(t,${s(q.t1)})`
    if (Math.abs(q.v1 - q.v0) < 1e-9) terms.push(`${gate}*${ffNum(q.v0)}`)
    else {
      const slope = ((q.v1 - q.v0) * 1000) / (q.t1 - q.t0) // per second
      terms.push(`${gate}*(${ffNum(q.v0)}+${ffNum(slope)}*(t-${s(q.t0)}))`)
    }
  }
  terms.push(`gte(t,${s(p.last.t)})*${ffNum(p.last.value)}`)
  return terms.join('+')
}

const kf = (t: Ms, value: number): Keyframe => ({ id: '', t, value, easing: 'linear' })

/** Linear fade-in / fade-out envelope of a part over the timeline (keyframe t = timeline ms). */
export function fadeEnvelope(part: Pick<AudioPart, 'timelineStart' | 'duration' | 'fadeInMs' | 'fadeOutMs'>): Animated {
  const c0 = part.timelineStart
  const d = part.duration
  const c1 = c0 + d
  const fi = clamp(part.fadeInMs, 0, d)
  const fo = clamp(part.fadeOutMs, 0, d)
  if (fi <= 0 && fo <= 0) return { value: 1, keyframes: [] }
  if (fi + fo > d && fi > 0 && fo > 0) {
    const tm = (fi * d) / (fi + fo) // where the two ramps meet
    return { value: 1, keyframes: [kf(c0, 0), kf(c0 + tm, tm / fi), kf(c1, 0)] }
  }
  const k: Keyframe[] = []
  if (fi > 0) k.push(kf(c0, 0), kf(c0 + fi, 1))
  if (fo > 0) k.push(kf(c1 - fo, 1), kf(c1, 0))
  return { value: 1, keyframes: k }
}

/** Music gain of the ducking envelope over the timeline (1 = not ducked); a constant 1 when ducking is off. */
export function duckingAnimated(env: DuckingEnvelope): Animated {
  if (!env.enabled || env.ranges.length === 0 || env.duckGain >= 1) return { value: 1, keyframes: [] }
  const k: Keyframe[] = []
  for (const r of env.ranges) {
    k.push(kf(r.start - env.attackMs, 1), kf(r.start, env.duckGain), kf(r.end, env.duckGain), kf(r.end + env.releaseMs, 1))
  }
  return { value: 1, keyframes: k }
}

/** atempo filters (each 0.5..2.0) for an overall tempo of `speed` (0.1..16); empty for 1x. */
export function tempoChain(speed: number): string[] {
  let sp = Number.isFinite(speed) && speed > 0 ? clamp(speed, 0.1, 16) : 1
  const out: string[] = []
  while (sp > 2 + 1e-9) { out.push('atempo=2.0'); sp /= 2 }
  while (sp < 0.5 - 1e-9) { out.push('atempo=0.5'); sp /= 0.5 }
  if (Math.abs(sp - 1) > 1e-9) out.push(`atempo=${ffNum(sp)}`)
  return out
}

/* ------------------------------------------------------------------ encoder */

/** An audio part clipped to the export range, in the export's own time base (0 = first exported frame). */
export interface ExportAudioPart {
  part: AudioPart
  /** source ms to seek to */
  sourceIn: Ms
  /** source ms to read */
  sourceDuration: Ms
  /** timeline ms where this (clipped) part starts */
  timelineStart: Ms
  /** timeline ms it plays */
  duration: Ms
  /** ms from the start of the export */
  delay: Ms
}

/** Audible parts intersecting the export range, trimmed to it. */
export function exportAudioParts(comp: Composition, range: ExportRange): ExportAudioPart[] {
  const r0 = range.startMs
  const r1 = range.startMs + range.durationMs
  const out: ExportAudioPart[] = []
  for (const part of audioPlan(comp)) {
    const p0 = Math.max(part.timelineStart, r0)
    const p1 = Math.min(part.timelineStart + part.duration, r1)
    if (p1 - p0 < 1) continue
    const skip = p0 - part.timelineStart
    out.push({
      part, sourceIn: part.sourceIn + skip * part.speed, sourceDuration: (p1 - p0) * part.speed,
      timelineStart: p0, duration: p1 - p0, delay: p0 - r0
    })
  }
  return out
}

const isConstOne = (a: Animated): boolean => a.keyframes.length === 0 && Math.abs(a.value - 1) < 1e-9

const FORMAT_MUXER: Record<CompExportFormat, string> = { mp4: 'mp4', mov: 'mov', webm: 'webm', gif: 'gif' }

/**
 * Full ffmpeg arguments (without the binary) for the encoder. Reads `width*height*4`-byte RGBA frames from stdin.
 * `ffmpegPaths` optionally maps a media path (as stored in the composition) to the path ffmpeg should read.
 */
export function buildEncoderArgs(comp: Composition, opts: CompExportOptions, ffmpegPaths?: Record<string, string>): string[] {
  const range = exportRange(comp, opts)
  const fps = ffNum(range.fps)
  const total = ffSecs(range.durationMs)
  const args = [
    '-hide_banner', '-nostats', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${opts.width}x${opts.height}`, '-framerate', fps, '-i', 'pipe:0'
  ]
  const graph: string[] = []
  const isGif = opts.format === 'gif'
  if (isGif) {
    graph.push(
      `[0:v]split[ga][gb];[ga]palettegen=max_colors=${gifColors(opts.quality)}:stats_mode=diff[gp];` +
      '[gb][gp]paletteuse=dither=bayer:bayer_scale=3[vout]'
    )
  } else {
    graph.push('[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[vout]')
  }

  const parts = isGif ? [] : exportAudioParts(comp, range)
  if (parts.length > 0) {
    const duck = duckingAnimated(duckingEnvelope(comp))
    const labels: string[] = []
    parts.forEach((p, i) => {
      const input = i + 1
      const path = ffmpegPaths?.[p.part.path] ?? p.part.path
      args.push('-ss', ffSecs(p.sourceIn), '-t', ffSecs(p.sourceDuration + 50), '-i', path)
      const chain = [
        'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo',
        `atrim=duration=${ffSecs(p.sourceDuration)}`, 'asetpts=PTS-STARTPTS',
        ...tempoChain(p.part.speed),
        `atrim=duration=${ffSecs(p.duration)}`, 'asetpts=PTS-STARTPTS'
      ]
      const envelopes: Animated[] = [p.part.gain, fadeEnvelope(p.part)]
      if (p.part.role === 'music') envelopes.push(duck)
      for (const env of envelopes) {
        if (isConstOne(env)) continue
        chain.push(`volume=eval=frame:volume='${volumeExpression(env, p.timelineStart)}'`)
      }
      const delay = Math.round(p.delay)
      if (delay > 0) chain.push(`adelay=delays=${delay}:all=1`)
      graph.push(`[${input}:a:0]${chain.join(',')}[a${i}]`)
      labels.push(`[a${i}]`)
    })
    graph.push(
      `${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest:dropout_transition=0,` +
      `alimiter=limit=0.98:level=0,apad,atrim=duration=${total},asetpts=PTS-STARTPTS[aout]`
    )
  }

  args.push('-filter_complex', graph.join(';'), '-map', '[vout]')
  if (parts.length > 0) args.push('-map', '[aout]')
  else args.push('-an')

  switch (opts.format) {
    case 'mp4':
    case 'mov':
      args.push(
        '-c:v', 'libx264', '-preset', 'medium', '-crf', String(x264Crf(opts.quality)), '-pix_fmt', 'yuv420p',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'
      )
      if (parts.length > 0) args.push('-c:a', 'aac', '-b:a', '192k')
      if (opts.format === 'mp4') args.push('-movflags', '+faststart')
      break
    case 'webm':
      args.push(
        '-c:v', 'libvpx-vp9', '-crf', String(vp9Crf(opts.quality)), '-b:v', '0', '-deadline', 'good', '-cpu-used', '4',
        '-row-mt', '1', '-pix_fmt', 'yuv420p',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'
      )
      if (parts.length > 0) args.push('-c:a', 'libopus', '-b:a', '160k')
      break
    case 'gif':
      args.push('-loop', '0')
      break
  }
  args.push('-f', FORMAT_MUXER[opts.format], opts.outputPath)
  return args
}

/* ------------------------------------------------------------------ decoders */

const maxOf = (a: Animated): number => (a.keyframes.length === 0 ? a.value : Math.max(...a.keyframes.map((k) => k.value)))

/** Largest decode upscale relative to the fitted size (camera zoom x clip scale x zoom transitions). */
export const MAX_DECODE_ZOOM = 2

export interface DecoderPlan {
  clipId: string
  /** ffmpeg arguments (without the binary); RGBA frames on stdout */
  args: string[]
  width: number
  height: number
  /** frames the stream delivers (fewer if the source ends early: the renderer repeats the last one) */
  frames: number
  /** export frame index of the first decoded frame */
  firstFrame: number
}

/** Decoded frame size of a video clip: its crop fitted into its box at export size, x zoom, capped at source size. */
export function decoderSize(clip: VideoClip, asset: MediaAsset, comp: Composition, opts: Pick<CompExportOptions, 'width' | 'height'>, track?: Track): { width: number; height: number } {
  const k = Math.min(opts.width / Math.max(1, comp.width), opts.height / Math.max(1, comp.height))
  const canvasW = comp.width * k
  const canvasH = comp.height * k
  const inVideoGroup = (track ?? comp.tracks.find((t) => t.id === clip.trackId))?.kind !== 'overlay'
  const box = inVideoGroup ? frameBox(comp) : { x: 0, y: 0, width: 1, height: 1 }
  const boxW = box.width * canvasW
  const boxH = box.height * canvasH
  const srcW = asset.width > 0 ? asset.width : 1920
  const srcH = asset.height > 0 ? asset.height : 1080
  const cropW = Math.max(2, srcW * clamp(clip.crop.width, 0, 1))
  const cropH = Math.max(2, srcH * clamp(clip.crop.height, 0, 1))
  const fit = containSize(cropW, cropH, boxW, boxH)
  const zoomTransition = [clip.transitionIn?.kind, clip.transitionOut?.kind].some((x) => x === 'zoomIn' || x === 'zoomOut') ? 1.3 : 1
  const camera = inVideoGroup ? Math.max(1, maxOf(comp.camera.scale)) : 1
  const zoom = Math.min(MAX_DECODE_ZOOM, Math.max(0, maxOf(clip.transform.scale)) * camera * zoomTransition)
  let w = fit.width * boxW * zoom
  let h = fit.height * boxH * zoom
  if (w > cropW || h > cropH) {
    const f = Math.min(cropW / w, cropH / h)
    w *= f
    h *= f
  }
  return { width: Math.min(even(w), Math.max(2, Math.floor(cropW / 2) * 2)), height: Math.min(even(h), Math.max(2, Math.floor(cropH / 2) * 2)) }
}

const isFullCrop = (c: VideoClip['crop']): boolean => c.x <= 0 && c.y <= 0 && c.width >= 1 && c.height >= 1

/**
 * Decoder for one video clip, or null when it is not on screen in the export range. Emits `frames` RGBA frames of
 * `width x height` (the clip crop, scaled), frame k showing source time
 *   clip.in + (exportFrameTime(firstFrame + k) - clip.start) * clip.speed.
 */
export function buildDecoderArgs(clip: VideoClip, asset: MediaAsset, comp: Composition, opts: CompExportOptions): DecoderPlan | null {
  const range = exportRange(comp, opts)
  const span = clipFrameSpan(range, clip.start, clipEnd(clip))
  if (span.count <= 0) return null
  const { width, height } = decoderSize(clip, asset, comp, opts)
  const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1
  const t0 = exportFrameTime(range, span.first)
  let source0 = clip.in + (t0 - clip.start) * speed
  if (asset.durationMs > 0) source0 = Math.min(source0, asset.durationMs)
  source0 = Math.max(0, source0)
  const srcFrameMs = 1000 / (asset.fps > 0 ? asset.fps : 30)
  const sourceSpan = (span.count * 1000 * speed) / range.fps + 2 * srcFrameMs
  const filters = [speed === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${ffNum(speed)}`, `fps=${ffNum(range.fps)}`]
  if (!isFullCrop(clip.crop)) {
    const c = clip.crop
    filters.push(
      `crop=w='iw*${ffNum(clamp(c.width, 0, 1))}':h='ih*${ffNum(clamp(c.height, 0, 1))}':x='iw*${ffNum(clamp(c.x, 0, 1))}':y='ih*${ffNum(clamp(c.y, 0, 1))}'`
    )
  }
  filters.push(`scale=${width}:${height}:flags=bicubic`, 'format=rgba')
  const args = [
    '-hide_banner', '-nostats', '-nostdin', '-loglevel', 'error',
    ...(source0 > 0 ? ['-ss', ffSecs(source0)] : []), '-t', ffSecs(sourceSpan), '-i', asset.path,
    '-an', '-sn', '-dn', '-vf', filters.join(','), '-frames:v', String(span.count), '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'
  ]
  return { clipId: clip.id, args, width, height, frames: span.count, firstFrame: span.first }
}

/** Every video clip that needs a decoder: type 'video' on non-hidden video/overlay tracks with a video asset. */
export function decoderClips(comp: Composition): { clip: VideoClip; asset: MediaAsset; track: Track }[] {
  const out: { clip: VideoClip; asset: MediaAsset; track: Track }[] = []
  for (const track of comp.tracks) {
    if (track.hidden || (track.kind !== 'video' && track.kind !== 'overlay')) continue
    for (const clip of track.clips) {
      if (clip.type !== 'video') continue
      const asset = comp.assets[clip.assetId]
      if (asset && asset.kind === 'video') out.push({ clip, asset, track })
    }
  }
  return out
}
