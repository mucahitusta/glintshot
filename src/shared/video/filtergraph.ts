// Pure ffmpeg filter-graph builder for the Glintshot video editor. No node/electron imports.
//
// Pipeline (all inside one -filter_complex):
//   1. SOURCE-time effects on the full source stream: blur/pixelate regions, animated zooms, text overlays.
//   2. Cut: trim each segment, apply speed (setpts / atempo chain) and concat in order.
//   3. OUTPUT-time fades, optional fps / height scaling, and (for gif) the palette chain.
// Expressions are wrapped in single quotes so commas inside them need no escaping. Args are meant for
// `spawn` (no shell), so there is no shell quoting.
import type { Rect } from '../types'
import type { BlurRegion, ExportOptions, Segment, VideoProject, ZoomRegion } from './project'

export const MIN_SPEED = 0.25
export const MAX_SPEED = 4

/** A pre-rendered, full-frame transparent PNG for the text overlay with the same id. */
export interface TextInput { id: string; path: string }

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const even = (v: number): number => Math.floor(v / 2) * 2

/** Milliseconds -> ffmpeg seconds string with 3 decimals. */
export const sec = (ms: number): string => (Math.max(0, ms) / 1000).toFixed(3)

/** Clamp a playback speed into the supported 0.25..4 range (NaN becomes 1). */
export const clampSpeed = (speed: number): number => (Number.isFinite(speed) ? clamp(speed, MIN_SPEED, MAX_SPEED) : 1)

/** Segments that actually produce output (positive length), with clamped speed. */
function activeSegments(project: VideoProject): Segment[] {
  return project.segments
    .filter((s) => s.end > s.start)
    .map((s) => ({ ...s, start: Math.max(0, s.start), speed: clampSpeed(s.speed) }))
}

/** Duration in ms of the exported video: sum of (end - start) / speed over all segments. */
export function outputDurationMs(project: VideoProject): number {
  return activeSegments(project).reduce((sum, s) => sum + (s.end - s.start) / s.speed, 0)
}

/**
 * Map a source timestamp to the output timeline. Returns null when the source time lies in a cut-out part
 * (not inside any segment). If segments overlap, the first matching segment wins.
 */
export function sourceToOutputTime(project: VideoProject, sourceMs: number): number | null {
  let acc = 0
  for (const s of activeSegments(project)) {
    if (sourceMs >= s.start && sourceMs <= s.end) return acc + (sourceMs - s.start) / s.speed
    acc += (s.end - s.start) / s.speed
  }
  return null
}

/** Map an output timestamp back to source time. Out-of-range values clamp to the first start / last end. */
export function outputToSourceTime(project: VideoProject, outMs: number): number {
  const segs = activeSegments(project)
  if (segs.length === 0) return 0
  if (outMs <= 0) return segs[0].start
  let acc = 0
  for (const s of segs) {
    const len = (s.end - s.start) / s.speed
    if (outMs < acc + len) return s.start + (outMs - acc) * s.speed
    acc += len
  }
  return segs[segs.length - 1].end
}

/** Chain of atempo filters (each limited to 0.5..2.0) giving an overall tempo of `speed`. Empty for 1x. */
export function atempoChain(speed: number): string[] {
  let sp = clampSpeed(speed)
  const out: string[] = []
  const fmt = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(Number(v.toFixed(5))))
  while (sp > 2 + 1e-9) { out.push('atempo=2.0'); sp /= 2 }
  while (sp < 0.5 - 1e-9) { out.push('atempo=0.5'); sp /= 0.5 }
  if (Math.abs(sp - 1) > 1e-9) out.push(`atempo=${fmt(sp)}`)
  return out
}

/** Convert a normalized rect to an integer pixel rect with even x/y/w/h, at least 2x2, fully inside the frame. */
export function pixelRect(rect: Rect, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const fw = Math.max(2, even(width))
  const fh = Math.max(2, even(height))
  const w = clamp(even(Math.round(clamp(rect.width, 0, 1) * width)), 2, fw)
  const h = clamp(even(Math.round(clamp(rect.height, 0, 1) * height)), 2, fh)
  const x = clamp(even(Math.round(clamp(rect.x, 0, 1) * width)), 0, even(width - w))
  const y = clamp(even(Math.round(clamp(rect.y, 0, 1) * height)), 0, even(height - h))
  return { x, y, w, h }
}

const num = (v: number): string => String(Number(v.toFixed(5)))
const between = (start: number, end: number): string => `enable='between(t,${sec(start)},${sec(end)})'`

