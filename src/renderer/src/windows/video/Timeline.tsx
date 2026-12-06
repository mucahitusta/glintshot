import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize2 } from 'lucide-react'
import { outputDurationMs, outputToSourceTime } from '@shared/video/filtergraph'
import type { VideoProject } from '@shared/video/project'
import {
  MAX_PX_PER_SEC, MIN_PX_PER_SEC, clamp, clampPxPerSec, clipOutputSpan, fitPxPerSec, formatTime, moveClip, msToPx, pxToMs,
  rulerTicks, segmentLayout, snapSpan, snapThresholdMs, snapTime, trimClip, trimSegment, zoomAround, type SegmentLayout
} from '@shared/video/timeline'
import { IconButton, Slider } from '@renderer/ui'
import { player, usePlayer } from './player'
import { newGestureKey, useEditor, type ItemKind } from './store'
import { TimelineToolbar } from './TimelineToolbar'
import { THUMB_H, useThumbnails, type Thumbs } from './thumbs'
import s from './video.module.css'

const SEG_H = 58
const SNAP_PX = 8
const EDGE_PX = 7

type Track = 'zoom' | 'blur' | 'text'
interface ClipView { id: string; track: Track; start: number; end: number; label: string }

const speedLabel = (v: number): string => `${Number.isInteger(v) ? v : Number(v.toFixed(2))}×`

/** Collect output-time edges that dragged items snap to. */
function snapTargets(project: VideoProject, layout: SegmentLayout[], skipId: string | null): number[] {
  const out: number[] = [usePlayer.getState().outMs, 0, outputDurationMs(project)]
  for (const l of layout) out.push(l.outStart, l.outEnd)
  const add = (id: string, start: number, end: number): void => {
    if (id === skipId) return
    const span = clipOutputSpan(project, start, end)
    if (span) out.push(span.start, span.end)
  }
  project.zooms.forEach((c) => add(c.id, c.start, c.end))
  project.blurs.forEach((c) => add(c.id, c.start, c.end))
  project.texts.forEach((c) => add(c.id, c.start, c.end))
  return out
}

function Playhead({ pxPerSec }: { pxPerSec: number }): React.JSX.Element {
  const outMs = usePlayer((st) => st.outMs)
  return (
    <div className={s.playhead} style={{ transform: `translateX(${msToPx(outMs, pxPerSec)}px)` }}>
      <span className={s.playheadHead} />
    </div>
  )
}

/** Sticky canvas that paints the thumbnails of the visible part of the segment track. */
function FilmCanvas(props: {
  layout: SegmentLayout[]; thumbs: Thumbs; durationMs: number; pxPerSec: number; viewportW: number
  scrollRef: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const { layout, thumbs, durationMs, pxPerSec, viewportW, scrollRef } = props
  const ref = useRef<HTMLCanvasElement>(null)
  const paint = useCallback(() => {
    const c = ref.current
    const sc = scrollRef.current
    if (!c || !sc || viewportW <= 0) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(viewportW * dpr)
    const h = Math.round(SEG_H * dpr)
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, viewportW, SEG_H)
    const left = sc.scrollLeft
    const ty = (SEG_H - THUMB_H) / 2
    for (const seg of layout) {
      const x0 = msToPx(seg.outStart, pxPerSec) - left
      const x1 = msToPx(seg.outEnd, pxPerSec) - left
      if (x1 < 0 || x0 > viewportW) continue
      ctx.save()
      ctx.beginPath()
      ctx.rect(Math.max(0, x0), 0, Math.min(viewportW, x1) - Math.max(0, x0), SEG_H)
      ctx.clip()
      ctx.fillStyle = '#20242d'
      ctx.fillRect(x0, 0, x1 - x0, SEG_H)
      if (thumbs.count > 0 && thumbs.tw > 0) {
        const first = Math.max(0, Math.floor((0 - x0) / thumbs.tw))
        for (let i = first; x0 + i * thumbs.tw < Math.min(viewportW, x1); i++) {
          const tx = x0 + i * thumbs.tw
          const centerOut = seg.outStart + pxToMs(i * thumbs.tw + thumbs.tw / 2, pxPerSec)
          const src = clamp(seg.start + (centerOut - seg.outStart) * seg.speed, 0, durationMs - 1)
          const idx = clamp(Math.floor((src / durationMs) * thumbs.count), 0, thumbs.count - 1)
          const f = thumbs.frames[idx]
          if (f && f.width > 0) ctx.drawImage(f, tx, ty, thumbs.tw, THUMB_H)
        }
      }
      ctx.restore()
    }
  }, [layout, thumbs, durationMs, pxPerSec, viewportW, scrollRef])

  useEffect(() => { paint() }, [paint, thumbs.version])
  useEffect(() => {
    const sc = scrollRef.current
    if (!sc) return
    let raf = 0
    const onScroll = (): void => {
      if (raf) return
      raf = requestAnimationFrame(() => { raf = 0; paint() })
    }
    sc.addEventListener('scroll', onScroll, { passive: true })
    return () => { sc.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf) }
  }, [paint, scrollRef])

  return <canvas ref={ref} className={s.film} style={{ width: viewportW, height: SEG_H }} />
}

