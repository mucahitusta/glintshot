import type { EditorDocument, Point, Rect } from './types'

export const MIN_CROP = 8

export function normalizeRect(r: Rect): Rect {
  const x = r.width < 0 ? r.x + r.width : r.x
  const y = r.height < 0 ? r.y + r.height : r.y
  return { x, y, width: Math.abs(r.width), height: Math.abs(r.height) }
}

export function rectFromPoints(a: Point, b: Point, opts: { square?: boolean; fromCenter?: boolean } = {}): Rect {
  let dx = b.x - a.x
  let dy = b.y - a.y
  if (opts.square) {
    const m = Math.max(Math.abs(dx), Math.abs(dy))
    dx = Math.sign(dx || 1) * m
    dy = Math.sign(dy || 1) * m
  }
  if (opts.fromCenter) return normalizeRect({ x: a.x - dx, y: a.y - dy, width: dx * 2, height: dy * 2 })
  return normalizeRect({ x: a.x, y: a.y, width: dx, height: dy })
}

/** Snap the end point so the segment a->b lies on a multiple of 45 degrees. */
export function snapAngle(a: Point, b: Point, stepDeg = 45): Point {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  if (len === 0) return { ...b }
  const step = (stepDeg * Math.PI) / 180
  const ang = Math.round(Math.atan2(dy, dx) / step) * step
  return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len }
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/** Clamp a rect into the image, keeping at least `min` pixels, rounded to whole pixels. */
export function clampRectToImage(r: Rect, width: number, height: number, min = MIN_CROP): Rect {
  const n = normalizeRect(r)
  const w = clamp(Math.round(n.width), Math.min(min, width), width)
  const h = clamp(Math.round(n.height), Math.min(min, height), height)
  const x = clamp(Math.round(n.x), 0, width - w)
  const y = clamp(Math.round(n.y), 0, height - h)
  return { x, y, width: w, height: h }
}

/** The visible/exported region of a document: the crop, or the whole image. */
export function effectiveBounds(doc: EditorDocument): Rect {
  return doc.crop ?? { x: 0, y: 0, width: doc.width, height: doc.height }
}

/** Convert a point in image space to the cropped output space. */
export function toCropSpace(p: Point, doc: EditorDocument): Point {
  const b = effectiveBounds(doc)
  return { x: p.x - b.x, y: p.y - b.y }
}

export function isFullImage(r: Rect, doc: EditorDocument): boolean {
  return r.x === 0 && r.y === 0 && r.width === doc.width && r.height === doc.height
}

/** Zoom that fits `content` inside `viewport` with a margin, never above `max`. */
export function fitZoom(content: { width: number; height: number }, viewport: { width: number; height: number }, margin = 48, max = 1): number {
  if (content.width <= 0 || content.height <= 0) return 1
  const z = Math.min((viewport.width - margin * 2) / content.width, (viewport.height - margin * 2) / content.height)
  return clamp(Number.isFinite(z) ? z : 1, 0.02, max)
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** Relative luminance (0..1) of a #rrggbb colour. */
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return 0.5
  const n = parseInt(m[1], 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

/** Readable ink (white or near-black) for text drawn on `hex`. */
export function contrastColor(hex: string): string {
  return luminance(hex) > 0.45 ? '#111827' : '#ffffff'
}