/** Blur / pixelate one region. `strength` is 1..100 (percent of the maximum effect). */
function blurChain(b: BlurRegion, i: number, input: string, W: number, H: number): { graph: string; out: string } {
  const r = pixelRect(b.rect, W, H)
  const f = clamp(Number.isFinite(b.strength) ? b.strength : 50, 1, 100) / 100
  const small = Math.min(r.w, r.h)
  let effect: string
  if (b.kind === 'pixelate') {
    const block = Math.max(2, Math.round(f * small / 4))
    const pw = Math.max(1, Math.ceil(r.w / block))
    const ph = Math.max(1, Math.ceil(r.h / block))
    effect = `scale=${pw}:${ph}:flags=bilinear,scale=${r.w}:${r.h}:flags=neighbor`
  } else {
    // boxblur radius must stay <= min(chroma w, chroma h) / 2 = small / 4 (minimum 2 when the region allows it)
    const limit = Math.max(1, Math.floor(small / 4))
    const radius = clamp(Math.round(f * small / 4), Math.min(2, limit), limit)
    effect = `boxblur=luma_radius=${radius}:luma_power=2`
  }
  const out = `bl${i}`
  const graph =
    `[${input}]split[bs${i}a][bs${i}b];` +
    `[bs${i}b]crop=${r.w}:${r.h}:${r.x}:${r.y},${effect}[bs${i}c];` +
    `[bs${i}a][bs${i}c]overlay=${r.x}:${r.y}:${between(b.start, b.end)}[${out}]`
  return { graph, out }
}

/** Per-region ease factor (0..1) as an ffmpeg expression in `t`: ramps up/down over easeMs, 1 in between. */
function zoomEase(z: ZoomRegion): string {
  const e = Math.max(0.001, z.easeMs / 1000)
  return `clip(min((t-${sec(z.start)})/${num(e)},(${sec(z.end)}-t)/${num(e)}),0,1)`
}

/** All zoom regions merged into one animated scale+crop. Outside any zoom the frame is passed through 1:1. */
function zoomChain(zooms: ZoomRegion[], input: string, W: number, H: number): { graph: string; out: string } {
  const zExpr: string[] = []
  const cxExpr: string[] = []
  const cyExpr: string[] = []
  for (const z of zooms) {
    const rw = clamp(z.rect.width, 0.05, 1)
    const rh = clamp(z.rect.height, 0.05, 1)
    const target = clamp(1 / Math.max(rw, rh), 1, 8)
    const cx = clamp(z.rect.x + z.rect.width / 2, 0, 1)
    const cy = clamp(z.rect.y + z.rect.height / 2, 0, 1)
    const p = zoomEase(z)
    zExpr.push(`${num(target - 1)}*${p}`)
    cxExpr.push(`${num(cx - 0.5)}*${p}`)
    cyExpr.push(`${num(cy - 0.5)}*${p}`)
  }
  const Z = `max(1,1+${zExpr.join('+')})`
  const CX = `(0.5+${cxExpr.join('+')})`
  const CY = `(0.5+${cyExpr.join('+')})`
  const sw = `trunc(${W}*${Z}/2)*2`
  const sh = `trunc(${H}*${Z}/2)*2`
  const x = `min(max(${CX}*${sw}-${W}/2,0),${sw}-${W})`
  const y = `min(max(${CY}*${sh}-${H}/2,0),${sh}-${H})`
  const graph =
    `[${input}]scale=w='${sw}':h='${sh}':eval=frame:flags=bilinear,` +
    `crop=${W}:${H}:x='${x}':y='${y}',setsar=1[zm]`
  return { graph, out: 'zm' }
}

/**
 * Build the complete ffmpeg argument list (without the leading `ffmpeg` and without global flags such as -y).
 * Input 0 is the source video; each entry of `textInputs` becomes an extra `-i` (index 1..n) and is matched to
 * a TextOverlay by id (overlays without an input are skipped).
 * @throws Error when the project has no usable segment.
 */
