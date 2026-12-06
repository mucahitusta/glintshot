import { normalizeRect } from './geometry'
import { createId, nextStepNumber } from './ops'
import { defaultProps } from './props'
import type {
  Annotation, AnnotationProps, ArrowAnnotation, BlurAnnotation, EditorDocument, EllipseAnnotation, HighlighterAnnotation, LineAnnotation,
  PenAnnotation, PixelateAnnotation, Rect, RectAnnotation, SpotlightAnnotation, StepAnnotation, TextAnnotation
} from './types'

type Props = Partial<AnnotationProps>
const P = (type: Annotation['type'], over?: Props): AnnotationProps => ({ ...defaultProps(type), ...over })

export function makeRect(r: Rect, over?: Props, id = createId()): RectAnnotation {
  const p = P('rect', over)
  return { id, type: 'rect', ...normalizeRect(r), rotation: 0, color: p.color, strokeWidth: p.strokeWidth, fill: p.fill, opacity: p.opacity, shadow: p.shadow, radius: 4 }
}
export function makeEllipse(r: Rect, over?: Props, id = createId()): EllipseAnnotation {
  const p = P('ellipse', over)
  return { id, type: 'ellipse', ...normalizeRect(r), rotation: 0, color: p.color, strokeWidth: p.strokeWidth, fill: p.fill, opacity: p.opacity, shadow: p.shadow }
}
export function makeArrow(points: number[], over?: Props, id = createId()): ArrowAnnotation {
  const p = P('arrow', over)
  return { id, type: 'arrow', points, color: p.color, strokeWidth: p.strokeWidth, opacity: p.opacity, shadow: p.shadow, head: p.head }
}
export function makeLine(points: number[], over?: Props, id = createId()): LineAnnotation {
  const p = P('line', over)
  return { id, type: 'line', points, color: p.color, strokeWidth: p.strokeWidth, opacity: p.opacity, shadow: p.shadow }
}
export function makePen(points: number[], over?: Props, id = createId()): PenAnnotation {
  const p = P('pen', over)
  return { id, type: 'pen', points, color: p.color, strokeWidth: p.strokeWidth, opacity: p.opacity, shadow: p.shadow }
}
export function makeHighlighter(points: number[], over?: Props, id = createId()): HighlighterAnnotation {
  const p = P('highlighter', over)
  return { id, type: 'highlighter', points, color: p.color, strokeWidth: p.strokeWidth, opacity: p.opacity, shadow: false }
}
export function makeText(x: number, y: number, text: string, over?: Props, id = createId()): TextAnnotation {
  const p = P('text', over)
  return { id, type: 'text', x, y, rotation: 0, text, color: p.color, opacity: p.opacity, shadow: p.shadow, fontSize: p.fontSize, bold: p.bold, background: p.background }
}
export function makeStep(doc: EditorDocument, x: number, y: number, over?: Props, id = createId()): StepAnnotation {
  const p = P('step', over)
  return { id, type: 'step', x, y, number: nextStepNumber(doc), size: p.size, color: p.color, opacity: p.opacity, shadow: p.shadow }
}
export function makeBlur(r: Rect, over?: Props, id = createId()): BlurAnnotation {
  return { id, type: 'blur', ...normalizeRect(r), strength: P('blur', over).strength }
}
export function makePixelate(r: Rect, over?: Props, id = createId()): PixelateAnnotation {
  return { id, type: 'pixelate', ...normalizeRect(r), blockSize: P('pixelate', over).blockSize }
}
export function makeSpotlight(r: Rect, over?: Props, id = createId()): SpotlightAnnotation {
  return { id, type: 'spotlight', ...normalizeRect(r), dim: P('spotlight', over).dim }
}
