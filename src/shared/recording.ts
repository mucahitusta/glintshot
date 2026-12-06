// Pure helpers for the screen recorder: crop math, ffmpeg arguments, HUD placement.
import type { Rect, WebcamSettings } from './types'

export interface Size { width: number; height: number }
export interface CropBox { x: number; y: number; width: number; height: number }

const even = (n: number): number => Math.floor(n / 2) * 2

/**
 * Compute the ffmpeg crop box (even integers, clamped inside the captured frame).
 * `display` is the display size in DIP; `streamSize` the real captured frame size in pixels. The ratio between the two
 * is used so that streams that are not exactly DIP x scaleFactor (downscaled captures, rounding) still crop correctly.
 */
export function computeCrop(
  region: Rect | undefined,
  display: Size & { scaleFactor?: number },
  streamSize?: Size
): CropBox {
  const scale = display.scaleFactor && display.scaleFactor > 0 ? display.scaleFactor : 1
  const frame: Size = {
    width: Math.max(2, Math.round(streamSize?.width ?? display.width * scale)),
    height: Math.max(2, Math.round(streamSize?.height ?? display.height * scale))
  }
  if (!region) return { x: 0, y: 0, width: even(frame.width), height: even(frame.height) }
  const sx = display.width > 0 ? frame.width / display.width : scale
  const sy = display.height > 0 ? frame.height / display.height : scale
  const maxX = Math.max(0, even(frame.width) - 2)
  const maxY = Math.max(0, even(frame.height) - 2)
  const x = Math.min(maxX, even(Math.max(0, Math.round(region.x * sx))))
  const y = Math.min(maxY, even(Math.max(0, Math.round(region.y * sy))))
  const right = Math.min(frame.width, Math.round((region.x + region.width) * sx))
  const bottom = Math.min(frame.height, Math.round((region.y + region.height) * sy))
  return {
    x,
    y,
    width: Math.max(2, even(Math.min(right, frame.width) - x)),
    height: Math.max(2, even(Math.min(bottom, frame.height) - y))
  }
}

export interface TranscodeOptions {
  input: string
  output: string
  format: 'mp4' | 'gif'
  crop: CropBox
  fps: number
  /** x264 CRF, 0..51 */
  quality: number
  hasAudio: boolean
}

export const GIF_MAX_WIDTH = 1280
export const GIF_MAX_FPS = 15

