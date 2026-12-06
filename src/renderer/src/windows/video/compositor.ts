// Pure frame drawing shared by the preview and the export: background, the video group (frame box + camera), overlay
// layers, region effects and subtitles. All sizes come from the RenderFrame; `scale` maps composition px to canvas
// px. The function draws in the context's current transform (the export uses it to letterbox) and allocates only
// what canvas APIs require (gradients, filter strings); scratch canvases are reused.
import { containSize, frameBox, pxAt } from '@shared/comp/geometry'
import { transitionStyle, type ImageLayer, type RegionLayer, type RenderFrame, type RenderLayer, type ShapeLayer, type TextLayer, type TransitionStyle, type VideoLayer } from '@shared/comp/evaluate'
import type { EffectKind, Rect, TextStyle } from '@shared/comp/types'

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Something drawable with its intrinsic size in px. */
export interface DrawableSource {
  source: CanvasImageSource
  width: number
  height: number
  /**
   * Set for export decoder frames, which are already cropped to the clip crop and scaled: the whole source is drawn
   * (the crop is not applied again), stretched to the size fitted from `size` (the cropped media size in px).
   */
  precropped?: { width: number; height: number }
}

/** Source rect to read and the media size to fit, honouring pre-cropped sources. */
function sourceRect(src: DrawableSource, crop: Rect): { sx: number; sy: number; sw: number; sh: number; fw: number; fh: number } {
  if (src.precropped) {
    return { sx: 0, sy: 0, sw: src.width, sh: src.height, fw: Math.max(1, src.precropped.width), fh: Math.max(1, src.precropped.height) }
  }
  const sw = Math.max(1, crop.width * src.width)
  const sh = Math.max(1, crop.height * src.height)
  return { sx: crop.x * src.width, sy: crop.y * src.height, sw, sh, fw: sw, fh: sh }
}

/** Resolves media for a frame: preview uses <video>/<img> elements, the export decoded frames and bitmaps. */
export interface FrameSources {
  /** media of a video/image layer; null when not ready (the layer is skipped) */
  layer: (layer: VideoLayer | ImageLayer) => DrawableSource | null
  /** the background image file (background.kind === 'image') */
  backgroundImage: (path: string) => DrawableSource | null
}

export interface DrawOptions {
  /** canvas px per composition px */
  scale: number
}

/** A pixel box (x/y = top-left). */
export interface Box { x: number; y: number; w: number; h: number }

const DEG = Math.PI / 180
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const NO_TRANSITION: TransitionStyle = { dx: 0, dy: 0, scale: 1, opacity: 1, blur: 0, reveal: null, dip: null }

/* ------------------------------------------------------------------ scratch canvases */

class Scratch {
  private canvas: OffscreenCanvas | null = null
  private context: OffscreenCanvasRenderingContext2D | null = null
  /** A cleared context whose canvas is at least w x h (grow-only). */
  get(w: number, h: number): OffscreenCanvasRenderingContext2D | null {
    const cw = Math.max(1, Math.ceil(w))
    const ch = Math.max(1, Math.ceil(h))
    if (!this.canvas || this.canvas.width < cw || this.canvas.height < ch) {
      this.canvas = new OffscreenCanvas(Math.max(cw, this.canvas?.width ?? 0), Math.max(ch, this.canvas?.height ?? 0))
      this.context = this.canvas.getContext('2d')
    }
    const c = this.context
    if (!c) return null
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.globalAlpha = 1
    c.filter = 'none'
    c.imageSmoothingEnabled = true
    c.clearRect(0, 0, cw, ch)
    return c
  }
}
const scratchA = new Scratch()
const scratchB = new Scratch()

/* ------------------------------------------------------------------ text layout (cached) */

export interface TextBlock {
  font: string
  /** letter spacing px */
  spacing: number
  fontPx: number
  lineH: number
  lines: string[]
  /** widest line */
  width: number
  height: number
}

const TEXT_CACHE_MAX = 400
const textCache = new Map<string, TextBlock>()
let measureCtx: OffscreenCanvasRenderingContext2D | null = null

