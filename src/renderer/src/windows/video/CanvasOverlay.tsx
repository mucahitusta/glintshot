// Direct manipulation of the selected visual layer on the viewer: drag to move, corner handles to scale, the top
// handle to rotate. Values are written at the playhead through ops (a keyframe when the property is animated), one
// undo step per drag. The layer centre snaps to the canvas centre lines (hold Alt to disable).
import { memo, useMemo, useRef, useState } from 'react'
import { setKeyframe, valueAt } from '@shared/comp/animate'
import { evaluate, type RenderLayer } from '@shared/comp/evaluate'
import { setTransformValue, updateClip } from '@shared/comp/ops'
import { clipEnd, findClip } from '@shared/comp/timing'
import type { Animated, Clip, Composition, Ms, RegionClip, TransformProp } from '@shared/comp/types'
import { groupBox, layerBox, type LayerBox } from './compositor'
import { gestureKey, useEditor } from './store'
import s from './editor.module.css'

const SNAP_PX = 6
type Mode = 'move' | 'scale' | 'rotate'

interface Drag {
  mode: Mode
  key: string
  clipId: string
  rel: Ms
  px: number
  py: number
  /** box centre in client px */
  cx: number
  cy: number
  /** composition px of one normalized unit of the layer's group (x, y), camera included */
  unitX: number
  unitY: number
  x0: number
  y0: number
  scale0: number
  rot0: number
  rect0: { x: number; y: number; width: number; height: number } | null
}

const setAt = (a: Animated, v: number, rel: Ms): Animated => (a.keyframes.length ? setKeyframe(a, rel, v) : { ...a, value: v })

function writeTransform(comp: Composition, clipId: string, values: Partial<Record<TransformProp, number>>, rel: Ms): Composition {
  let out = comp
  for (const [prop, v] of Object.entries(values) as [TransformProp, number][]) out = setTransformValue(out, clipId, prop, v, rel)
  return out
}

function writeRect(comp: Composition, clip: RegionClip, r: { x: number; y: number; width: number; height: number }, rel: Ms): Composition {
  return updateClip(comp, clip.id, {
    rect: { x: setAt(clip.rect.x, r.x, rel), y: setAt(clip.rect.y, r.y, rel), width: setAt(clip.rect.width, r.width, rel), height: setAt(clip.rect.height, r.height, rel) }
  })
}

function mediaSizeOf(comp: Composition, layer: RenderLayer): { width: number; height: number } | null {
  if (layer.kind !== 'video' && layer.kind !== 'image') return null
  const a = comp.assets[layer.assetId]
  return a && a.width > 0 && a.height > 0 ? { width: a.width, height: a.height } : null
}

interface Props {
  /** CSS px per composition px */
  k: number
}

