import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Rect } from '@shared/types'
import { outputDurationMs } from '@shared/video/filtergraph'
import { moveRect, resizeRect, type RectHandle } from '@shared/video/timeline'
import { player, usePlayer } from './player'
import { drawFrame, textBoundsNorm } from './render'
import { newGestureKey, useEditor, type Selection } from './store'
import s from './video.module.css'

const HANDLES: RectHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

interface Drag { mode: 'move' | RectHandle; startX: number; startY: number; rect: Rect; key: string }

function selectedRect(sel: Selection | null): Rect | null {
  const p = useEditor.getState().project
  if (!sel || !p) return null
  if (sel.kind === 'blur') return p.blurs.find((b) => b.id === sel.id)?.rect ?? null
  if (sel.kind === 'zoom') return p.zooms.find((z) => z.id === sel.id)?.rect ?? null
  if (sel.kind === 'text') {
    const t = p.texts.find((x) => x.id === sel.id)
    return t ? textBoundsNorm(t, p) : null
  }
  return null
}

export function Viewer({ fileUrl }: { fileUrl: string }): React.JSX.Element {
  const { t } = useTranslation('video')
  const project = useEditor((st) => st.project)
  const selection = useEditor((st) => st.selection)
  const playing = usePlayer((st) => st.playing)
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState({ w: 0, h: 0 })
  const drag = useRef<Drag | null>(null)

  const aspect = project ? project.width / project.height : 16 / 9
  const editingRect = !playing && (selection?.kind === 'blur' || selection?.kind === 'zoom')

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    return player.attach(v)
  }, [fileUrl])

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = (): void => {
      const cw = el.clientWidth - 32
      const ch = el.clientHeight - 32
      if (cw <= 0 || ch <= 0) return
      const w = Math.min(cw, ch * aspect)
      setFit({ w: Math.floor(w), h: Math.floor(w / aspect) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [aspect])

  // canvas backing store follows the displayed size (capped at the source width)
  useLayoutEffect(() => {
    const c = canvasRef.current
    if (!c || !project || fit.w === 0) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(2, Math.min(Math.round(fit.w * dpr), project.width))
    c.width = w
    c.height = Math.max(2, Math.round(w / aspect))
    player.requestDraw()
  }, [fit, project, aspect])

  useEffect(() => {
    return player.onDraw(() => {
      const c = canvasRef.current
      const v = videoRef.current
      const st = useEditor.getState()
      const ctx = c?.getContext('2d')
      if (!c || !v || !ctx || !st.project) return
      const pl = usePlayer.getState()
      const sel = st.selection
      const zoomOn = pl.playing || !(sel?.kind === 'blur' || sel?.kind === 'zoom')
      drawFrame(ctx, c.width, c.height, {
        video: v, project: st.project, srcMs: player.currentSrc(), outMs: pl.outMs, outDurMs: outputDurationMs(st.project), zoom: zoomOn
      })
    })
  }, [])

  useEffect(() => { player.requestDraw() }, [project, selection, playing])

  const stageSize = (): { w: number; h: number } => {
    const r = stageRef.current?.getBoundingClientRect()
    return { w: r?.width || 1, h: r?.height || 1 }
  }

  const onDown = (e: React.PointerEvent, mode: Drag['mode']): void => {
    const rect = selectedRect(useEditor.getState().selection)
    if (!rect || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode, startX: e.clientX, startY: e.clientY, rect, key: newGestureKey('rect') }
  }

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    const sel = useEditor.getState().selection
    if (!d || !sel) return
    const size = stageSize()
    const dx = (e.clientX - d.startX) / size.w
    const dy = (e.clientY - d.startY) / size.h
    const upd = useEditor.getState().update
    if (sel.kind === 'text') {
      upd((p) => ({
        ...p,
        texts: p.texts.map((x) => (x.id === sel.id
          ? { ...x, x: Math.min(Math.max(d.rect.x + dx, 0), 1 - 0.02), y: Math.min(Math.max(d.rect.y + dy, 0), 1 - 0.02) }
          : x))
      }), d.key)
      return
    }
    const next = d.mode === 'move' ? moveRect(d.rect, dx, dy) : resizeRect(d.rect, d.mode, dx, dy, sel.kind === 'zoom' ? 0.05 : 0.02)
    if (sel.kind === 'blur') upd((p) => ({ ...p, blurs: p.blurs.map((b) => (b.id === sel.id ? { ...b, rect: next } : b)) }), d.key)
    else upd((p) => ({ ...p, zooms: p.zooms.map((z) => (z.id === sel.id ? { ...z, rect: next } : z)) }), d.key)
  }

  const onUp = (e: React.PointerEvent): void => {
    if (!drag.current) return
    drag.current = null
    ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
    useEditor.getState().endGesture()
  }

  const onStageDown = useCallback((e: React.PointerEvent): void => {
    const st = useEditor.getState()
    const p = st.project
    if (!p || e.button !== 0) return
    const r = stageRef.current?.getBoundingClientRect()
    if (!r) return
    const nx = (e.clientX - r.left) / r.width
    const ny = (e.clientY - r.top) / r.height
    const src = player.currentSrc()
    const inside = (b: Rect): boolean => nx >= b.x && nx <= b.x + b.width && ny >= b.y && ny <= b.y + b.height
    const live = (a: { start: number; end: number }): boolean => src >= a.start && src <= a.end
    const tx = [...p.texts].reverse().find((x) => live(x) && inside(textBoundsNorm(x, p)))
    if (tx) { st.select({ kind: 'text', id: tx.id }); return }
    const bl = [...p.blurs].reverse().find((x) => live(x) && inside(x.rect))
    if (bl) { st.select({ kind: 'blur', id: bl.id }); return }
    const zm = [...p.zooms].reverse().find((x) => live(x) && inside(x.rect))
    if (zm && !usePlayer.getState().playing) { st.select({ kind: 'zoom', id: zm.id }); return }
    st.select(null)
  }, [])

  const box = (() => {
    if (!selection || !project) return null
    const r = selectedRect(selection)
    return r ? { rect: r, text: selection.kind === 'text' } : null
  })()

  return (
    <div ref={wrapRef} className={s.viewerWrap}>
      <video
        ref={videoRef} src={fileUrl} preload="auto" playsInline className={s.hiddenVideo}
        onError={() => player.requestDraw()}
      />
      <div ref={stageRef} className={s.stage} style={{ width: fit.w, height: fit.h }} onPointerDown={onStageDown}>
        <canvas ref={canvasRef} className={s.canvas} />
        {box && (
          <div
            className={`${s.box} ${box.text ? s.boxText : ''}`}
            style={{ left: `${box.rect.x * 100}%`, top: `${box.rect.y * 100}%`, width: `${box.rect.width * 100}%`, height: `${box.rect.height * 100}%` }}
            onPointerDown={(e) => onDown(e, 'move')} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          >
            {!box.text && HANDLES.map((h) => (
              <span
                key={h} className={`${s.handle} ${s[`h_${h}`]}`}
                onPointerDown={(e) => onDown(e, h)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
              />
            ))}
          </div>
        )}
        {editingRect && <span className={s.editBadge}>{t('viewer.editingView')}</span>}
      </div>
    </div>
  )
}