if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener('loadingdone', () => textCache.clear())
}

function measurer(): OffscreenCanvasRenderingContext2D | null {
  if (!measureCtx) measureCtx = new OffscreenCanvas(4, 4).getContext('2d')
  return measureCtx
}

export function fontString(style: Pick<TextStyle, 'italic' | 'fontWeight' | 'fontFamily'>, px: number): string {
  const fam = style.fontFamily.replace(/"/g, '')
  return `${style.italic ? 'italic ' : ''}${style.fontWeight} ${px.toFixed(2)}px "${fam}", "Inter", sans-serif`
}

function wrapLines(m: OffscreenCanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = []
  const width = (s: string): number => m.measureText(s).width
  const pushLong = (word: string): string => {
    // break a word wider than the line into pieces; returns the remainder
    let piece = ''
    for (const ch of Array.from(word)) {
      if (piece && width(piece + ch) > maxW) { out.push(piece); piece = ch } else piece += ch
    }
    return piece
  }
  for (const para of text.split('\n')) {
    const words = para.split(' ')
    let line = ''
    for (const word of words) {
      const cand = line ? `${line} ${word}` : word
      if (width(cand) <= maxW) { line = cand; continue }
      if (line) out.push(line)
      line = width(word) > maxW ? pushLong(word) : word
    }
    out.push(line)
  }
  return out
}

/** Lines and size of `text` in `style` on a canvas `H` px tall, wrapped at `wrapPx` (unscaled layout). */
export function layoutText(text: string, style: TextStyle, H: number, wrapPx: number): TextBlock {
  const fontPx = pxAt(style.fontSize, H)
  const spacing = pxAt(style.letterSpacing, H)
  const font = fontString(style, fontPx)
  const key = `${font}|${spacing.toFixed(2)}|${Math.round(wrapPx)}|${style.lineHeight}|${text}`
  const hit = textCache.get(key)
  if (hit) return hit
  const lineH = fontPx * style.lineHeight
  const m = measurer()
  let lines: string[] = text.split('\n')
  let width = 0
  if (m) {
    m.font = font
    m.letterSpacing = `${spacing}px`
    lines = wrapLines(m, text, Math.max(fontPx, wrapPx))
    for (const l of lines) width = Math.max(width, m.measureText(l).width)
  }
  const block: TextBlock = { font, spacing, fontPx, lineH, lines, width, height: lines.length * lineH }
  if (textCache.size >= TEXT_CACHE_MAX) textCache.clear()
  textCache.set(key, block)
  return block
}

/** Left edge of a text block relative to its anchor (layer x is the left edge / center / right edge). */
const blockLeft = (align: TextStyle['align'], width: number): number => (align === 'left' ? 0 : align === 'center' ? -width / 2 : -width)

/** Outer box of a text block (including its background padding) relative to the anchor. */
function textOuter(block: TextBlock, style: TextStyle, H: number): Box {
  const pad = style.background ? pxAt(style.backgroundPadding, H) : 0
  return { x: blockLeft(style.align, block.width) - pad, y: -block.height / 2 - pad, w: block.width + 2 * pad, h: block.height + 2 * pad }
}

interface TextPaint { color: string; background: string | null; stroke: string | null; shadow: boolean }

/** Draw a laid-out block with the anchor at the origin of the current transform. `k` = current scale (for shadows). */
function paintText(ctx: Ctx2D, block: TextBlock, style: TextStyle, H: number, k: number, p: TextPaint): void {
  const left = blockLeft(style.align, block.width)
  const top = -block.height / 2
  if (p.background) {
    const pad = pxAt(style.backgroundPadding, H)
    ctx.fillStyle = p.background
    ctx.beginPath()
    ctx.roundRect(left - pad, top - pad, block.width + 2 * pad, block.height + 2 * pad, pxAt(style.backgroundRadius, H))
    ctx.fill()
  }
  ctx.font = block.font
  ctx.letterSpacing = `${block.spacing}px`
  ctx.textBaseline = 'middle'
  ctx.textAlign = style.align
  const x = style.align === 'left' ? left : style.align === 'center' ? 0 : left + block.width
  const sh = p.shadow ? style.shadow : null
  const setShadow = (on: boolean): void => {
    if (on && sh) {
      ctx.shadowColor = sh.color
      ctx.shadowBlur = pxAt(sh.blur, H) * k
      ctx.shadowOffsetX = pxAt(sh.x, H) * k
      ctx.shadowOffsetY = pxAt(sh.y, H) * k
    } else {
      ctx.shadowColor = 'transparent'
    }
  }
  const sw = pxAt(style.strokeWidth, H)
  if (p.stroke && sw > 0) {
    setShadow(true)
    ctx.strokeStyle = p.stroke
    ctx.lineWidth = sw * 2
    ctx.lineJoin = 'round'
    for (let i = 0; i < block.lines.length; i++) ctx.strokeText(block.lines[i], x, top + block.lineH * (i + 0.5))
    setShadow(false)
  } else {
    setShadow(true)
  }
  ctx.fillStyle = p.color
  for (let i = 0; i < block.lines.length; i++) ctx.fillText(block.lines[i], x, top + block.lineH * (i + 0.5))
  setShadow(false)
}

/* ------------------------------------------------------------------ geometry */

/** The pixel box a layer group is laid out in: the frame box for 'video', the whole canvas for 'overlay'. */
export function groupBox(frame: Pick<RenderFrame, 'width' | 'height' | 'frame'>, group: 'video' | 'overlay', W: number, H: number): Box {
  if (group === 'overlay') return { x: 0, y: 0, w: W, h: H }
  const r = frameBox(frame)
  return { x: r.x * W, y: r.y * H, w: r.width * W, h: r.height * H }
}

/** A layer's box in canvas px, rotated by `rotation` degrees around its center. */
export interface LayerBox { cx: number; cy: number; w: number; h: number; rotation: number }

/**
 * Where a layer appears on a canvas of W x H px (after the camera for the video group), ignoring transitions.
 * `mediaSize` is the intrinsic size of video/image media. Null for layers without a visible box.
 */
export function layerBox(frame: RenderFrame, layer: RenderLayer, W: number, H: number, mediaSize: { width: number; height: number } | null): LayerBox | null {
  const gb = groupBox(frame, layer.group, W, H)
  let box: LayerBox
  if (layer.kind === 'region') {
    box = { cx: (layer.rect.x + layer.rect.width / 2) * W, cy: (layer.rect.y + layer.rect.height / 2) * H, w: layer.rect.width * W, h: layer.rect.height * H, rotation: 0 }
  } else if (layer.kind === 'video' || layer.kind === 'image') {
    if (!mediaSize) return null
    const fit = containSize(mediaSize.width * layer.crop.width, mediaSize.height * layer.crop.height, gb.w, gb.h)
    box = { cx: gb.x + layer.x * gb.w, cy: gb.y + layer.y * gb.h, w: fit.width * gb.w * layer.scale, h: fit.height * gb.h * layer.scale, rotation: layer.rotation }
  } else if (layer.kind === 'shape') {
    box = {
      cx: gb.x + layer.x * gb.w, cy: gb.y + layer.y * gb.h,
      w: Math.abs(layer.width * gb.w * layer.scale), h: Math.abs(layer.height * gb.h * layer.scale), rotation: layer.rotation
    }
  } else {
    const block = layoutText(layer.text || ' ', layer.style, H, layer.style.maxWidth * W)
    const o = textOuter(block, layer.style, H)
    const s = layer.scale
    const ox = (o.x + o.w / 2) * s
    const oy = (o.y + o.h / 2) * s
    const r = layer.rotation * DEG
    const ax = gb.x + layer.x * gb.w
    const ay = gb.y + layer.y * gb.h
    box = { cx: ax + ox * Math.cos(r) - oy * Math.sin(r), cy: ay + ox * Math.sin(r) + oy * Math.cos(r), w: o.w * s, h: o.h * s, rotation: layer.rotation }
  }
  if (layer.group === 'video') {
    const c = frame.camera
    box = { ...box, cx: (box.cx - c.x * W) * c.scale + W / 2, cy: (box.cy - c.y * H) * c.scale + H / 2, w: box.w * c.scale, h: box.h * c.scale }
  }
  return box
}

/* ------------------------------------------------------------------ effects */

function filterFor(effects: readonly { kind: EffectKind; amount: number }[], extraBlur: number, H: number): string {
  let f = ''
  let blur = extraBlur
  for (const e of effects) {
    switch (e.kind) {
      case 'blur': blur += e.amount; break
      case 'brightness': f += ` brightness(${clamp(1 + e.amount, 0, 2)})`; break
      case 'contrast': f += ` contrast(${e.amount})`; break
      case 'saturation': f += ` saturate(${e.amount})`; break
      case 'hue': f += ` hue-rotate(${e.amount}deg)`; break
      case 'grayscale': f += ` grayscale(${e.amount})`; break
      case 'sepia': f += ` sepia(${e.amount})`; break
      case 'invert': f += ` invert(${e.amount})`; break
      default: break
    }
  }
  if (blur > 0.05) f = ` blur(${pxAt(blur, H).toFixed(2)}px)${f}`
  return f ? f.trim() : 'none'
}

const effectAmount = (effects: readonly { kind: EffectKind; amount: number }[], kind: EffectKind): number => {
  let v = 0
  for (const e of effects) if (e.kind === kind) v = e.amount
  return v
}

function vignette(ctx: Ctx2D, w: number, h: number, amount: number): void {
  const g = ctx.createRadialGradient(0, 0, Math.min(w, h) * 0.3, 0, 0, Math.hypot(w, h) / 2)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(1, `rgba(0,0,0,${clamp(amount, 0, 1)})`)
  ctx.fillStyle = g
  ctx.fillRect(-w / 2, -h / 2, w, h)
}

/** Clip to the visible part of a layer box (wipe transitions), in the layer's local coordinates. */
function clipReveal(ctx: Ctx2D, reveal: Rect | null, x: number, y: number, w: number, h: number): void {
  if (!reveal) return
  ctx.beginPath()
  ctx.rect(x + reveal.x * w, y + reveal.y * h, reveal.width * w, reveal.height * h)
  ctx.clip()
}

/* ------------------------------------------------------------------ layers */

function drawMedia(ctx: Ctx2D, layer: VideoLayer | ImageLayer, src: DrawableSource, gb: Box, ts: TransitionStyle, alpha: number, H: number): void {
  const { sx, sy, sw, sh, fw, fh } = sourceRect(src, layer.crop)
  const fit = containSize(fw, fh, gb.w, gb.h)
  const s = layer.scale * ts.scale
  const w = fit.width * gb.w * s
  const h = fit.height * gb.h * s
  if (w < 0.5 || h < 0.5) return
  ctx.save()
  ctx.translate(gb.x + (layer.x + ts.dx) * gb.w, gb.y + (layer.y + ts.dy) * gb.h)
  if (layer.rotation) ctx.rotate(layer.rotation * DEG)
  ctx.globalAlpha = alpha
  clipReveal(ctx, ts.reveal, -w / 2, -h / 2, w, h)
  const radius = pxAt(layer.cornerRadius, H) * s
  if (radius > 0.5) {
    ctx.beginPath()
    ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(radius, w / 2, h / 2))
    ctx.clip()
  }
  ctx.filter = filterFor(layer.effects, ts.blur, H)
  const block = pxAt(effectAmount(layer.effects, 'pixelate'), H)
  const small = block >= 2 ? scratchA.get(w / block, h / block) : null
  if (small) {
    const pw = Math.max(1, Math.ceil(w / block))
    const ph = Math.max(1, Math.ceil(h / block))
    small.drawImage(src.source, sx, sy, sw, sh, 0, 0, pw, ph)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(small.canvas, 0, 0, pw, ph, -w / 2, -h / 2, w, h)
    ctx.imageSmoothingEnabled = true
  } else {
    ctx.drawImage(src.source, sx, sy, sw, sh, -w / 2, -h / 2, w, h)
  }
  ctx.filter = 'none'
  const vig = effectAmount(layer.effects, 'vignette')
  if (vig > 0) vignette(ctx, w, h, vig)
  if (ts.dip && ts.dip.alpha > 0) {
    ctx.globalAlpha = alpha * ts.dip.alpha
    ctx.fillStyle = ts.dip.color
    ctx.fillRect(-w / 2, -h / 2, w, h)
  }
  ctx.restore()
}

