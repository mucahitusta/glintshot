import { memo, useLayoutEffect, useRef } from 'react'
import Konva from 'konva'
import { Circle, Ellipse, Group, Image as KImage, Label, Layer, Line, Rect as KRect, Tag, Text as KText } from 'react-konva'
import { arrowChevron, arrowPolygon, contrastColor, type Annotation, type EditorDocument, type Point, type Rect } from '@shared/editor'

export const FONT_FAMILY = 'Inter, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
const LINE_HEIGHT = 1.25
export const textPad = (fontSize: number): number => Math.round(fontSize * 0.3)

export function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return hex
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

export interface NodeHandlers {
  onDragStart: (id: string, e: Konva.KonvaEventObject<DragEvent>) => void
  onDragMove: (id: string, e: Konva.KonvaEventObject<DragEvent>) => void
  onDragEnd: (id: string, e: Konva.KonvaEventObject<DragEvent>) => void
  onDblClick: (id: string) => void
}

const SHADOW = { shadowColor: 'rgba(0, 0, 0, 0.5)', shadowBlur: 14, shadowOffsetX: 0, shadowOffsetY: 4 }
const shadowProps = (on: boolean): Record<string, unknown> => (on ? { ...SHADOW, shadowEnabled: true } : { shadowEnabled: false })

function fillFor(color: string, mode: 'none' | 'semi' | 'solid'): string | undefined {
  return mode === 'none' ? undefined : mode === 'semi' ? withAlpha(color, 0.25) : color
}

/** Region of the source image a blur/pixelate node covers, snapped to whole pixels; null if outside the image. */
function effectRegion(a: { x: number; y: number; width: number; height: number }, image: HTMLImageElement): Rect | null {
  const x0 = Math.max(0, Math.floor(a.x))
  const y0 = Math.max(0, Math.floor(a.y))
  const x1 = Math.min(image.naturalWidth, Math.ceil(a.x + a.width))
  const y1 = Math.min(image.naturalHeight, Math.ceil(a.y + a.height))
  return x1 - x0 < 1 || y1 - y0 < 1 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

interface NodeProps {
  a: Annotation
  image: HTMLImageElement
  draggable: boolean
  hidden: boolean
  handlers?: NodeHandlers
}

function EffectNode({ a, image, draggable, handlers }: NodeProps & { a: Extract<Annotation, { type: 'blur' | 'pixelate' }> }): React.JSX.Element | null {
  const ref = useRef<Konva.Image>(null)
  const region = effectRegion(a, image)
  const amount = a.type === 'blur' ? a.strength : a.blockSize
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || !region) return
    node.clearCache()
    node.cache({ pixelRatio: 1 })
    node.getLayer()?.batchDraw()
  }, [region?.x, region?.y, region?.width, region?.height, amount, a.type, image]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!region) return null
  const filter = a.type === 'blur' ? Konva.Filters.Blur : Konva.Filters.Pixelate
  return (
    <KImage
      ref={ref} id={a.id} image={image} x={region.x} y={region.y} width={region.width} height={region.height}
      crop={{ x: region.x, y: region.y, width: region.width, height: region.height }}
      filters={[filter]} blurRadius={a.type === 'blur' ? amount : 0} pixelSize={a.type === 'pixelate' ? Math.max(1, amount) : 1}
      draggable={draggable}
      onDragStart={(e) => handlers?.onDragStart(a.id, e)} onDragMove={(e) => handlers?.onDragMove(a.id, e)} onDragEnd={(e) => handlers?.onDragEnd(a.id, e)}
    />
  )
}

