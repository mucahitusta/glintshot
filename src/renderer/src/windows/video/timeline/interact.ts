// Pointer gestures on clips and lanes: select, move (several clips, across tracks, with snapping and ghosts),
// alt-drag duplicate, trim, fade handles, keyframe drags and marquee selection. Each gesture is one undo step.
import { addClip, fitsOnTrack, moveClip, nearestFreeStart, reidClip, trimClipEnd, trimClipStart, updateClip, newClipIds } from '@shared/comp/ops'
import { clipEnd, findClip, snapTime } from '@shared/comp/timing'
import { canPlace, type Clip, type Composition, type Ms } from '@shared/comp/types'
import { preview } from '../preview'
import { gestureKey, useEditor } from '../store'
import { pxToMs, SNAP_PX } from './geometry'
import { moveClipKeyframes, type KfGroup } from './keyframes'
import { beginTransient, clearDragUi, NONE, setTl, trackDrag, type Ghost } from './state'
import { edgeScroll, laneXAt, rowAt, rowOf, rowYAt, timeAt, view, type RowGeom } from './view'

const st = (): ReturnType<typeof useEditor.getState> => useEditor.getState()

/** Snap `t` to clip edges / markers / playhead unless snapping is off or Alt is held. */
export function snap(comp: Composition, t: Ms, ev: { altKey: boolean }, exclude: readonly string[] = []): { t: Ms; target: Ms | null } {
  const s = st()
  if (!s.snapping || ev.altKey) return { t, target: null }
  return snapTime(comp, t, pxToMs(SNAP_PX, s.timelineZoom), { exclude, playhead: s.playhead })
}

const trackById = (comp: Composition, id: string): Composition['tracks'][number] | undefined => comp.tracks.find((t) => t.id === id)

/* ------------------------------------------------------------------ move / duplicate */

export function clipPointerDown(e: React.PointerEvent, clip: Clip): void {
  if (e.button !== 0) return
  e.stopPropagation()
  const s = st()
  const mod = e.shiftKey || e.ctrlKey || e.metaKey
  setTl({ cameraKf: null })
  if (s.selection.keyframe) s.selectKeyframe(null)
  const wasSelected = s.selection.clipIds.includes(clip.id)
  if (mod) {
    s.select([clip.id], 'toggle')
    if (wasSelected) return
  } else if (!wasSelected) {
    s.select([clip.id])
  }
  const f = findClip(s.comp, clip.id)
  if (!f || f.track.locked) return

  const comp = s.comp
  const duplicate = e.altKey
  const ids = st().selection.clipIds.filter((id) => {
    const g = findClip(comp, id)
    return g !== null && !g.track.locked
  })
  const items = ids.map((id) => findClip(comp, id)).filter((g): g is NonNullable<typeof g> => g !== null).map((g) => g.clip)
  const groupStart = Math.min(...items.map((c) => c.start))
  const groupEnd = Math.max(...items.map(clipEnd))
  const primaryRow = rowOf(clip.trackId)
  const startX = laneXAt(e.clientX)
  let rowDelta = 0
  let dt = 0

  const targetRow = (c: Clip): RowGeom | undefined => {
    const origin = rowOf(c.trackId)
    if (!origin) return undefined
    const r = view.rows[origin.index + rowDelta]
    const tr = r && trackById(comp, r.trackId)
    return r && tr && !tr.locked && canPlace(tr.kind, c.type) ? r : origin
  }

  trackDrag(e, {
    move: (ev) => {
      edgeScroll(ev.clientX)
      const rawDt = pxToMs(laneXAt(ev.clientX) - startX, st().timelineZoom)
      let d = Math.max(-groupStart, rawDt)
      let guide: Ms | null = null
      const exclude = duplicate ? [] : ids
      const a = snap(comp, groupStart + d, ev, exclude)
      const b = snap(comp, groupEnd + d, ev, exclude)
      const da = a.target === null ? Infinity : Math.abs(a.t - (groupStart + d))
      const db = b.target === null ? Infinity : Math.abs(b.t - (groupEnd + d))
      if (da <= db && a.target !== null) { d = a.t - groupStart; guide = a.target }
      else if (b.target !== null) { d = b.t - groupEnd; guide = b.target }
      dt = Math.max(-groupStart, d)
      const hover = rowAt(ev.clientY)
      if (hover && primaryRow) {
        const tr = trackById(comp, hover.trackId)
        if (tr && !tr.locked && canPlace(tr.kind, clip.type)) rowDelta = hover.index - primaryRow.index
      }
      const ignore = new Set(duplicate ? [] : ids)
      const ghosts: Ghost[] = []
      for (const c of items) {
        const r = targetRow(c)
        if (!r) continue
        const tr = trackById(comp, r.trackId)
        const moved = { ...c, start: c.start + dt, trackId: r.trackId }
        ghosts.push({ id: c.id, rowIndex: r.index, start: moved.start, duration: c.duration, type: c.type, ok: !!tr && fitsOnTrack(tr, moved, ignore) })
      }
      setTl({ ghosts, guide, moving: duplicate ? NONE : ids })
    },
    end: (ev, moved, cancelled) => {
      clearDragUi()
      if (!moved) {
        if (!mod && wasSelected && st().selection.clipIds.length > 1) st().select([clip.id])
        return
      }
      if (cancelled || !ev || (dt === 0 && rowDelta === 0)) return
      let next = comp
      if (duplicate) {
        for (const c of items) {
          const r = targetRow(c)
          const tr = r && trackById(next, r.trackId)
          if (!tr) continue
          const copy: Clip = { ...reidClip(c), trackId: tr.id }
          next = addClip(next, { ...copy, start: nearestFreeStart(tr, copy, c.start + dt) })
        }
      } else {
        const order = items.slice().sort((x, y) => (dt > 0 ? y.start - x.start : x.start - y.start))
        for (const c of order) next = moveClip(next, c.id, c.start + dt, targetRow(c)?.trackId)
      }
      if (next === comp) return
      st().commit(next, { coalesceKey: gestureKey('tl-move') })
      if (duplicate) {
        const created = newClipIds(comp, next)
        if (created.length) st().select(created)
      }
    }
  })
}