export function buildExportArgs(project: VideoProject, opts: ExportOptions, textInputs: TextInput[] = []): string[] {
  const segs = activeSegments(project)
  if (segs.length === 0) throw new Error('Project has no segments to export')
  const W = Math.max(2, Math.round(project.width))
  const H = Math.max(2, Math.round(project.height))
  const withAudio = project.hasAudio && !project.muted && opts.format !== 'gif'
  const outDur = outputDurationMs(project)

  const parts: string[] = []
  parts.push('[0:v]setpts=PTS-STARTPTS[v0]')
  let cur = 'v0'

  // 1. source-time effects
  project.blurs.forEach((b, i) => {
    if (b.end <= b.start) return
    const c = blurChain(b, i, cur, W, H)
    parts.push(c.graph)
    cur = c.out
  })
  const zooms = project.zooms.filter((z) => z.end > z.start)
  if (zooms.length > 0) {
    const c = zoomChain(zooms, cur, W, H)
    parts.push(c.graph)
    cur = c.out
  }
  const textIdx = new Map(textInputs.map((t, i) => [t.id, i + 1]))
  project.texts.forEach((t, i) => {
    const idx = textIdx.get(t.id)
    if (idx === undefined || t.end <= t.start) return
    parts.push(`[${cur}][${idx}:v]overlay=0:0:${between(t.start, t.end)}[tx${i}]`)
    cur = `tx${i}`
  })

  // 2. cut + speed + concat
  const n = segs.length
  if (n > 1) {
    parts.push(`[${cur}]split=${n}${segs.map((_, i) => `[sv${i}]`).join('')}`)
    if (withAudio) parts.push(`[0:a]asetpts=PTS-STARTPTS,asplit=${n}${segs.map((_, i) => `[sa${i}]`).join('')}`)
  }
  const vIn = (i: number): string => (n > 1 ? `sv${i}` : cur)
  const concatIn: string[] = []
  segs.forEach((s, i) => {
    parts.push(`[${vIn(i)}]trim=start=${sec(s.start)}:end=${sec(s.end)},setpts=(PTS-STARTPTS)/${num(s.speed)}[cv${i}]`)
    concatIn.push(`[cv${i}]`)
    if (withAudio) {
      const aIn = n > 1 ? `sa${i}` : '0:a'
      const chain = ['atrim=start=' + sec(s.start) + ':end=' + sec(s.end), 'asetpts=PTS-STARTPTS', ...atempoChain(s.speed), 'asetpts=PTS-STARTPTS']
      parts.push(`[${aIn}]${chain.join(',')}[ca${i}]`)
      concatIn.push(`[ca${i}]`)
    }
  })
  parts.push(`${concatIn.join('')}concat=n=${n}:v=1:a=${withAudio ? 1 : 0}[cvo]${withAudio ? '[cao]' : ''}`)

  // 3. output-time fades, fps, scale
  const vf: string[] = []
  const fadeIn = clamp(project.fadeInMs, 0, outDur)
  const fadeOut = clamp(project.fadeOutMs, 0, outDur)
  if (fadeIn > 0) vf.push(`fade=t=in:st=0:d=${sec(fadeIn)}`)
  if (fadeOut > 0) vf.push(`fade=t=out:st=${sec(outDur - fadeOut)}:d=${sec(fadeOut)}`)
  if (opts.fps > 0) vf.push(`fps=${num(opts.fps)}`)
  if (opts.height && opts.height > 0) {
    vf.push(`scale=-2:${Math.max(2, even(Math.round(opts.height)))}:flags=lanczos`)
  } else if (opts.format !== 'gif' && (W % 2 === 1 || H % 2 === 1)) {
    vf.push('scale=trunc(iw/2)*2:trunc(ih/2)*2')
  }
  if (opts.format === 'gif') {
    vf.push('split[ga][gb]')
    parts.push(`[cvo]${vf.join(',')};[ga]palettegen=stats_mode=diff[gp];[gb][gp]paletteuse=dither=bayer:bayer_scale=4[vout]`)
  } else {
    parts.push(`[cvo]${vf.length > 0 ? vf.join(',') : 'null'}[vout]`)
  }
  if (withAudio) {
    const af: string[] = []
    if (fadeIn > 0) af.push(`afade=t=in:st=0:d=${sec(fadeIn)}`)
    if (fadeOut > 0) af.push(`afade=t=out:st=${sec(outDur - fadeOut)}:d=${sec(fadeOut)}`)
    parts.push(`[cao]${af.length > 0 ? af.join(',') : 'anull'}[aout]`)
  }

  const args: string[] = ['-i', project.sourcePath]
  for (const t of textInputs) args.push('-i', t.path)
  args.push('-filter_complex', parts.join(';'), '-map', '[vout]')
  if (withAudio) args.push('-map', '[aout]')
  else args.push('-an')

  const crf = String(Math.round(opts.quality))
  if (opts.format === 'mp4') {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', crf, '-pix_fmt', 'yuv420p', '-movflags', '+faststart')
    if (withAudio) args.push('-c:a', 'aac', '-b:a', '160k')
  } else if (opts.format === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-crf', crf, '-b:v', '0', '-row-mt', '1', '-pix_fmt', 'yuv420p')
    if (withAudio) args.push('-c:a', 'libopus', '-b:a', '128k')
  } else {
    args.push('-loop', '0')
  }
  args.push(opts.outputPath)
  return args
}
