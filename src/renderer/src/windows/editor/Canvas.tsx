import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type Konva from 'konva'
import { Circle, Layer, Rect as KRect, Shape, Stage, Transformer } from 'react-konva'
import {
  clamp, clampRectToImage, distance, effectiveBounds, findAnnotation, hasPoints, idsInRect, makeArrow, makeBlur, makeEllipse, makeHighlighter, makeLine,
  makePen, makePixelate, makeRect, makeSpotlight, makeStep, rectFromPoints, snapAngle, translateAnnotations, updateAnnotation,
  type Annotation, type EditorDocument, type Point, type Rect, type Tool
} from '@shared/editor'
import { AnnotationNode, Scene, type NodeHandlers } from './Scene'
import { TextEditor, finishActiveText } from './TextEditor'
import { MAX_ZOOM, MIN_ZOOM, useEditor } from './store'
import s from './Editor.module.css'

const ACCENT = '#3034ff'
type KEvt = Konva.KonvaEventObject<MouseEvent>

/* ---------- draft (in-progress drawing, kept out of the store) ---------- */

type Draft = { ann?: Annotation; box?: { rect: Rect; kind: 'blur' | 'pixelate' | 'spotlight' | 'marquee' } } | null
interface DraftApi { set: (d: Draft) => void }

const DraftLayer = forwardRef<DraftApi, { image: HTMLImageElement; zoom: number }>(function DraftLayer({ image, zoom }, ref) {
  const [draft, setDraft] = useState<Draft>(null)
  useImperativeHandle(ref, () => ({ set: setDraft }), [])
  const box = draft?.box
  return (
    <Layer listening={false}>
      {draft?.ann && <AnnotationNode a={draft.ann} image={image} draggable={false} hidden={false} />}
      {box && (
        <KRect
          {...box.rect} stroke={box.kind === 'marquee' ? ACCENT : '#ffffff'} strokeWidth={1.5 / zoom} dash={[6 / zoom, 4 / zoom]}
          fill={box.kind === 'marquee' ? 'rgba(48,52,255,0.12)' : box.kind === 'spotlight' ? 'rgba(255,255,255,0.08)' : 'rgba(48,52,255,0.18)'}
        />
      )}
    </Layer>
  )
})

/* ---------- selection transformer, arrow handles ---------- */

const ROTATABLE = new Set(['rect', 'ellipse', 'text', 'pen', 'highlighter'])

function SelectionLayer({ doc, selected, zoom }: { doc: EditorDocument; selected: string[]; zoom: number }): React.JSX.Element {
  const trRef = useRef<Konva.Transformer>(null)
  const anns = selected.map((id) => findAnnotation(doc, id)).filter((a): a is Annotation => !!a)
  const single = anns.length === 1 ? anns[0] : null
  const endpoints = single && (single.type === 'arrow' || single.type === 'line') ? single : null
  const rotatable = anns.length > 0 && anns.every((a) => ROTATABLE.has(a.type))
  const ratio = anns.length > 0 && anns.every((a) => a.type === 'text' || a.type === 'step')

  useEffect(() => {
    const tr = trRef.current
    const stage = tr?.getStage()
    if (!tr || !stage) return
    const nodes = endpoints ? [] : anns.map((a) => stage.findOne<Konva.Node>(`#${a.id}`)).filter((n): n is Konva.Node => !!n)
    tr.nodes(nodes)
    tr.getLayer()?.batchDraw()
  })

  const onTransformEnd = (): void => {
    const tr = trRef.current
    if (!tr) return
    const st = useEditor.getState()
    let next = st.history.present
    for (const node of tr.nodes()) {
      const id = node.id()
      const a = findAnnotation(next, id)
      if (!a) continue
      const sx = node.scaleX()
      const sy = node.scaleY()
      next = updateAnnotation(next, id, (cur) => bake(cur, node, sx, sy, next))
      node.scale({ x: 1, y: 1 })
      if (hasPoints(a)) { node.position({ x: 0, y: 0 }); node.rotation(0) }
    }
    st.commitDoc(next)
  }

  return (
    <Layer>
      <Transformer
        ref={trRef} rotateEnabled={rotatable} keepRatio={ratio} ignoreStroke flipEnabled={false}
        enabledAnchors={ratio ? ['top-left', 'top-right', 'bottom-left', 'bottom-right'] : undefined}
        rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]} rotateAnchorOffset={26}
        anchorSize={10} anchorCornerRadius={3} anchorStroke={ACCENT} anchorFill="#ffffff" anchorStrokeWidth={1.5}
        borderStroke={ACCENT} borderStrokeWidth={1.25} padding={3}
        boundBoxFunc={(oldBox, newBox) => (newBox.width < 6 || newBox.height < 6 ? oldBox : newBox)}
        onTransformEnd={onTransformEnd}
      />
      {endpoints && <EndpointHandles ann={endpoints} zoom={zoom} />}
    </Layer>
  )
}