/** Arguments for `runFfmpeg` (it already adds -y, -hide_banner and progress flags). */
export function buildTranscodeArgs(o: TranscodeOptions): string[] {
  const { x, y, width, height } = o.crop
  const crop = `crop=${width}:${height}:${x}:${y}`
  if (o.format === 'gif') {
    const fps = Math.max(1, Math.min(GIF_MAX_FPS, Math.round(o.fps)))
    const vf =
      `${crop},fps=${fps},scale='min(${GIF_MAX_WIDTH}\\,iw)':-1:flags=lanczos,split[s0][s1];` +
      '[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5'
    return ['-i', o.input, '-an', '-vf', vf, '-loop', '0', o.output]
  }
  const crf = Math.max(0, Math.min(51, Math.round(o.quality)))
  const fps = Math.max(1, Math.round(o.fps))
  return [
    '-i', o.input,
    '-vf', `${crop},fps=${fps}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    ...(o.hasAudio ? ['-c:a', 'aac', '-b:a', '160k'] : ['-an']),
    o.output
  ]
}

/** MediaRecorder bitrate: 12 Mbps at 1080p scaled by pixel count, clamped to 4..40 Mbps. */
export function videoBitrate(width: number, height: number): number {
  const px = Math.max(1, width * height)
  return Math.round(Math.min(40_000_000, Math.max(4_000_000, (12_000_000 * px) / (1920 * 1080))))
}

export const HUD_SIZE: Size = { width: 300, height: 52 }

const intersects = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/**
 * Position of the HUD (screen DIP): bottom-centre of the display, or top-centre when the recorded region
 * would cover the bottom spot.
 */
export function hudPosition(displayBounds: Rect, region?: Rect, size: Size = HUD_SIZE, margin = 40): { x: number; y: number } {
  const x = Math.round(displayBounds.x + (displayBounds.width - size.width) / 2)
  const bottomY = Math.round(displayBounds.y + displayBounds.height - size.height - margin)
  const topY = Math.round(displayBounds.y + margin / 2)
  if (!region) return { x, y: bottomY }
  const abs: Rect = { x: displayBounds.x + region.x, y: displayBounds.y + region.y, width: region.width, height: region.height }
  const pad = 12
  const slot: Rect = { x: x - pad, y: bottomY - pad, width: size.width + pad * 2, height: size.height + pad * 2 }
  return { x, y: intersects(abs, slot) ? topY : bottomY }
}

/** m:ss, or h:mm:ss from one hour. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

// ---------------------------------------------------------------- cursor track

/** One cursor sample. `t` is ms on the final video's timeline (pauses removed); x/y are 0..1 inside the recorded area. */
export interface CursorSample { t: number; x: number; y: number; inside: boolean }

/** Contents of `<recording>.cursor.json`. */
export interface CursorTrack {
  version: 1
  /** Recorded output size in pixels */
  width: number
  height: number
  /** Recorded area in screen DIP (region crop or full display bounds) */
  area: Rect
  samples: CursorSample[]
}

/** Raw cursor sample in absolute screen DIP, as collected by the main process. */
export interface RawCursorSample { t: number; x: number; y: number }

export const CURSOR_SAMPLE_MS = 16
/** A repeated (unchanged) position is still written at most this often, so consumers know the cursor rested there. */
export const CURSOR_KEEPALIVE_MS = 500

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n)

/**
 * Append a raw sample unless it repeats the previous position less than CURSOR_KEEPALIVE_MS after the last written
 * sample. Mutates and returns `samples`.
 */
export function pushCursorSample(samples: RawCursorSample[], sample: RawCursorSample): RawCursorSample[] {
  const last = samples[samples.length - 1]
  if (last && last.x === sample.x && last.y === sample.y && sample.t - last.t < CURSOR_KEEPALIVE_MS) return samples
  if (last && sample.t < last.t) return samples
  samples.push(sample)
  return samples
}

/** Build the sidecar track: normalise raw DIP points against `area`, clamping and flagging points outside it. */
export function buildCursorTrack(raw: readonly RawCursorSample[], area: Rect, output: Size): CursorTrack {
  const w = area.width > 0 ? area.width : 1
  const h = area.height > 0 ? area.height : 1
  const samples = raw.map((p): CursorSample => {
    const nx = (p.x - area.x) / w
    const ny = (p.y - area.y) / h
    const inside = nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1
    return { t: Math.max(0, Math.round(p.t)), x: round4(clamp01(nx)), y: round4(clamp01(ny)), inside }
  })
  return {
    version: 1,
    width: Math.max(0, Math.round(output.width)),
    height: Math.max(0, Math.round(output.height)),
    area: { x: area.x, y: area.y, width: area.width, height: area.height },
    samples
  }
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Validate a parsed `.cursor.json` and return it typed. Throws an Error describing the first problem found. */
export function parseCursorTrack(json: unknown): CursorTrack {
  if (!isObj(json)) throw new Error('Cursor track: not an object')
  if (json.version !== 1) throw new Error(`Cursor track: unsupported version ${String(json.version)}`)
  const { width, height, area, samples } = json
  if (!isNum(width) || width < 0 || !isNum(height) || height < 0) throw new Error('Cursor track: invalid width/height')
  if (!isObj(area) || !isNum(area.x) || !isNum(area.y) || !isNum(area.width) || !isNum(area.height) || area.width <= 0 || area.height <= 0) {
    throw new Error('Cursor track: invalid area')
  }
  if (!Array.isArray(samples)) throw new Error('Cursor track: samples must be an array')
  let prevT = -Infinity
  const out: CursorSample[] = samples.map((s: unknown, i) => {
    if (!isObj(s) || !isNum(s.t) || !isNum(s.x) || !isNum(s.y) || typeof s.inside !== 'boolean') {
      throw new Error(`Cursor track: invalid sample at index ${i}`)
    }
    if (s.t < 0 || s.t < prevT) throw new Error(`Cursor track: sample times must be non-negative and ascending (index ${i})`)
    if (s.x < 0 || s.x > 1 || s.y < 0 || s.y > 1) throw new Error(`Cursor track: sample out of 0..1 range at index ${i}`)
    prevT = s.t
    return { t: s.t, x: s.x, y: s.y, inside: s.inside }
  })
  return {
    version: 1,
    width,
    height,
    area: { x: area.x, y: area.y, width: area.width, height: area.height },
    samples: out
  }
}

// ---------------------------------------------------------------- sidecar files / webcam

/** Sidecar paths next to a recording: `<dir>/<name>.cursor.json`, `<dir>/<name>.webcam.<ext>`. */
export function sidecarPath(outputPath: string, suffix: string): string {
  const slash = Math.max(outputPath.lastIndexOf('/'), outputPath.lastIndexOf('\\'))
  const dot = outputPath.lastIndexOf('.')
  const stem = dot > slash + 1 ? outputPath.slice(0, dot) : outputPath
  return `${stem}.${suffix}`
}

/** Settings files written before the webcam option existed (or hand-edited ones) may lack or mangle it. */
export function normalizeWebcam(v: unknown): WebcamSettings {
  if (!isObj(v)) return { enabled: false, deviceId: null }
  return { enabled: v.enabled === true, deviceId: typeof v.deviceId === 'string' && v.deviceId ? v.deviceId : null }
}

/**
 * The hidden recorder window hands the finished webcam file to main as a download of a blob URL with this name
 * (main intercepts it with `will-download`); a camera failure is reported as a download of a `data:text/plain,<message>`
 * URL named WEBCAM_ERROR_DOWNLOAD_NAME.
 */
export const WEBCAM_DOWNLOAD_NAME = 'glintshot-webcam.webm'
export const WEBCAM_ERROR_DOWNLOAD_NAME = 'glintshot-webcam-error.txt'

export const WEBCAM_SIZE: Size = { width: 1280, height: 720 }
export const WEBCAM_BITRATE = 2_500_000

/** ffmpeg arguments to turn the webcam webm into an H.264 mp4 (no audio). */
export function buildWebcamTranscodeArgs(input: string, output: string, quality: number): string[] {
  const crf = Math.max(0, Math.min(51, Math.round(quality)))
  return [
    '-i', input, '-an',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    output
  ]
}