function ArrowShape({ a }: { a: Extract<Annotation, { type: 'arrow' }> }): React.JSX.Element {
  const [x1, y1, x2, y2] = a.points
  const common = { stroke: a.color, lineCap: 'round' as const, lineJoin: 'round' as const, opacity: a.opacity, ...shadowProps(a.shadow), hitStrokeWidth: Math.max(14, a.strokeWidth + 8) }
  if (a.head === 'filled') {
    const poly = arrowPolygon(x1, y1, x2, y2, a.strokeWidth)
    if (!poly) return <Line points={[x1, y1, x2, y2]} {...common} strokeWidth={a.strokeWidth} />
    return <Line points={poly} closed fill={a.color} {...common} strokeWidth={Math.max(1, a.strokeWidth * 0.3)} />
  }
  const chevron = a.head === 'open' ? arrowChevron(x1, y1, x2, y2, a.strokeWidth) : null
  return (
    <>
      <Line points={[x1, y1, x2, y2]} {...common} strokeWidth={a.strokeWidth} />
      {chevron && <Line points={chevron} {...common} strokeWidth={a.strokeWidth} shadowEnabled={false} />}
    </>
  )
}

function AnnotationNodeImpl({ a, image, draggable, hidden, handlers }: NodeProps): React.JSX.Element | null {
  const drag = {
    draggable,
    onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => handlers?.onDragStart(a.id, e),
    onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => handlers?.onDragMove(a.id, e),
    onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => handlers?.onDragEnd(a.id, e)
  }
  switch (a.type) {
    case 'rect':
      return (
        <KRect
          id={a.id} x={a.x} y={a.y} width={a.width} height={a.height} rotation={a.rotation} cornerRadius={a.radius}
          stroke={a.color} strokeWidth={a.strokeWidth} fill={fillFor(a.color, a.fill)} opacity={a.opacity} lineJoin="round"
          hitStrokeWidth={Math.max(12, a.strokeWidth + 8)} {...shadowProps(a.shadow)} {...drag}
        />
      )
    case 'ellipse':
      return (
        <Ellipse
          id={a.id} x={a.x} y={a.y} offsetX={-a.width / 2} offsetY={-a.height / 2} radiusX={Math.max(0.5, a.width / 2)} radiusY={Math.max(0.5, a.height / 2)}
          rotation={a.rotation} stroke={a.color} strokeWidth={a.strokeWidth} fill={fillFor(a.color, a.fill)} opacity={a.opacity}
          hitStrokeWidth={Math.max(12, a.strokeWidth + 8)} {...shadowProps(a.shadow)} {...drag}
        />
      )
    case 'arrow':
      return <Group id={a.id} {...drag}><ArrowShape a={a} /></Group>
    case 'line':
      return (
        <Line
          id={a.id} points={a.points} stroke={a.color} strokeWidth={a.strokeWidth} lineCap="round" lineJoin="round" opacity={a.opacity}
          hitStrokeWidth={Math.max(14, a.strokeWidth + 8)} {...shadowProps(a.shadow)} {...drag}
        />
      )
    case 'pen':
      return (
        <Line
          id={a.id} points={a.points} stroke={a.color} strokeWidth={a.strokeWidth} lineCap="round" lineJoin="round" opacity={a.opacity}
          tension={a.points.length > 6 ? 0.35 : 0} hitStrokeWidth={Math.max(14, a.strokeWidth + 8)} {...shadowProps(a.shadow)} {...drag}
        />
      )
    case 'highlighter':
      return (
        <Line
          id={a.id} points={a.points} stroke={a.color} strokeWidth={a.strokeWidth} lineCap="round" lineJoin="round" opacity={a.opacity}
          tension={a.points.length > 6 ? 0.35 : 0} globalCompositeOperation="multiply" {...drag}
        />
      )
    case 'text': {
      const pad = textPad(a.fontSize)
      return (
        <Label id={a.id} x={a.x} y={a.y} rotation={a.rotation} opacity={a.opacity} visible={!hidden} {...drag} onDblClick={() => handlers?.onDblClick(a.id)} onDblTap={() => handlers?.onDblClick(a.id)}>
          <Tag fill={a.background ? contrastColor(a.color) : undefined} cornerRadius={Math.round(a.fontSize * 0.25)} {...(a.background ? shadowProps(a.shadow) : {})} />
          <KText
            text={a.text || ' '} fontSize={a.fontSize} fontFamily={FONT_FAMILY} fontStyle={a.bold ? 'bold' : 'normal'} fill={a.color}
            lineHeight={LINE_HEIGHT} padding={pad} {...(a.background ? {} : shadowProps(a.shadow))}
          />
        </Label>
      )
    }
    case 'step':
      return (
        <Group id={a.id} x={a.x} y={a.y} opacity={a.opacity} {...drag}>
          <Circle radius={a.size / 2} fill={a.color} stroke="#ffffff" strokeWidth={Math.max(1.5, a.size * 0.07)} {...shadowProps(a.shadow)} />
          <KText
            text={String(a.number)} width={a.size} height={a.size} offsetX={a.size / 2} offsetY={a.size / 2} align="center" verticalAlign="middle"
            fontSize={a.size * (a.number > 99 ? 0.4 : a.number > 9 ? 0.46 : 0.56)} fontFamily={FONT_FAMILY} fontStyle="bold" fill={contrastColor(a.color)} listening={false}
          />
        </Group>
      )
    case 'blur':
    case 'pixelate':
      return <EffectNode a={a} image={image} draggable={draggable} hidden={hidden} handlers={handlers} />
    case 'spotlight':
      // Hit target only; the dimming itself is drawn by the dim layer.
      return <KRect id={a.id} x={a.x} y={a.y} width={a.width} height={a.height} fill="rgba(0,0,0,0.002)" {...drag} />
  }
}