function bake(a: Annotation, node: Konva.Node, sx: number, sy: number, doc: EditorDocument): Annotation {
  if (hasPoints(a)) {
    const tf = node.getTransform()
    const pts: number[] = []
    for (let i = 0; i < a.points.length; i += 2) {
      const p = tf.point({ x: a.points[i], y: a.points[i + 1] })
      pts.push(p.x, p.y)
    }
    return { ...a, points: pts }
  }
  switch (a.type) {
    case 'rect':
    case 'ellipse':
      return { ...a, x: node.x(), y: node.y(), width: Math.max(1, a.width * sx), height: Math.max(1, a.height * sy), rotation: node.rotation() }
    case 'blur':
    case 'pixelate':
    case 'spotlight': {
      const r = clampRectToImage({ x: node.x(), y: node.y(), width: a.width * sx, height: a.height * sy }, doc.width, doc.height, 4)
      return { ...a, ...r }
    }
    case 'text':
      return { ...a, x: node.x(), y: node.y(), rotation: node.rotation(), fontSize: clamp(Math.round(a.fontSize * sx), 8, 400) }
    case 'step':
      return { ...a, x: node.x(), y: node.y(), size: clamp(Math.round(a.size * sx), 16, 240) }
    default:
      return a
  }
}

function EndpointHandles({ ann, zoom }: { ann: Extract<Annotation, { type: 'arrow' | 'line' }>; zoom: number }): React.JSX.Element {
  const [x1, y1, x2, y2] = ann.points
  const move = (idx: 0 | 1) => (e: Konva.KonvaEventObject<DragEvent>): void => {
    const st = useEditor.getState()
    const other: Point = idx === 0 ? { x: x2, y: y2 } : { x: x1, y: y1 }
    let p = e.target.position()
    if (e.evt.shiftKey) { p = snapAngle(other, p); e.target.position(p) }
    const pts = idx === 0 ? [p.x, p.y, x2, y2] : [x1, y1, p.x, p.y]
    st.setPreview(updateAnnotation(st.history.present, ann.id, (a) => (hasPoints(a) ? { ...a, points: pts } : a)))
  }
  const end = (e: Konva.KonvaEventObject<DragEvent>): void => {
    const st = useEditor.getState()
    if (st.preview) st.commitDoc(st.preview)
    else st.setPreview(null)
    e.cancelBubble = true
  }
  const common = { radius: 6 / zoom, fill: '#ffffff', stroke: ACCENT, strokeWidth: 2 / zoom, name: 'handle', draggable: true, hitStrokeWidth: 8 / zoom }
  return (
    <>
      <Circle {...common} x={x1} y={y1} onDragMove={move(0)} onDragEnd={end} />
      <Circle {...common} x={x2} y={y2} onDragMove={move(1)} onDragEnd={end} />
    </>
  )
}

/* ---------- crop overlay ---------- */