export function Timeline(): React.JSX.Element {
  const { t } = useTranslation('video')
  const project = useEditor((st) => st.project)!
  const fileUrl = useEditor((st) => st.fileUrl)
  const selection = useEditor((st) => st.selection)
  const [pxPerSec, setPxPerSec] = useState(100)
  const [viewportW, setViewportW] = useState(0)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [snapAt, setSnapAt] = useState<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const fitted = useRef(false)
  const ppsRef = useRef(pxPerSec)
  ppsRef.current = pxPerSec

  const layout = useMemo(() => segmentLayout(project), [project])
  const total = useMemo(() => outputDurationMs(project), [project])
  const thumbs = useThumbnails(fileUrl, project.durationMs, project.width / project.height)
  const contentW = Math.max(viewportW, msToPx(total, pxPerSec) + 160)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = (): void => setViewportW(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (fitted.current || viewportW <= 0 || total <= 0) return
    fitted.current = true
    setPxPerSec(fitPxPerSec(viewportW - 160, total))
  }, [viewportW, total])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let raf = 0
    const onScroll = (): void => {
      if (raf) return
      raf = requestAnimationFrame(() => { raf = 0; setScrollLeft(el.scrollLeft) })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => { el.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf) }
  }, [])

  // Ctrl/Cmd + wheel zooms around the cursor; a plain wheel scrolls horizontally.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const r = el.getBoundingClientRect()
        const next = zoomAround(ppsRef.current, ppsRef.current * Math.exp(-e.deltaY * 0.0018), el.scrollLeft, e.clientX - r.left)
        setPxPerSec(next.pxPerSec)
        requestAnimationFrame(() => { el.scrollLeft = next.scrollLeft })
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // keep the playhead in view while playing
  useEffect(() => {
    return usePlayer.subscribe((st, prev) => {
      const el = scrollRef.current
      if (!el || !st.playing || st.outMs === prev.outMs) return
      const x = msToPx(st.outMs, ppsRef.current)
      if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.15)
    })
  }, [])

  const setZoom = (next: number): void => {
    const el = scrollRef.current
    if (!el) { setPxPerSec(clampPxPerSec(next)); return }
    const z = zoomAround(pxPerSec, next, el.scrollLeft, el.clientWidth / 2)
    setPxPerSec(z.pxPerSec)
    requestAnimationFrame(() => { el.scrollLeft = z.scrollLeft })
  }

  const outFromClient = useCallback((clientX: number): number => {
    const r = contentRef.current?.getBoundingClientRect()
    return pxToMs(clientX - (r?.left ?? 0), ppsRef.current)
  }, [])

  /* ---- scrubbing ---- */
  const startScrub = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const targets = snapTargets(useEditor.getState().project!, segmentLayout(useEditor.getState().project!), null).slice(1)
    const seek = (clientX: number): void => {
      const raw = clamp(outFromClient(clientX), 0, total)
      const sn = snapTime(raw, targets, snapThresholdMs(SNAP_PX, ppsRef.current))
      player.seekOut(sn.ms)
    }
    seek(e.clientX)
    const move = (ev: PointerEvent): void => seek(ev.clientX)
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /* ---- generic drag helper ---- */
  const drag = (e: React.PointerEvent, onMove: (ev: PointerEvent) => void): void => {
    e.stopPropagation()
    e.preventDefault()
    const move = (ev: PointerEvent): void => onMove(ev)
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setSnapAt(null)
      useEditor.getState().endGesture()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /* ---- segment interactions ---- */
  const onSegDown = (e: React.PointerEvent, seg: SegmentLayout): void => {
    if (e.button !== 0) return
    useEditor.getState().select({ kind: 'segment', id: seg.id })
    startScrub(e)
  }

  const onSegEdge = (e: React.PointerEvent, seg: SegmentLayout, edge: 'start' | 'end'): void => {
    if (e.button !== 0) return
    useEditor.getState().select({ kind: 'segment', id: seg.id })
    const x0 = e.clientX
    const key = newGestureKey('trim')
    const origEdge = edge === 'start' ? seg.start : seg.end
    drag(e, (ev) => {
      const deltaOut = pxToMs(ev.clientX - x0, ppsRef.current)
      const next = origEdge + deltaOut * seg.speed
      useEditor.getState().update((p) => ({ ...p, segments: trimSegment(p.segments, seg.id, edge, next, p.durationMs) }), key)
    })
  }

  /* ---- effect clip interactions ---- */
  const onClipDown = (e: React.PointerEvent, kind: Track, id: string, mode: 'move' | 'start' | 'end'): void => {
    if (e.button !== 0) return
    const st = useEditor.getState()
    const p0 = st.project!
    const list = kind === 'zoom' ? p0.zooms : kind === 'blur' ? p0.blurs : p0.texts
    const orig = list.find((c) => c.id === id)
    if (!orig) return
    st.select({ kind, id })
    const span0 = clipOutputSpan(p0, orig.start, orig.end)
    if (!span0) return
    const layout0 = segmentLayout(p0)
    const targets = snapTargets(p0, layout0, id)
    const thr = snapThresholdMs(SNAP_PX, ppsRef.current)
    const pointer0 = outFromClient(e.clientX)
    const key = newGestureKey(kind)
    const apply = (range: { start: number; end: number }): void => {
      useEditor.getState().update((p) => {
        const map = <T extends { id: string }>(arr: T[]): T[] => arr.map((c) => (c.id === id ? { ...c, ...range } : c))
        return kind === 'zoom' ? { ...p, zooms: map(p.zooms) } : kind === 'blur' ? { ...p, blurs: map(p.blurs) } : { ...p, texts: map(p.texts) }
      }, key)
    }
    drag(e, (ev) => {
      const pointer = outFromClient(ev.clientX)
      if (mode === 'move') {
        const delta = pointer - pointer0
        const sn = snapSpan(span0.start + delta, span0.end + delta, targets, thr)
        setSnapAt(sn.target)
        const dSrc = outputToSourceTime(p0, sn.start) - outputToSourceTime(p0, span0.start)
        apply(moveClip(orig, dSrc, p0.durationMs))
      } else {
        const sn = snapTime(clamp(pointer, 0, total), targets, thr)
        setSnapAt(sn.target)
        apply(trimClip(orig, mode, outputToSourceTime(p0, sn.ms), p0.durationMs))
      }
    })
  }

  const clips: ClipView[] = useMemo(() => [
    ...project.zooms.map((z): ClipView => ({
      id: z.id, track: 'zoom', start: z.start, end: z.end,
      label: `${Number((1 / Math.max(z.rect.width, z.rect.height, 0.05)).toFixed(1))}×`
    })),
    ...project.blurs.map((b): ClipView => ({ id: b.id, track: 'blur', start: b.start, end: b.end, label: b.kind === 'blur' ? t('tracks.blurLabel') : t('tracks.pixelateLabel') })),
    ...project.texts.map((x): ClipView => ({ id: x.id, track: 'text', start: x.start, end: x.end, label: x.text.split('\n')[0] || t('tracks.textLabel') }))
  ], [project.zooms, project.blurs, project.texts, t])

  const ticks = useMemo(
    () => rulerTicks(pxPerSec, pxToMs(Math.max(0, scrollLeft - 120), pxPerSec), pxToMs(scrollLeft + viewportW + 120, pxPerSec)),
    [pxPerSec, scrollLeft, viewportW]
  )

  const isSel = (kind: ItemKind, id: string): boolean => selection?.kind === kind && selection.id === id
  const trackRow = (track: Track): React.JSX.Element => (
    <div className={s.trackRow}>
      {clips.filter((c) => c.track === track).map((c) => {
        const span = clipOutputSpan(project, c.start, c.end)
        if (!span) return null
        const left = msToPx(span.start, pxPerSec)
        const width = Math.max(6, msToPx(span.end - span.start, pxPerSec))
        return (
          <div
            key={c.id} className={`${s.clip} ${s[`clip_${track}`]} ${isSel(track, c.id) ? s.clipSel : ''}`}
            style={{ left, width }} onPointerDown={(e) => onClipDown(e, track, c.id, 'move')}
          >
            <span className={s.clipEdge} style={{ width: EDGE_PX }} onPointerDown={(e) => onClipDown(e, track, c.id, 'start')} />
            <span className={s.clipLabel}>{c.label}</span>
            <span className={`${s.clipEdge} ${s.clipEdgeEnd}`} style={{ width: EDGE_PX }} onPointerDown={(e) => onClipDown(e, track, c.id, 'end')} />
          </div>
        )
      })}
    </div>
  )

  return (
    <div className={s.timeline}>
      <div className={s.tlTools}>
        <TimelineToolbar />
        <span className={s.tlSpacer} />
        <span className={s.tlZoomLabel}>{t('timeline.zoom')}</span>
        <div className={s.tlSlider}>
          <Slider
            value={Math.log(pxPerSec)} min={Math.log(MIN_PX_PER_SEC)} max={Math.log(MAX_PX_PER_SEC)} step={0.01} format={null}
            onChange={(v) => setZoom(Math.exp(v))} aria-label={t('timeline.zoom')}
          />
        </div>
        <IconButton aria-label={t('timeline.fit')} size="sm" onClick={() => { setPxPerSec(fitPxPerSec(viewportW - 160, total)); if (scrollRef.current) scrollRef.current.scrollLeft = 0 }}>
          <Maximize2 size={16} strokeWidth={1.75} />
        </IconButton>
      </div>
      <div className={s.tlBody}>
        <div className={s.tlLabels}>
          <div className={s.tlLabelRuler} />
          <div className={s.tlLabel} style={{ height: SEG_H }}>{t('tracks.video')}</div>
          <div className={`${s.tlLabel} ${s.lblZoom}`}>{t('tracks.zoom')}</div>
          <div className={`${s.tlLabel} ${s.lblBlur}`}>{t('tracks.blur')}</div>
          <div className={`${s.tlLabel} ${s.lblText}`}>{t('tracks.text')}</div>
        </div>
        <div ref={scrollRef} className={s.tlScroll}>
          <div ref={contentRef} className={s.tlContent} style={{ width: contentW }} onPointerDown={(e) => { useEditor.getState().select(null); startScrub(e) }}>
            <div className={s.ruler}>
              {ticks.map((tk) => (
                <div key={tk.ms} className={tk.major ? s.tickMajor : s.tickMinor} style={{ left: msToPx(tk.ms, pxPerSec) }}>
                  {tk.label && <span>{tk.label}</span>}
                </div>
              ))}
            </div>
            <div className={s.segRow} style={{ height: SEG_H }}>
              <FilmCanvas layout={layout} thumbs={thumbs} durationMs={project.durationMs} pxPerSec={pxPerSec} viewportW={viewportW} scrollRef={scrollRef} />
              {layout.map((seg) => (
                <div
                  key={seg.id} className={`${s.segBlock} ${isSel('segment', seg.id) ? s.segSel : ''}`}
                  style={{ left: msToPx(seg.outStart, pxPerSec), width: msToPx(seg.outEnd - seg.outStart, pxPerSec) }}
                  onPointerDown={(e) => { e.stopPropagation(); onSegDown(e, seg) }}
                  title={`${formatTime(seg.outStart)} – ${formatTime(seg.outEnd)}`}
                >
                  <span className={s.segEdge} style={{ width: EDGE_PX }} onPointerDown={(e) => onSegEdge(e, seg, 'start')} />
                  {seg.speed !== 1 && <span className={s.speedBadge}>{speedLabel(seg.speed)}</span>}
                  <span className={`${s.segEdge} ${s.segEdgeEnd}`} style={{ width: EDGE_PX }} onPointerDown={(e) => onSegEdge(e, seg, 'end')} />
                </div>
              ))}
            </div>
            {trackRow('zoom')}
            {trackRow('blur')}
            {trackRow('text')}
            {snapAt !== null && <div className={s.snapLine} style={{ left: msToPx(snapAt, pxPerSec) }} />}
            <Playhead pxPerSec={pxPerSec} />
          </div>
        </div>
      </div>
    </div>
  )
}