function drawText(ctx: Ctx2D, layer: TextLayer, gb: Box, ts: TransitionStyle, alpha: number, W: number, H: number): void {
  if (!layer.text) return
  const st = layer.style
  const block = layoutText(layer.text, st, H, st.maxWidth * W)
  const s = layer.scale * ts.scale
  if (s <= 0.001) return
  const o = textOuter(block, st, H)
  ctx.save()
  ctx.translate(gb.x + (layer.x + ts.dx) * gb.w, gb.y + (layer.y + ts.dy) * gb.h)
  if (layer.rotation) ctx.rotate(layer.rotation * DEG)
  ctx.scale(s, s)
  ctx.globalAlpha = alpha
  if (layer.anim.kind === 'wipe' && layer.anim.reveal < 1) {
    ctx.beginPath()
    ctx.rect(o.x, o.y - o.h, o.w * clamp(layer.anim.reveal, 0, 1), o.h * 3)
    ctx.clip()
  }
  clipReveal(ctx, ts.reveal, o.x, o.y, o.w, o.h)
  ctx.filter = filterFor(layer.effects, ts.blur, H)
  paintText(ctx, block, st, H, s, { color: st.color, background: st.background, stroke: st.stroke, shadow: true })
  ctx.filter = 'none'
  if (ts.dip && ts.dip.alpha > 0) {
    ctx.globalAlpha = alpha * ts.dip.alpha
    const c = ts.dip.color
    paintText(ctx, block, st, H, s, { color: c, background: st.background ? c : null, stroke: st.stroke ? c : null, shadow: false })
  }
  ctx.restore()
}

