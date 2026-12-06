import type { ArrowHead } from './types'

/**
 * Polygon (flat points) for a tapered, CleanShot-style arrow: a shaft that thickens from a thin tail to the head,
 * then a triangular head. Returns null when the segment is degenerate. For head 'open' / 'none' the caller draws strokes instead.
 */
export function arrowPolygon(x1: number, y1: number, x2: number, y2: number, width: number): number[] | null {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 1) return null
  const ux = dx / len
  const uy = dy / len
  const nx = -uy
  const ny = ux
  const headLen = Math.min(Math.max(width * 4.2, 14), len * 0.6)
  const headHalf = Math.max(width * 1.9, 7) * Math.min(1, headLen / Math.max(width * 4.2, 14))
  const tail = Math.max(width * 0.18, 0.6)
  const shaft = Math.max(width * 0.5, 1)
  const bx = x2 - ux * headLen
  const by = y2 - uy * headLen
  return [
    x1 + nx * tail, y1 + ny * tail,
    bx + nx * shaft, by + ny * shaft,
    bx + nx * headHalf, by + ny * headHalf,
    x2, y2,
    bx - nx * headHalf, by - ny * headHalf,
    bx - nx * shaft, by - ny * shaft,
    x1 - nx * tail, y1 - ny * tail
  ]
}

/** The two wing end points of an open (chevron) arrow head at (x2, y2). */
export function arrowChevron(x1: number, y1: number, x2: number, y2: number, width: number): number[] | null {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 1) return null
  const ux = dx / len
  const uy = dy / len
  const size = Math.min(Math.max(width * 4, 14), len * 0.6)
  const ang = Math.PI / 6
  const cos = Math.cos(ang)
  const sin = Math.sin(ang)
  const wing = (s: number): [number, number] => [
    x2 - size * (ux * cos - s * uy * sin),
    y2 - size * (uy * cos + s * ux * sin)
  ]
  const [ax, ay] = wing(1)
  const [bx, by] = wing(-1)
  return [ax, ay, x2, y2, bx, by]
}

export const ARROW_HEADS: ArrowHead[] = ['filled', 'open', 'none']
