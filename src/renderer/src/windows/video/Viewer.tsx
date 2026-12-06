// The preview viewer: canvas (fit or 100%, devicePixelRatio aware) over a checkerboard, the selection overlay and the
// transport bar. Assets dragged from the media panel or files dropped from the OS are added at the playhead.
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { evaluate } from '@shared/comp/evaluate'
import { layerBox } from './compositor'
import { addAssetsToTimeline, ASSET_DRAG_TYPE, dropFiles } from './document'
import { CanvasOverlay } from './CanvasOverlay'
import { preview } from './preview'
import { useEditor } from './store'
import { Transport, type ViewerZoom } from './Transport'
import s from './editor.module.css'


const MARGIN = 24

function useElementSize(ref: React.RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [ref])
  return size
}

const isDropPayload = (e: React.DragEvent): boolean => e.dataTransfer.types.includes(ASSET_DRAG_TYPE) || e.dataTransfer.types.includes('Files')

/** Select the topmost layer under the pointer (or clear the selection). */
function pickLayer(e: React.PointerEvent<HTMLCanvasElement>, k: number): void {
  if (e.button !== 0) return
  const st = useEditor.getState()
  const r = e.currentTarget.getBoundingClientRect()
  const px = (e.clientX - r.left) / k
  const py = (e.clientY - r.top) / k
  const comp = st.comp
  const frame = evaluate(comp, st.playhead, { soloAware: true })
  for (let i = frame.layers.length - 1; i >= 0; i--) {
    const l = frame.layers[i]
    const track = comp.tracks.find((tr) => tr.id === l.trackId)
    if (!track || track.locked) continue
    const a = l.kind === 'video' || l.kind === 'image' ? comp.assets[l.assetId] : undefined
    const box = layerBox(frame, l, comp.width, comp.height, a ? { width: a.width, height: a.height } : null)
    if (!box) continue
    const rad = (-box.rotation * Math.PI) / 180
    const dx = px - box.cx
    const dy = py - box.cy
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad)
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad)
    if (Math.abs(lx) <= box.w / 2 && Math.abs(ly) <= box.h / 2) {
      st.select([l.clipId], e.shiftKey ? 'toggle' : 'replace')
      return
    }
  }
  st.clearSelection()
}

function ViewerImpl(): React.JSX.Element {
  const compW = useEditor((st) => st.comp.width)
  const compH = useEditor((st) => st.comp.height)
  const [zoom, setZoom] = useState<ViewerZoom>('fit')
  const [dropping, setDropping] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const area = useElementSize(viewportRef)
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1)

  // layout effect so the canvas is attached before it is sized below
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    return canvas ? preview.attach(canvas) : undefined
  }, [])

  useEffect(() => {
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`)
    const onChange = (): void => setDpr(window.devicePixelRatio || 1)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [dpr])

  // CSS px per composition px
  const k = zoom === 'fit'
    ? Math.max(0.01, Math.min((area.w - MARGIN * 2) / compW, (area.h - MARGIN * 2) / compH))
    : 1 / dpr
  const cssW = Math.max(1, Math.round(compW * k))
  const cssH = Math.max(1, Math.round(compH * k))
  const left = Math.max(MARGIN, (area.w - cssW) / 2)
  const top = Math.max(MARGIN, (area.h - cssH) / 2)

  useLayoutEffect(() => {
    preview.setCanvasSize(cssW * dpr, cssH * dpr)
  }, [cssW, cssH, dpr])

  const fullscreen = useCallback((): void => {
    const el = stageRef.current
    if (!el) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void el.requestFullscreen().catch(() => undefined)
  }, [])

  const onDrop = (e: React.DragEvent): void => {
    setDropping(false)
    if (!isDropPayload(e)) return
    e.preventDefault()
    e.stopPropagation()
    const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE)
    if (assetId) addAssetsToTimeline([assetId])
    else if (e.dataTransfer.files.length) void dropFiles(e.dataTransfer.files, { place: true })
  }

  return (
    <div ref={stageRef} className={s.stage}>
      <div
        ref={viewportRef}
        className={`${s.viewport} ${zoom === 'actual' ? s.viewportScroll : ''} ${dropping ? s.viewportDrop : ''}`}
        onDragOver={(e) => { if (isDropPayload(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropping(true) } }}
        onDragLeave={() => setDropping(false)}
        onDrop={onDrop}
        onPointerDown={(e) => { if (e.target === e.currentTarget) useEditor.getState().clearSelection() }}
      >
        <div className={s.canvasHolder} style={{ left, top, width: cssW, height: cssH }}>
          <canvas ref={canvasRef} className={s.canvas} onPointerDown={(e) => pickLayer(e, k)} />
          <CanvasOverlay k={k} />
        </div>
        {zoom === 'actual' && <div style={{ width: left + cssW + MARGIN, height: top + cssH + MARGIN }} aria-hidden="true" />}
      </div>
      <Transport zoom={zoom} onZoom={setZoom} onFullscreen={fullscreen} />
    </div>
  )
}

export const Viewer = memo(ViewerImpl)