function pathShape(ctx: Ctx2D, layer: ShapeLayer, w: number, h: number, H: number, s: number): void {
  ctx.beginPath()
  if (layer.shape === 'rect') {
    const aw = Math.abs(w)
    const ah = Math.abs(h)
    ctx.roundRect(-aw / 2, -ah / 2, aw, ah, Math.min(pxAt(layer.radius, H) * s, aw / 2, ah / 2))
  } else {
    ctx.ellipse(0, 0, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2)
  }
}

function paintShape(ctx: Ctx2D, layer: ShapeLayer, w: number, h: number, H: number, s: number, fill: string | null, stroke: string | null): void {
  const lw = pxAt(layer.strokeWidth, H) * s
  if (layer.shape === 'line' || layer.shape === 'arrow') {
    const color = stroke ?? fill
    const len = Math.hypot(w, h)
    if (!color || len < 1) return
    const width = Math.max(1, lw)
    const ux = w / len
    const uy = h / len
    let endX = w / 2
    let endY = h / 2
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (layer.shape === 'arrow') {
      const headLen = Math.min(len * 0.45, Math.max(width * 3.2, pxAt(16, H) * s))
      const headW = headLen * 0.95
      const bx = w / 2 - ux * headLen
      const by = h / 2 - uy * headLen
      ctx.lineWidth = Math.max(1, width * 0.5)
      ctx.beginPath()
      ctx.moveTo(w / 2, h / 2)
      ctx.lineTo(bx - uy * headW / 2, by + ux * headW / 2)
      ctx.lineTo(bx + uy * headW / 2, by - ux * headW / 2)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      endX = bx + ux * Math.min(headLen * 0.3, width)
      endY = by + uy * Math.min(headLen * 0.3, width)
    }
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(-w / 2, -h / 2)
    ctx.lineTo(endX, endY)
    ctx.stroke()
    return
  }
  pathShape(ctx, layer, w, h, H, s)
  if (fill) { ctx.fillStyle = fill; ctx.fill() }
  if (stroke && lw > 0) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke() }
}

