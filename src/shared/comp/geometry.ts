// Canvas geometry shared by the preview renderer and the export.
import type { Composition, Rect } from './types'

/** px at a 1080p-tall canvas -> px of a canvas `height` px tall. */
export const pxAt = (px1080: number, height: number): number => (px1080 * height) / 1080

/**
 * Normalized box the video group is drawn into: the whole canvas, or (frame.inset) the canvas inset by
 * `padding * min(width, height)` px on every side.
 */
export function frameBox(comp: Pick<Composition, 'width' | 'height' | 'frame'>): Rect {
  if (!comp.frame.inset || comp.frame.padding <= 0) return { x: 0, y: 0, width: 1, height: 1 }
  const pad = Math.min(0.3, Math.max(0, comp.frame.padding)) * Math.min(comp.width, comp.height)
  const px = Math.min(pad, comp.width / 2 - 1) / comp.width
  const py = Math.min(pad, comp.height / 2 - 1) / comp.height
  return { x: px, y: py, width: 1 - 2 * px, height: 1 - 2 * py }
}

/**
 * Size (normalized of the reference box) of media of `mediaW x mediaH` fitted inside a box of `boxW x boxH` px
 * (contain) at scale 1.
 */
export function containSize(mediaW: number, mediaH: number, boxW: number, boxH: number): { width: number; height: number } {
  if (mediaW <= 0 || mediaH <= 0 || boxW <= 0 || boxH <= 0) return { width: 1, height: 1 }
  const k = Math.min(boxW / mediaW, boxH / mediaH)
  return { width: (mediaW * k) / boxW, height: (mediaH * k) / boxH }
}