/* ------------------------------------------------------------------ trim / fades */

export function trimPointerDown(e: React.PointerEvent, clip: Clip, side: 'start' | 'end'): void {
  if (e.button !== 0) return
  e.stopPropagation()
  const s = st()
  if (!s.selection.clipIds.includes(clip.id)) s.select([clip.id])
  const tx = beginTransient('tl-trim')
  const edge = side === 'start' ? clip.start : clipEnd(clip)
  const x0 = laneXAt(e.clientX)
  trackDrag(e, {
    threshold: 1,
    move: (ev) => {
      edgeScroll(ev.clientX)
      const raw = edge + pxToMs(laneXAt(ev.clientX) - x0, st().timelineZoom)
      const sn = snap(tx.base, raw, ev, [clip.id])
      setTl({ guide: sn.target })
      tx.set(side === 'start' ? trimClipStart(tx.base, clip.id, sn.t) : trimClipEnd(tx.base, clip.id, sn.t))
    },
    end: (_ev, moved, cancelled) => {
      setTl({ guide: null })
      tx.finish(moved && !cancelled)
    }
  })
}

export function fadePointerDown(e: React.PointerEvent, clip: Clip, which: 'in' | 'out'): void {
  if (e.button !== 0 || (clip.type !== 'video' && clip.type !== 'audio')) return
  e.stopPropagation()
  const tx = beginTransient('tl-fade')
  const orig = which === 'in' ? clip.fadeInMs : clip.fadeOutMs
  const x0 = laneXAt(e.clientX)
  trackDrag(e, {
    threshold: 1,
    move: (ev) => {
      const d = pxToMs(laneXAt(ev.clientX) - x0, st().timelineZoom)
      const v = Math.round(Math.min(clip.duration / 2, Math.max(0, orig + (which === 'in' ? d : -d))))
      tx.set(updateClip(tx.base, clip.id, which === 'in' ? { fadeInMs: v } : { fadeOutMs: v }))
    },
    end: (_ev, moved, cancelled) => tx.finish(moved && !cancelled)
  })
}

/* ------------------------------------------------------------------ keyframes */

export function keyframePointerDown(e: React.PointerEvent, clip: Clip, group: KfGroup): void {
  if (e.button !== 0) return
  e.stopPropagation()
  const s = st()
  const sel = s.selection.keyframe
  const already = sel && sel.clipId === clip.id ? group.refs.find((r) => r.id === sel.keyframeId) : undefined
  const first = already ?? group.refs[0]
  s.selectKeyframe({ clipId: clip.id, prop: first.prop, keyframeId: first.id })
  setTl({ cameraKf: null })
  preview.seek(clip.start + group.t)
  const tx = beginTransient('tl-kf')
  const x0 = laneXAt(e.clientX)
  trackDrag(e, {
    move: (ev) => {
      const zoom = st().timelineZoom
      let t = group.t + pxToMs(laneXAt(ev.clientX) - x0, zoom)
      const abs = clip.start + t
      const ph = st().playhead
      if (st().snapping && !ev.altKey && Math.abs(abs - ph) <= pxToMs(SNAP_PX, zoom)) t = ph - clip.start
      t = Math.round(Math.min(clip.duration, Math.max(0, t)))
      tx.set(moveClipKeyframes(tx.base, clip.id, group.refs, t))
      preview.seek(clip.start + t)
    },
    end: (_ev, moved, cancelled) => tx.finish(moved && !cancelled)
  })
}

/* ------------------------------------------------------------------ lanes: marquee / click */

export function lanePointerDown(e: React.PointerEvent): void {
  if (e.button !== 0) return
  const s = st()
  const additive = e.shiftKey || e.ctrlKey || e.metaKey
  const initial = additive ? s.selection.clipIds : []
  const x0 = laneXAt(e.clientX)
  const y0 = rowYAt(e.clientY)
  trackDrag(e, {
    threshold: 4,
    move: (ev) => {
      edgeScroll(ev.clientX)
      const x1 = laneXAt(ev.clientX)
      const y1 = rowYAt(ev.clientY)
      setTl({ marquee: { x0, y0, x1, y1 } })
      const zoom = st().timelineZoom
      const [tl, tr] = [pxToMs(Math.min(x0, x1), zoom), pxToMs(Math.max(x0, x1), zoom)]
      const [yt, yb] = [Math.min(y0, y1), Math.max(y0, y1)]
      const comp = st().comp
      const hit: string[] = [...initial]
      for (const r of view.rows) {
        if (r.top + r.height < yt || r.top > yb) continue
        const track = trackById(comp, r.trackId)
        if (!track || track.locked) continue
        for (const c of track.clips) if (c.start < tr && clipEnd(c) > tl && !hit.includes(c.id)) hit.push(c.id)
      }
      st().select(hit)
    },
    end: (ev, moved) => {
      setTl({ marquee: null })
      if (moved || !ev) return
      if (!additive) st().clearSelection()
      setTl({ cameraKf: null })
      preview.seek(timeAt(ev.clientX))
    }
  })
}