function drawShape(ctx: Ctx2D, layer: ShapeLayer, gb: Box, ts: TransitionStyle, alpha: number, H: number): void {
  const s = layer.scale * ts.scale
  const w = layer.width * gb.w * s
  const h = layer.height * gb.h * s
  ctx.save()
  ctx.translate(gb.x + (layer.x + ts.dx) * gb.w, gb.y + (layer.y + ts.dy) * gb.h)
  if (layer.rotation) ctx.rotate(layer.rotation * DEG)
  ctx.globalAlpha = alpha
  const pad = pxAt(layer.strokeWidth, H) * s * 2
  const bw = Math.abs(w) + pad * 2
  const bh = Math.abs(h) + pad * 2
  clipReveal(ctx, ts.reveal, -bw / 2, -bh / 2, bw, bh)
  ctx.filter = filterFor(layer.effects, ts.blur, H)
  paintShape(ctx, layer, w, h, H, s, layer.fill, layer.stroke)
  ctx.filter = 'none'
  if (ts.dip && ts.dip.alpha > 0) {
    ctx.globalAlpha = alpha * ts.dip.alpha
    const c = ts.dip.color
    paintShape(ctx, layer, w, h, H, s, layer.fill ? c : null, layer.stroke ? c : null)
  }
  ctx.restore()
}