function CropLayer({ doc, zoom }: { doc: EditorDocument; zoom: number }): React.JSX.Element | null {
  const draft = useEditor((st) => st.cropDraft)
  const rectRef = useRef<Konva.Rect>(null)
  const trRef = useRef<Konva.Transformer>(null)
  useEffect(() => {
    if (rectRef.current && trRef.current) {
      trRef.current.nodes([rectRef.current])
      trRef.current.getLayer()?.batchDraw()
    }
  }, [draft])
  if (!draft) return null
  const commitNode = (): void => {
    const n = rectRef.current
    if (!n) return
    const r = clampRectToImage({ x: n.x(), y: n.y(), width: n.width() * n.scaleX(), height: n.height() * n.scaleY() }, doc.width, doc.height)
    n.scale({ x: 1, y: 1 })
    useEditor.getState().setCropDraft(r)
  }
  return (
    <Layer>
      <Shape
        listening={false} width={doc.width} height={doc.height}
        sceneFunc={(ctx) => {
          const raw = (ctx as unknown as { _context: CanvasRenderingContext2D })._context
          raw.beginPath()
          raw.rect(0, 0, doc.width, doc.height)
          raw.rect(draft.x, draft.y, draft.width, draft.height)
          raw.fillStyle = 'rgba(8, 10, 18, 0.62)'
          raw.fill('evenodd')
        }}
      />
      <KRect
        ref={rectRef} id="crop-rect" name="crop-rect" x={draft.x} y={draft.y} width={draft.width} height={draft.height}
        stroke="#ffffff" strokeWidth={1.5 / zoom} fill="rgba(255,255,255,0.001)" draggable
        dragBoundFunc={(pos) => pos}
        onDragMove={(e) => {
          const n = e.target
          n.position({ x: clamp(n.x(), 0, doc.width - draft.width), y: clamp(n.y(), 0, doc.height - draft.height) })
        }}
        onDragEnd={commitNode} onTransformEnd={commitNode}
      />
      <Transformer
        ref={trRef} rotateEnabled={false} keepRatio={false} flipEnabled={false} ignoreStroke
        anchorSize={11} anchorCornerRadius={3} anchorStroke="#ffffff" anchorFill={ACCENT} anchorStrokeWidth={1.5} borderEnabled={false}
        boundBoxFunc={(oldBox, newBox) => (newBox.width < 8 || newBox.height < 8 ? oldBox : newBox)}
      />
    </Layer>
  )
}

/* ---------- canvas ---------- */

