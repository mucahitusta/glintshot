// Pure helpers for the screen recorder: crop math, ffmpeg arguments, HUD placement.
import type { Rect } from './types'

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