/** Device-pixel rect of a user-space rect under the current (axis-aligned) transform. */
function deviceRect(ctx: Ctx2D, x: number, y: number, w: number, h: number): Box {
  const m = ctx.getTransform()
  const x0 = m.a * x + m.c * y + m.e
  const y0 = m.b * x + m.d * y + m.f
  return { x: x0, y: y0, w: w * m.a, h: h * m.d }
}

/** Copy device pixels of the canvas into a scratch context of size (dw x dh). */
function grab(ctx: Ctx2D, scratch: Scratch, src: Box, dw: number, dh: number): OffscreenCanvasRenderingContext2D | null {
  const canvas = ctx.canvas
  const sx = clamp(src.x, 0, canvas.width)
  const sy = clamp(src.y, 0, canvas.height)
  const sw = clamp(src.x + src.w, 0, canvas.width) - sx
  const sh = clamp(src.y + src.h, 0, canvas.height) - sy
  if (sw < 1 || sh < 1) return null
  const c = scratch.get(dw, dh)
  if (!c) return null
  const kx = dw / src.w
  const ky = dh / src.h
  c.drawImage(canvas, sx, sy, sw, sh, (sx - src.x) * kx, (sy - src.y) * ky, sw * kx, sh * ky)
  return c
}

function drawRegion(ctx: Ctx2D, layer: RegionLayer, alpha: number, W: number, H: number): void {
  const x = clamp(layer.rect.x, 0, 1) * W
  const y = clamp(layer.rect.y, 0, 1) * H
  const w = Math.min(layer.rect.width * W, W - x)
  const h = Math.min(layer.rect.height * H, H - y)
  if (w < 1 || h < 1) return
  const f = clamp(layer.strength, 1, 100) / 100
  const small = Math.min(w, h)
  ctx.save()
  ctx.globalAlpha = alpha
  switch (layer.effect) {
    case 'spotlight': {
      ctx.fillStyle = `rgba(0,0,0,${f})`
      ctx.beginPath()
      ctx.rect(0, 0, W, H)
      ctx.roundRect(x, y, w, h, small * 0.08)
      ctx.fill('evenodd')
      break
    }
    case 'blur': {
      const sigma = Math.max(1, Math.round((f * small) / 4)) * 0.82
      const m = Math.ceil(sigma * 2)
      const dev = deviceRect(ctx, x - m, y - m, w + 2 * m, h + 2 * m)
      const c = grab(ctx, scratchB, dev, dev.w, dev.h)
      if (!c) break
      ctx.beginPath()
      ctx.rect(x, y, w, h)
      ctx.clip()
      ctx.filter = `blur(${sigma.toFixed(2)}px)`
      ctx.drawImage(c.canvas, 0, 0, dev.w, dev.h, x - m, y - m, w + 2 * m, h + 2 * m)
      ctx.filter = 'none'
      break
    }
    case 'pixelate': {
      const block = Math.max(2, Math.round((f * small) / 4))
      const pw = Math.max(1, Math.ceil(w / block))
      const ph = Math.max(1, Math.ceil(h / block))
      const c = grab(ctx, scratchB, deviceRect(ctx, x, y, w, h), pw, ph)
      if (!c) break
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(c.canvas, 0, 0, pw, ph, x, y, w, h)
      ctx.imageSmoothingEnabled = true
      break
    }
    case 'magnify': {
      const k = 1 + layer.strength / 50
      const sw = w / k
      const sh = h / k
      const dev = deviceRect(ctx, x + (w - sw) / 2, y + (h - sh) / 2, sw, sh)
      const out = deviceRect(ctx, x, y, w, h)
      const c = grab(ctx, scratchB, dev, out.w, out.h)
      if (!c) break
      const r = small * 0.06
      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = small * 0.08
      ctx.fillStyle = '#000'
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, r)
      ctx.fill()
      ctx.shadowColor = 'transparent'
      ctx.save()
      ctx.clip()
      ctx.drawImage(c.canvas, 0, 0, out.w, out.h, x, y, w, h)
      ctx.restore()
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'
      ctx.lineWidth = Math.max(1.5, H / 540)
      ctx.stroke()
      break
    }
  }
  ctx.restore()
}