export default function Canvas(): React.JSX.Element {
  const image = useEditor((st) => st.image)!
  const doc = useEditor((st) => st.preview ?? st.history.present)
  const tool = useEditor((st) => st.tool)
  const selected = useEditor((st) => st.selected)
  const view = useEditor((st) => st.view)
  const textEdit = useEditor((st) => st.textEdit)
  const wrapRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Konva.Stage>(null)
  const draftRef = useRef<DraftApi>(null)
  const sessionRef = useRef<(() => void) | null>(null)
  const dragRef = useRef<{ start: Map<string, Point> } | null>(null)
  const spaceRef = useRef(false)
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const [fontKey, setFontKey] = useState(0)

  // Fonts used by text annotations must be ready before Konva measures them.
  useEffect(() => {
    let alive = true
    void Promise.all([document.fonts.load('400 20px Inter'), document.fonts.load('700 20px Inter')]).then(() => alive && setFontKey(1)).catch(() => undefined)
    return () => { alive = false }
  }, [])

  // Track viewport size.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const apply = (): void => useEditor.getState().setViewport(el.clientWidth, el.clientHeight)
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Wheel: Ctrl/Cmd zooms around the pointer, plain wheel pans.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const st = useEditor.getState()
      if (e.ctrlKey || e.metaKey) {
        const box = el.getBoundingClientRect()
        const k = Math.exp(-e.deltaY * (e.ctrlKey && Math.abs(e.deltaY) < 40 ? 0.01 : 0.0018))
        st.zoomAt(clamp(st.view.zoom * k, MIN_ZOOM, MAX_ZOOM), { x: e.clientX - box.left, y: e.clientY - box.top })
      } else {
        st.setView({ ...st.view, x: st.view.x - (e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX), y: st.view.y - (e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY) })
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Space = temporary pan tool.
  useEffect(() => {
    const typing = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    const down = (e: KeyboardEvent): void => {
      if (e.code !== 'Space' || typing(e.target)) return
      e.preventDefault()
      if (!spaceRef.current) { spaceRef.current = true; setSpace(true) }
    }
    const up = (e: KeyboardEvent): void => {
      if (e.code !== 'Space') return
      spaceRef.current = false
      setSpace(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])

  useEffect(() => () => sessionRef.current?.(), [])

  /** Track a mouse gesture on window until release. */
  const track = useCallback((onMove: (p: Point, e: MouseEvent) => void, onUp: (p: Point, e: MouseEvent) => void) => {
    const stage = stageRef.current
    if (!stage) return
    sessionRef.current?.()
    const pos = (e: MouseEvent): Point => {
      stage.setPointersPositions(e)
      return stage.getRelativePointerPosition() ?? { x: 0, y: 0 }
    }
    const move = (e: MouseEvent): void => onMove(pos(e), e)
    const cleanup = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      sessionRef.current = null
    }
    const up = (e: MouseEvent): void => {
      cleanup()
      onUp(pos(e), e)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    sessionRef.current = cleanup
  }, [])

  const startPan = useCallback((ev: MouseEvent) => {
    const start = { x: ev.clientX, y: ev.clientY }
    const v0 = useEditor.getState().view
    setPanning(true)
    sessionRef.current?.()
    const move = (e: MouseEvent): void => useEditor.getState().setView({ ...v0, x: v0.x + e.clientX - start.x, y: v0.y + e.clientY - start.y })
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      sessionRef.current = null
      setPanning(false)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    sessionRef.current = up
  }, [])

  const draw = useCallback((tool: Tool, p0: Point) => {
    const st = useEditor.getState()
    const d = st.history.present
    const defs = st.defaults
    const inImage = (r: Rect): Rect => {
      const x0 = clamp(r.x, 0, d.width), y0 = clamp(r.y, 0, d.height)
      return { x: x0, y: y0, width: clamp(r.x + r.width, 0, d.width) - x0, height: clamp(r.y + r.height, 0, d.height) - y0 }
    }
    const build = (p: Point, e: { shiftKey: boolean; altKey: boolean }): { ann?: Annotation; box?: Rect; ok: boolean } => {
      const rect = rectFromPoints(p0, p, { square: e.shiftKey, fromCenter: e.altKey })
      switch (tool) {
        case 'rect': return { ann: makeRect(rect, defs.rect), ok: rect.width > 3 && rect.height > 3 }
        case 'ellipse': return { ann: makeEllipse(rect, defs.ellipse), ok: rect.width > 3 && rect.height > 3 }
        case 'blur': { const r = inImage(rect); return { ann: makeBlur(r, defs.blur), box: r, ok: r.width > 4 && r.height > 4 } }
        case 'pixelate': { const r = inImage(rect); return { ann: makePixelate(r, defs.pixelate), box: r, ok: r.width > 4 && r.height > 4 } }
        case 'spotlight': { const r = inImage(rect); return { ann: makeSpotlight(r, defs.spotlight), box: r, ok: r.width > 4 && r.height > 4 } }
        case 'arrow':
        case 'line': {
          const end = e.shiftKey ? snapAngle(p0, p) : p
          const pts = [p0.x, p0.y, end.x, end.y]
          return { ann: tool === 'arrow' ? makeArrow(pts, defs.arrow) : makeLine(pts, defs.line), ok: distance(p0, end) > 6 }
        }
        default: return { ok: false }
      }
    }
    const boxKinds = new Set(['blur', 'pixelate', 'spotlight'])
    if (tool === 'pen' || tool === 'highlighter') {
      let pts = [p0.x, p0.y]
      const mk = (points: number[]): Annotation => (tool === 'pen' ? makePen(points, defs.pen) : makeHighlighter(points, defs.highlighter))
      track(
        (p, e) => {
          if (e.shiftKey) {
            const end = snapAngle(p0, p)
            pts = [p0.x, p0.y, end.x, end.y]
          } else {
            const lx = pts[pts.length - 2], ly = pts[pts.length - 1]
            if (distance({ x: lx, y: ly }, p) < 1.5 / useEditor.getState().view.zoom) return
            pts = [...pts, p.x, p.y]
          }
          draftRef.current?.set({ ann: mk(pts) })
        },
        () => {
          draftRef.current?.set(null)
          const finalPts = pts.length < 4 ? [...pts, pts[0], pts[1]] : pts
          useEditor.getState().addAnnotation(mk(finalPts))
        }
      )
      return
    }
    track(
      (p, e) => {
        const b = build(p, e)
        if (boxKinds.has(tool) && b.box) draftRef.current?.set({ box: { rect: b.box, kind: tool as 'blur' | 'pixelate' | 'spotlight' } })
        else draftRef.current?.set(b.ann ? { ann: b.ann } : null)
      },
      (p, e) => {
        draftRef.current?.set(null)
        const b = build(p, e)
        if (b.ok && b.ann) useEditor.getState().addAnnotation(b.ann)
      }
    )
  }, [track])

  const onMouseDown = useCallback((e: KEvt) => {
    const ev = e.evt
    const stage = e.target.getStage()
    if (!stage) return
    if (ev.button === 1 || (ev.button === 0 && spaceRef.current)) { ev.preventDefault(); startPan(ev); return }
    if (ev.button !== 0) return
    finishActiveText()
    const target = e.target
    if (target.name() === 'handle' || target.getParent()?.className === 'Transformer' || target.name() === 'crop-rect') return
    const st = useEditor.getState()
    const d = st.history.present
    const p = stage.getRelativePointerPosition()
    if (!p) return
    // Find the annotation id under the pointer (walk up through groups/labels).
    let hit: string | null = null
    for (let n: Konva.Node | null = target; n && n !== stage; n = n.getParent()) {
      const id = n.id()
      if (id && d.annotations.some((a) => a.id === id)) { hit = id; break }
    }
    switch (st.tool) {
      case 'select': {
        if (hit) {
          if (ev.shiftKey) st.setSelected(st.selected.includes(hit) ? st.selected.filter((x) => x !== hit) : [...st.selected, hit])
          else if (!st.selected.includes(hit)) st.setSelected([hit])
          return
        }
        const base = ev.shiftKey ? st.selected : []
        if (!ev.shiftKey) st.setSelected([])
        track(
          (q) => draftRef.current?.set({ box: { rect: rectFromPoints(p, q), kind: 'marquee' } }),
          (q) => {
            draftRef.current?.set(null)
            const r = rectFromPoints(p, q)
            if (r.width < 3 && r.height < 3) return
            const ids = idsInRect(useEditor.getState().history.present, r)
            useEditor.getState().setSelected([...new Set([...base, ...ids])])
          }
        )
        return
      }
      case 'crop': {
        track(
          (q, me) => {
            const r = rectFromPoints(p, q, { square: me.shiftKey })
            useEditor.getState().setCropDraft(clampRectToImage(r, d.width, d.height, 1))
          },
          () => {
            const cur = useEditor.getState().cropDraft
            if (cur && (cur.width < 8 || cur.height < 8)) useEditor.getState().setCropDraft({ x: 0, y: 0, width: d.width, height: d.height })
          }
        )
        return
      }
      case 'text': {
        const a = hit ? findAnnotation(d, hit) : undefined
        if (a?.type === 'text') { st.setSelected([a.id]); st.setTextEdit({ id: a.id, x: a.x, y: a.y }) } else {
          const fs = st.defaults.text.fontSize
          st.setSelected([])
          st.setTextEdit({ x: p.x, y: p.y - Math.round(fs * 0.3) - fs * 0.625 })
        }
        return
      }
      case 'step': {
        st.addAnnotation(makeStep(d, p.x, p.y, st.defaults.step))
        return
      }
      default:
        st.setSelected([])
        draw(st.tool, p)
    }
  }, [draw, startPan, track])

  const handlers = useMemo<NodeHandlers>(() => ({
    onDragStart: (id, e) => {
      const st = useEditor.getState()
      let sel = st.selected
      if (!sel.includes(id)) { sel = [id]; st.setSelected(sel) }
      const stage = e.target.getStage()
      const start = new Map<string, Point>()
      for (const sid of sel) {
        const n = sid === id ? e.target : stage?.findOne<Konva.Node>(`#${sid}`)
        if (n) start.set(sid, { x: n.x(), y: n.y() })
      }
      dragRef.current = { start }
    },
    onDragMove: (id, e) => {
      const d = dragRef.current
      const s0 = d?.start.get(id)
      if (!d || !s0) return
      const dx = e.target.x() - s0.x
      const dy = e.target.y() - s0.y
      const stage = e.target.getStage()
      for (const [sid, p] of d.start) {
        if (sid === id) continue
        stage?.findOne<Konva.Node>(`#${sid}`)?.position({ x: p.x + dx, y: p.y + dy })
      }
    },
    onDragEnd: (id, e) => {
      const d = dragRef.current
      dragRef.current = null
      const s0 = d?.start.get(id)
      if (!d || !s0) return
      const dx = e.target.x() - s0.x
      const dy = e.target.y() - s0.y
      const st = useEditor.getState()
      const doc0 = st.history.present
      const stage = e.target.getStage()
      for (const [sid] of d.start) {
        const a = findAnnotation(doc0, sid)
        if (a && hasPoints(a)) stage?.findOne<Konva.Node>(`#${sid}`)?.position({ x: 0, y: 0 })
      }
      if (dx === 0 && dy === 0) return
      st.commitDoc(translateAnnotations(doc0, [...d.start.keys()], dx, dy))
    },
    onDblClick: (id) => {
      const st = useEditor.getState()
      const a = findAnnotation(st.history.present, id)
      if (a?.type === 'text' && (st.tool === 'select' || st.tool === 'text')) st.setTextEdit({ id, x: a.x, y: a.y })
    }
  }), [])

  const bounds = effectiveBounds(tool === 'crop' ? { ...doc, crop: undefined } : doc)
  const clip = tool === 'crop' || !doc.crop ? undefined : doc.crop
  const viewport = useEditor((st) => st.viewport)
  const cursor = panning ? 'grabbing' : space ? 'grab' : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair'

  return (
    <div ref={wrapRef} className={s.canvas} style={{ cursor }}>
      <div
        className={s.checker}
        style={{ left: view.x + bounds.x * view.zoom, top: view.y + bounds.y * view.zoom, width: bounds.width * view.zoom, height: bounds.height * view.zoom }}
        aria-hidden="true"
      />
      {viewport.width > 0 && (
        <Stage
          ref={stageRef} width={viewport.width} height={viewport.height} x={view.x} y={view.y} scaleX={view.zoom} scaleY={view.zoom}
          onMouseDown={onMouseDown}
        >
          <Scene
            key={fontKey} doc={doc} image={image} interactive draggable={tool === 'select' && !space} hiddenId={textEdit?.id ?? null} clip={clip} handlers={handlers}
          />
          {tool === 'select' && <SelectionLayer doc={doc} selected={selected} zoom={view.zoom} />}
          {tool === 'crop' && <CropLayer doc={doc} zoom={view.zoom} />}
          <DraftLayer ref={draftRef} image={image} zoom={view.zoom} />
        </Stage>
      )}
      <TextEditor />
    </div>
  )
}