function CanvasOverlayImpl({ k }: Props): React.JSX.Element | null {
  const comp = useEditor((st) => st.comp)
  const playhead = useEditor((st) => st.playhead)
  const playing = useEditor((st) => st.playing)
  const selId = useEditor((st) => (st.selection.clipIds.length === 1 ? st.selection.clipIds[0] : null))
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false })
  const drag = useRef<Drag | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  const found = selId ? findClip(comp, selId) : null
  const visible = !!found && !playing && playhead >= found.clip.start && playhead < clipEnd(found.clip) && !found.track.hidden
  const frame = useMemo(() => (visible ? evaluate(comp, playhead) : null), [visible, comp, playhead])
  const layer = frame?.layers.find((l) => l.clipId === selId) ?? null
  const box: LayerBox | null = frame && layer ? layerBox(frame, layer, comp.width, comp.height, mediaSizeOf(comp, layer)) : null
  if (!found || !frame || !layer || !box || found.track.locked) return null
  const clip: Clip = found.clip

  const begin = (mode: Mode) => (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const el = boxRef.current
    if (!el) return
    el.setPointerCapture(e.pointerId)
    const holder = el.parentElement?.getBoundingClientRect()
    const gb = groupBox(frame, layer.group, comp.width, comp.height)
    const cam = layer.group === 'video' ? frame.camera.scale : 1
    const rel = Math.min(Math.max(0, playhead - clip.start), clip.duration)
    const tf = clip.transform
    drag.current = {
      mode, key: gestureKey(`canvas-${mode}`), clipId: clip.id, rel, px: e.clientX, py: e.clientY,
      cx: (holder?.left ?? 0) + box.cx * k, cy: (holder?.top ?? 0) + box.cy * k,
      unitX: layer.kind === 'region' ? comp.width : gb.w * cam, unitY: layer.kind === 'region' ? comp.height : gb.h * cam,
      x0: valueAt(tf.x, rel), y0: valueAt(tf.y, rel), scale0: valueAt(tf.scale, rel), rot0: valueAt(tf.rotation, rel),
      rect0: layer.kind === 'region' ? { ...layer.rect } : null
    }
  }

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const st = useEditor.getState()
    const cur = findClip(st.comp, d.clipId)
    if (!cur) return
    const snap = st.snapping && !e.altKey
    if (d.mode === 'move') {
      const dx = (e.clientX - d.px) / k / d.unitX
      const dy = (e.clientY - d.py) / k / d.unitY
      if (d.rect0 && cur.clip.type === 'region') {
        let x = d.rect0.x + dx
        let y = d.rect0.y + dy
        const cxN = x + d.rect0.width / 2
        const cyN = y + d.rect0.height / 2
        const v = snap && Math.abs(cxN - 0.5) * d.unitX * k < SNAP_PX
        const h = snap && Math.abs(cyN - 0.5) * d.unitY * k < SNAP_PX
        if (v) x = 0.5 - d.rect0.width / 2
        if (h) y = 0.5 - d.rect0.height / 2
        setGuides({ v, h })
        st.applyWith({ coalesceKey: d.key }, writeRect, cur.clip, { ...d.rect0, x, y }, d.rel)
        return
      }
      let x = d.x0 + dx
      let y = d.y0 + dy
      const v = snap && Math.abs(x - 0.5) * d.unitX * k < SNAP_PX
      const h = snap && Math.abs(y - 0.5) * d.unitY * k < SNAP_PX
      if (v) x = 0.5
      if (h) y = 0.5
      setGuides({ v, h })
      st.applyWith({ coalesceKey: d.key }, writeTransform, d.clipId, { x, y }, d.rel)
      return
    }
    const r0 = Math.hypot(d.px - d.cx, d.py - d.cy)
    const r1 = Math.hypot(e.clientX - d.cx, e.clientY - d.cy)
    if (d.mode === 'scale') {
      if (r0 < 1) return
      const ratio = Math.max(0.01, r1 / r0)
      if (d.rect0 && cur.clip.type === 'region') {
        const w = Math.min(1, d.rect0.width * ratio)
        const h = Math.min(1, d.rect0.height * ratio)
        const cx = d.rect0.x + d.rect0.width / 2
        const cy = d.rect0.y + d.rect0.height / 2
        st.applyWith({ coalesceKey: d.key }, writeRect, cur.clip, { x: cx - w / 2, y: cy - h / 2, width: w, height: h }, d.rel)
        return
      }
      st.applyWith({ coalesceKey: d.key }, writeTransform, d.clipId, { scale: Math.round(d.scale0 * ratio * 1000) / 1000 }, d.rel)
      return
    }
    const a0 = Math.atan2(d.py - d.cy, d.px - d.cx)
    const a1 = Math.atan2(e.clientY - d.cy, e.clientX - d.cx)
    let rot = d.rot0 + ((a1 - a0) * 180) / Math.PI
    rot = e.shiftKey ? Math.round(rot / 15) * 15 : Math.round(rot * 10) / 10
    st.applyWith({ coalesceKey: d.key }, writeTransform, d.clipId, { rotation: rot }, d.rel)
  }

  const end = (e: React.PointerEvent): void => {
    if (!drag.current) return
    drag.current = null
    boxRef.current?.releasePointerCapture(e.pointerId)
    setGuides({ v: false, h: false })
    useEditor.getState().endGesture()
  }

  const isRegion = layer.kind === 'region'
  return (
    <div className={s.overlay}>
      {guides.v && <div className={s.guideV} />}
      {guides.h && <div className={s.guideH} />}
      <div
        ref={boxRef} className={s.selBox}
        style={{
          left: (box.cx - box.w / 2) * k, top: (box.cy - box.h / 2) * k, width: Math.max(4, box.w * k), height: Math.max(4, box.h * k),
          transform: box.rotation ? `rotate(${box.rotation}deg)` : undefined
        }}
        onPointerDown={begin('move')} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end}
      >
        {(['hNw', 'hNe', 'hSe', 'hSw'] as const).map((h) => (
          <div key={h} className={`${s.handle} ${s[h]}`} onPointerDown={begin('scale')} />
        ))}
        {!isRegion && <div className={s.rotate} onPointerDown={begin('rotate')} />}
      </div>
    </div>
  )
}

export const CanvasOverlay = memo(CanvasOverlayImpl)