function drawLayer(ctx: Ctx2D, frame: RenderFrame, layer: RenderLayer, sources: FrameSources, W: number, H: number): void {
  const ts = layer.transition ? transitionStyle(layer.transition) : NO_TRANSITION
  const alpha = clamp(layer.opacity * ts.opacity, 0, 1)
  if (alpha <= 0.002) return
  if (layer.kind === 'region') { drawRegion(ctx, layer, alpha, W, H); return }
  const gb = groupBox(frame, layer.group, W, H)
  switch (layer.kind) {
    case 'video':
    case 'image': {
      const src = sources.layer(layer)
      if (src && src.width > 0 && src.height > 0) drawMedia(ctx, layer, src, gb, ts, alpha, H)
      break
    }
    case 'text': drawText(ctx, layer, gb, ts, alpha, W, H); break
    case 'shape': drawShape(ctx, layer, gb, ts, alpha, H); break
  }
}

/* ------------------------------------------------------------------ background, subtitles */

function drawCover(ctx: Ctx2D, src: DrawableSource, crop: Rect, W: number, H: number, zoom: number): void {
  const { sx, sy, sw, sh, fw, fh } = sourceRect(src, crop)
  const k = Math.max(W / fw, H / fh) * zoom
  const dw = fw * k
  const dh = fh * k
  ctx.drawImage(src.source, sx, sy, sw, sh, (W - dw) / 2, (H - dh) / 2, dw, dh)
}

const FULL: Rect = { x: 0, y: 0, width: 1, height: 1 }