export const AnnotationNode = memo(AnnotationNodeImpl)

const BASE_TYPES = new Set(['blur', 'pixelate', 'highlighter'])

export interface SceneProps {
  doc: EditorDocument
  image: HTMLImageElement
  /** Interactive scenes render spotlight hit targets and allow dragging. */
  interactive: boolean
  draggable?: boolean
  hiddenId?: string | null
  clip?: Rect
  offset?: Point
  handlers?: NodeHandlers
}

/** The three image layers: base (image + pixel effects + highlighter), spotlight dimming, annotations. */
function SceneImpl({ doc, image, interactive, draggable = false, hiddenId = null, clip, offset, handlers }: SceneProps): React.JSX.Element {
  const clipProps = clip ? { clipX: clip.x, clipY: clip.y, clipWidth: clip.width, clipHeight: clip.height } : {}
  const pos = offset ? { x: -offset.x, y: -offset.y } : { x: 0, y: 0 }
  const spotlights = doc.annotations.filter((a): a is Extract<Annotation, { type: 'spotlight' }> => a.type === 'spotlight')
  const dim = spotlights.reduce((m, s) => Math.max(m, s.dim), 0)
  const node = (a: Annotation): React.JSX.Element => (
    <AnnotationNode key={a.id} a={a} image={image} draggable={draggable} hidden={hiddenId === a.id} handlers={handlers} />
  )
  return (
    <>
      <Layer {...pos} {...clipProps} listening={interactive}>
        <KImage image={image} width={doc.width} height={doc.height} listening={false} />
        {doc.annotations.filter((a) => BASE_TYPES.has(a.type)).map(node)}
      </Layer>
      {spotlights.length > 0 && (
        <Layer {...pos} {...clipProps} listening={false}>
          <KRect width={doc.width} height={doc.height} fill="#000000" opacity={dim} />
          {spotlights.map((s) => (
            <KRect key={s.id} x={s.x} y={s.y} width={s.width} height={s.height} cornerRadius={6} fill="#000000" globalCompositeOperation="destination-out" />
          ))}
        </Layer>
      )}
      <Layer {...pos} {...clipProps} listening={interactive}>
        {interactive && spotlights.map(node)}
        {doc.annotations.filter((a) => !BASE_TYPES.has(a.type) && a.type !== 'spotlight').map(node)}
      </Layer>
    </>
  )
}

export const Scene = memo(SceneImpl)
