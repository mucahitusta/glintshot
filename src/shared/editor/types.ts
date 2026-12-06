// Pure annotation document model for the image editor. No DOM / Konva imports.

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }

export type Tool =
  | 'select' | 'rect' | 'ellipse' | 'arrow' | 'line' | 'pen' | 'highlighter'
  | 'text' | 'step' | 'blur' | 'pixelate' | 'spotlight' | 'crop'

export type FillMode = 'none' | 'semi' | 'solid'
export type ArrowHead = 'filled' | 'open' | 'none'

interface Base { id: string }
interface Styled extends Base { color: string; opacity: number; shadow: boolean }
interface Stroked extends Styled { strokeWidth: number }

export interface RectAnnotation extends Stroked {
  type: 'rect'; x: number; y: number; width: number; height: number; rotation: number; fill: FillMode; radius: number
}
export interface EllipseAnnotation extends Stroked {
  type: 'ellipse'; x: number; y: number; width: number; height: number; rotation: number; fill: FillMode
}
/** Arrow / line points are absolute image coordinates: [x1, y1, x2, y2]. */
export interface ArrowAnnotation extends Stroked { type: 'arrow'; points: number[]; head: ArrowHead }
export interface LineAnnotation extends Stroked { type: 'line'; points: number[] }
/** Freehand points are absolute image coordinates: [x1, y1, x2, y2, ...]. */
export interface PenAnnotation extends Stroked { type: 'pen'; points: number[] }
export interface HighlighterAnnotation extends Stroked { type: 'highlighter'; points: number[] }
export interface TextAnnotation extends Styled {
  type: 'text'; x: number; y: number; rotation: number; text: string; fontSize: number; bold: boolean; background: boolean
}
/** Numbered circle; x/y is the circle centre, size its diameter. */
export interface StepAnnotation extends Styled { type: 'step'; x: number; y: number; number: number; size: number }
export interface BlurAnnotation extends Base { type: 'blur'; x: number; y: number; width: number; height: number; strength: number }
export interface PixelateAnnotation extends Base { type: 'pixelate'; x: number; y: number; width: number; height: number; blockSize: number }
export interface SpotlightAnnotation extends Base { type: 'spotlight'; x: number; y: number; width: number; height: number; dim: number }

export type Annotation =
  | RectAnnotation | EllipseAnnotation | ArrowAnnotation | LineAnnotation | PenAnnotation | HighlighterAnnotation
  | TextAnnotation | StepAnnotation | BlurAnnotation | PixelateAnnotation | SpotlightAnnotation

export type AnnotationType = Annotation['type']

/** Annotation kinds that are rect-shaped (x, y, width, height). */
export type RectLike = RectAnnotation | EllipseAnnotation | BlurAnnotation | PixelateAnnotation | SpotlightAnnotation
/** Annotation kinds defined by a flat absolute point list. */
export type PointsLike = ArrowAnnotation | LineAnnotation | PenAnnotation | HighlighterAnnotation

export interface EditorDocument {
  /** Native pixel size of the source image. */
  width: number
  height: number
  annotations: Annotation[]
  /** Non-destructive crop, in source image coordinates. */
  crop?: Rect
}

/** Every adjustable property, flattened so the properties panel can treat all annotations alike. */
export interface AnnotationProps {
  color: string
  strokeWidth: number
  fill: FillMode
  opacity: number
  shadow: boolean
  head: ArrowHead
  fontSize: number
  bold: boolean
  background: boolean
  strength: number
  blockSize: number
  size: number
  dim: number
}

export type PropKey = keyof AnnotationProps