function drawBackground(ctx: Ctx2D, frame: RenderFrame, sources: FrameSources, W: number, H: number): void {
  const bg = frame.background
  ctx.fillStyle = bg.color
  ctx.fillRect(0, 0, W, H)
  if (bg.kind === 'gradient') {
    const a = bg.gradient.angle * DEG
    const dx = Math.sin(a)
    const dy = -Math.cos(a)
    const half = Math.abs((W / 2) * dx) + Math.abs((H / 2) * dy)
    const g = ctx.createLinearGradient(W / 2 - dx * half, H / 2 - dy * half, W / 2 + dx * half, H / 2 + dy * half)
    g.addColorStop(0, bg.gradient.from)
    g.addColorStop(1, bg.gradient.to)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  } else if (bg.kind === 'image' && bg.imagePath) {
    const src = sources.backgroundImage(bg.imagePath)
    if (src) drawCover(ctx, src, FULL, W, H, 1)
  } else if (bg.kind === 'blur') {
    const base = frame.layers.find((l): l is VideoLayer | ImageLayer => l.group === 'video' && (l.kind === 'video' || l.kind === 'image'))
    const src = base ? sources.layer(base) : null
    if (base && src) {
      ctx.save()
      ctx.filter = `blur(${pxAt(bg.blurAmount, H).toFixed(2)}px)`
      drawCover(ctx, src, base.crop, W, H, 1.08)
      ctx.restore()
    }
  }
}

function drawFrameBox(ctx: Ctx2D, frame: RenderFrame, box: Box, H: number): void {
  const radius = Math.min(pxAt(frame.frame.cornerRadius, H), box.w / 2, box.h / 2)
  const shadow = clamp(frame.frame.shadow, 0, 1)
  ctx.save()
  if (shadow > 0) {
    ctx.shadowColor = `rgba(0,0,0,${(0.25 + 0.45 * shadow).toFixed(3)})`
    ctx.shadowBlur = pxAt(70 * shadow, H)
    ctx.shadowOffsetY = pxAt(22 * shadow, H)
  }
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.w, box.h, radius)
  ctx.fill()
  ctx.restore()
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.w, box.h, radius)
  ctx.clip()
}

function drawSubtitles(ctx: Ctx2D, frame: RenderFrame, W: number, H: number): void {
  let offset = 0
  for (let i = frame.subtitles.length - 1; i >= 0; i--) {
    const sub = frame.subtitles[i]
    const st = sub.style
    if (!sub.text.trim()) continue
    const block = layoutText(sub.text, st, H, st.maxWidth * W)
    const pad = st.background ? pxAt(st.backgroundPadding, H) : 0
    const outerH = block.height + 2 * pad
    const cy = st.position === 'bottom' ? H - st.marginY * H - offset - outerH / 2 : st.marginY * H + offset + outerH / 2
    const ax = st.align === 'left' ? W / 2 - block.width / 2 : st.align === 'center' ? W / 2 : W / 2 + block.width / 2
    ctx.save()
    ctx.translate(ax, cy)
    paintText(ctx, block, st, H, 1, { color: st.color, background: st.background, stroke: st.stroke, shadow: true })
    ctx.restore()
    offset += outerH + pxAt(8, H)
  }
}

/* ------------------------------------------------------------------ entry point */

/**
 * Draw `frame` at `opts.scale` canvas px per composition px into the area (0, 0, width*scale, height*scale) of the
 * current transform: background and video group (inside the camera), overlay layers, then subtitles.
 */
export function drawFrame(ctx: Ctx2D, frame: RenderFrame, sources: FrameSources, opts: DrawOptions): void {
  const W = frame.width * opts.scale
  const H = frame.height * opts.scale
  if (W < 1 || H < 1) return
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, W, H)
  ctx.clip()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  // background + video group, under the camera
  ctx.save()
  const cam = frame.camera
  if (cam.scale !== 1 || cam.x !== 0.5 || cam.y !== 0.5) {
    ctx.translate(W / 2, H / 2)
    ctx.scale(cam.scale, cam.scale)
    ctx.translate(-cam.x * W, -cam.y * H)
  }
  drawBackground(ctx, frame, sources, W, H)
  ctx.save()
  if (frame.frame.inset) drawFrameBox(ctx, frame, groupBox(frame, 'video', W, H), H)
  for (const layer of frame.layers) if (layer.group === 'video') drawLayer(ctx, frame, layer, sources, W, H)
  ctx.restore()
  ctx.restore()

  for (const layer of frame.layers) if (layer.group === 'overlay') drawLayer(ctx, frame, layer, sources, W, H)
  if (frame.subtitles.length) drawSubtitles(ctx, frame, W, H)
  ctx.restore()
}
