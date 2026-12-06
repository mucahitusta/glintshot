// Canvas rendering shared by the live preview and the export's text overlay PNGs.
import type { TextOverlay, VideoProject } from '@shared/video/project'
import { blurParams, blurSigma, fadeAlpha, zoomTransformAt, type ZoomTransform } from '@shared/video/timeline'

export const FONT_FAMILY = 'Inter, "Segoe UI", -apple-system, Roboto, sans-serif'
const LINE_HEIGHT = 1.3

const fontFor = (px: number): string => `600 ${px}px ${FONT_FAMILY}`

export interface TextBox { x: number; y: number; w: number; h: number; px: number; lines: string[]; lineH: number; padX: number; padY: number }

/** Layout of a text overlay on a W x H frame (pixels). */
export function layoutText(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, t: TextOverlay, W: number, H: number): TextBox {
  const px = Math.max(1, (t.fontSize * H) / 1080)
  ctx.font = fontFor(px)
  const lines = (t.text.length > 0 ? t.text : ' ').split('\n')
  const lineH = px * LINE_HEIGHT
  let tw = 0
  for (const l of lines) tw = Math.max(tw, ctx.measureText(l).width)
  const padX = t.background ? px * 0.5 : 0
  const padY = t.background ? px * 0.3 : 0
  return { x: t.x * W, y: t.y * H, w: tw + padX * 2, h: lines.length * lineH + padY * 2, px, lines, lineH, padX, padY }
}

/** Draw one text overlay (top-left anchored at t.x/t.y). Used for the preview and the exported PNGs. */
export function drawTextOverlay(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, t: TextOverlay, W: number, H: number): void {
  if (!t.text.trim()) return
  const b = layoutText(ctx, t, W, H)
  ctx.save()
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  if (t.background) {
    ctx.fillStyle = t.background
    ctx.beginPath()
    ctx.roundRect(b.x, b.y, b.w, b.h, b.px * 0.3)
    ctx.fill()
  } else {
    ctx.shadowColor = 'rgba(0,0,0,0.55)'
    ctx.shadowBlur = b.px * 0.15
    ctx.shadowOffsetY = b.px * 0.04
  }
  ctx.fillStyle = t.color
  b.lines.forEach((l, i) => ctx.fillText(l, b.x + b.padX, b.y + b.padY + i * b.lineH + (b.lineH - b.px) / 2))
  ctx.restore()
}

let measureCtx: CanvasRenderingContext2D | null = null
/** Normalized (0..1) bounding box of a text overlay, for hit boxes on the viewer. */
export function textBoundsNorm(t: TextOverlay, project: Pick<VideoProject, 'width' | 'height'>): { x: number; y: number; width: number; height: number } {
  measureCtx ??= document.createElement('canvas').getContext('2d')
  const W = project.width
  const H = project.height
  if (!measureCtx) return { x: t.x, y: t.y, width: 0.2, height: 0.08 }
  const b = layoutText(measureCtx, t, W, H)
  return { x: t.x, y: t.y, width: b.w / W, height: b.h / H }
}

/** Render a transparent, full-frame (source resolution) PNG data URL for a text overlay. */
export async function renderTextPng(t: TextOverlay, W: number, H: number): Promise<string> {
  await document.fonts.load(fontFor(32)).catch(() => undefined)
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D unavailable')
  drawTextOverlay(ctx, t, W, H)
  const url = c.toDataURL('image/png')
  c.width = 0
  c.height = 0
  return url
}

let scratch: HTMLCanvasElement | null = null

export interface FrameInput {
  video: HTMLVideoElement
  project: VideoProject
  srcMs: number
  outMs: number
  outDurMs: number
  /** Apply the animated zoom (off while editing a zoom/blur rect so overlays map 1:1). */
  zoom: boolean
}

/** Composite the current video frame with all effects onto `ctx` (canvas of cw x ch device pixels). */
export function drawFrame(ctx: CanvasRenderingContext2D, cw: number, ch: number, f: FrameInput): ZoomTransform {
  const { video, project, srcMs } = f
  const W = Math.max(2, Math.round(project.width))
  const H = Math.max(2, Math.round(project.height))
  const identity: ZoomTransform = { zoom: 1, active: false, scaledW: W, scaledH: H, cropX: 0, cropY: 0, sx: 0, sy: 0, sw: W, sh: H }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, cw, ch)
  const tr = f.zoom ? zoomTransformAt(project.zooms, srcMs, W, H) : identity
  if (video.readyState < 2 || !video.videoWidth) { ctx.restore(); return tr }

  const k = video.videoWidth / W // source px -> video px (1 unless the probe differs)
  const ax = cw / tr.sw
  const ay = ch / tr.sh
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  const drawBase = (): void => {
    ctx.drawImage(video, tr.sx * k, tr.sy * k, tr.sw * k, tr.sh * k, 0, 0, cw, ch)
  }
  drawBase()

  for (const b of project.blurs) {
    if (b.end <= b.start || srcMs < b.start || srcMs > b.end) continue
    const bp = blurParams(b, W, H)
    const dx = (bp.rect.x - tr.sx) * ax
    const dy = (bp.rect.y - tr.sy) * ay
    const dw = bp.rect.w * ax
    const dh = bp.rect.h * ay
    if (dx > cw || dy > ch || dx + dw < 0 || dy + dh < 0) continue
    if (bp.kind === 'blur') {
      ctx.save()
      ctx.beginPath()
      ctx.rect(dx, dy, dw, dh)
      ctx.clip()
      ctx.filter = `blur(${Math.max(0.5, blurSigma(bp.radius) * ax)}px)`
      drawBase()
      ctx.restore()
    } else {
      const pw = Math.max(1, Math.ceil(bp.rect.w / bp.block))
      const ph = Math.max(1, Math.ceil(bp.rect.h / bp.block))
      scratch ??= document.createElement('canvas')
      scratch.width = pw
      scratch.height = ph
      const sctx = scratch.getContext('2d')
      if (!sctx) continue
      sctx.imageSmoothingEnabled = true
      sctx.drawImage(video, bp.rect.x * k, bp.rect.y * k, bp.rect.w * k, bp.rect.h * k, 0, 0, pw, ph)
      ctx.save()
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(scratch, 0, 0, pw, ph, dx, dy, dw, dh)
      ctx.restore()
    }
  }

  for (const t of project.texts) {
    if (t.end <= t.start || srcMs < t.start || srcMs > t.end) continue
    drawTextOverlay(ctx, t, cw, ch)
  }

  const a = fadeAlpha(f.outMs, f.outDurMs, project.fadeInMs, project.fadeOutMs)
  if (a > 0) {
    ctx.fillStyle = `rgba(0,0,0,${a})`
    ctx.fillRect(0, 0, cw, ch)
  }
  ctx.restore()
  return tr
}
