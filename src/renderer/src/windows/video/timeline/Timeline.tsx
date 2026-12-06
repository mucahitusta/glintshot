// The editor timeline: toolbar, ruler with markers and playhead, an optional Camera keyframe row, and one row per
// track (header + lane; top row = top layer, subtitle and audio tracks below the visual ones). One scroll area holds
// everything so headers (sticky left) and the ruler (sticky top) stay aligned; time always flows left -> right.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { compositionDuration } from '@shared/comp/timing'
import { isVisualTrack, type Composition, type Track } from '@shared/comp/types'
import { MAX_TIMELINE_ZOOM, MIN_TIMELINE_ZOOM, useEditor } from '../store'
import { BOTTOM_PAD, CAMERA_ROW_H, displayOrder, HEAD_W, msToPx, pxToMs, ROW_H, RULER_H } from './geometry'
import { CameraRow } from './CameraRow'
import { ContextMenu } from './ContextMenu'
import { lanePointerDown } from './interact'
import { cameraAnimated } from './keyframes'
import { openLaneMenu } from './menus'
import { Overlay } from './Overlay'
import { MarkerLines, PlayheadLine, Ruler } from './Ruler'
import { setTl } from './state'
import { Toolbar } from './Toolbar'
import { TrackRow } from './TrackRow'
import { dropOnLane, isLaneDrag } from './drop'
import { emitView, timeAt, view, type RowGeom } from './view'
import css from './timeline.module.css'

function trackHasAudio(track: Track, comp: Composition): boolean {
  if (track.kind === 'audio') return true
  if (!isVisualTrack(track.kind)) return false
  return track.clips.some((c) => c.type === 'video' && !!comp.assets[c.assetId]?.hasAudio)
}

/** Zoom so the whole composition fits the visible lanes. */
function fitZoom(): void {
  const st = useEditor.getState()
  const dur = compositionDuration(st.comp)
  const lanes = Math.max(100, view.width - HEAD_W - 48)
  const z = dur > 0 ? lanes / (dur / 1000) : 80
  zoomAnchor = { t: 0, vx: 0 }
  st.setTimelineZoom(Math.min(MAX_TIMELINE_ZOOM, Math.max(MIN_TIMELINE_ZOOM, z)))
  if (useEditor.getState().timelineZoom === st.timelineZoom) {
    zoomAnchor = null
    if (view.el) view.el.scrollLeft = 0
  }
}

/** Pending zoom anchor (time under the cursor and its viewport x) set by Ctrl+wheel. */
let zoomAnchor: { t: number; vx: number } | null = null

function TimelineImpl(): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const comp = useEditor((s) => s.comp)
  const zoom = useEditor((s) => s.timelineZoom)
  const selectedIds = useEditor((s) => s.selection.clipIds)
  const selKf = useEditor((s) => s.selection.keyframe)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [vw, setVw] = useState(0)
  const prevZoom = useRef(zoom)

  const rows = useMemo(() => displayOrder(comp.tracks), [comp.tracks])
  const showCamera = cameraAnimated(comp)
  const rowsTop = RULER_H + (showCamera ? CAMERA_ROW_H : 0)
  const geoms = useMemo<RowGeom[]>(() => {
    let y = 0
    return rows.map((tr, index) => {
      const g = { trackId: tr.id, kind: tr.kind, locked: tr.locked, index, top: y, height: ROW_H[tr.kind] }
      y += g.height
      return g
    })
  }, [rows])
  const rowsH = geoms.reduce((h, g) => h + g.height, 0)
  const duration = compositionDuration(comp)
  const laneVisible = Math.max(0, vw - HEAD_W)
  const lanesW = Math.max(laneVisible, Math.ceil(msToPx(duration, zoom) + Math.max(laneVisible * 0.6, 200)))

  useLayoutEffect(() => {
    view.rows = geoms
    view.rowsTop = rowsTop
    emitView()
  }, [geoms, rowsTop])

  // keep the scroll element and size in the shared view
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    view.el = el
    const measure = (): void => {
      view.width = el.clientWidth
      view.scrollLeft = el.scrollLeft
      setVw(el.clientWidth)
      emitView()
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => { ro.disconnect(); if (view.el === el) view.el = null }
  }, [])

  // zoom anchoring: the cursor (Ctrl+wheel), else the playhead when visible, else the left edge
  useLayoutEffect(() => {
    const el = scrollRef.current
    const old = prevZoom.current
    prevZoom.current = zoom
    if (!el || old === zoom) return
    let next: number
    if (zoomAnchor) {
      next = msToPx(zoomAnchor.t, zoom) - zoomAnchor.vx
      zoomAnchor = null
    } else {
      const ph = useEditor.getState().playhead
      const phOld = msToPx(ph, old) - el.scrollLeft
      next = phOld >= 0 && phOld <= el.clientWidth - HEAD_W ? msToPx(ph, zoom) - phOld : msToPx(pxToMs(el.scrollLeft, old), zoom)
    }
    el.scrollLeft = Math.max(0, next)
    view.scrollLeft = el.scrollLeft
    emitView()
  }, [zoom])

  // wheel: Ctrl/Cmd zooms around the cursor, Shift scrolls horizontally, plain wheel scrolls vertically
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const st = useEditor.getState()
        const vx = e.clientX - el.getBoundingClientRect().left - HEAD_W
        zoomAnchor = { t: pxToMs(el.scrollLeft + Math.max(0, vx), st.timelineZoom), vx: Math.max(0, vx) }
        st.setTimelineZoom(st.timelineZoom * Math.exp(-e.deltaY * 0.0025))
        if (useEditor.getState().timelineZoom === st.timelineZoom) zoomAnchor = null
      } else if (e.shiftKey) {
        e.preventDefault()
        el.scrollLeft += e.deltaY || e.deltaX
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // keep the playhead visible while playing
  useEffect(() => useEditor.subscribe((s, prev) => {
    if (!s.playing || s.playhead === prev.playhead) return
    const el = scrollRef.current
    if (!el) return
    const x = msToPx(s.playhead, s.timelineZoom)
    const w = el.clientWidth - HEAD_W
    if (x > el.scrollLeft + w - 24 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - w * 0.1)
  }), [])

  const onScroll = useCallback((): void => {
    const el = scrollRef.current
    if (!el) return
    view.scrollLeft = el.scrollLeft
    emitView()
  }, [])

  const contentH = rowsTop + rowsH + BOTTOM_PAD
  return (
    <div className={css.tl}>
      <Toolbar onFit={fitZoom} />
      <div
        ref={scrollRef} className={css.scroll} dir="ltr" onScroll={onScroll} tabIndex={-1}
        aria-label={t('lanes')}
      >
        <div className={css.content} style={{ width: HEAD_W + lanesW, minHeight: '100%', height: contentH }}>
          <div className={css.rulerRow} style={{ width: HEAD_W + lanesW, height: RULER_H }}>
            <div className={css.corner} style={{ width: HEAD_W }}>{t('tracks', { count: rows.length })}</div>
            <Ruler width={lanesW} zoom={zoom} fps={comp.fps} markers={comp.markers} />
          </div>
          {showCamera && <CameraRow camera={comp.camera} zoom={zoom} width={lanesW} />}
          {rows.map((tr) => (
            <TrackRow
              key={tr.id} track={tr} height={ROW_H[tr.kind]} width={lanesW} zoom={zoom}
              hasAudio={trackHasAudio(tr, comp)} selectedIds={selectedIds} selKf={selKf} assets={comp.assets}
            />
          ))}
          <div className={css.fill} style={{ minHeight: BOTTOM_PAD, height: `calc(100% - ${rowsTop + rowsH}px)` }}>
            <div className={css.fillHead} style={{ width: HEAD_W }} />
            <div
              className={css.lane} style={{ width: lanesW }}
              onPointerDown={lanePointerDown}
              onContextMenu={(e) => openLaneMenu(e, timeAt(e.clientX))}
              onDragOver={(e) => { if (isLaneDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
              onDrop={(e) => {
                if (!isLaneDrag(e.dataTransfer)) return
                e.preventDefault()
                e.stopPropagation()
                setTl({ drop: null })
                const last = rows[rows.length - 1]
                void dropOnLane(e.dataTransfer, last?.id ?? '', timeAt(e.clientX))
              }}
            >
              {rows.length === 0 && <span className={css.emptyHint}>{t('emptyHint')}</span>}
            </div>
          </div>
          <MarkerLines markers={comp.markers} zoom={zoom} left={HEAD_W} top={RULER_H} />
          <Overlay top={rowsTop} width={lanesW} height={rowsH} />
          <PlayheadLine zoom={zoom} left={HEAD_W} top={RULER_H} />
        </div>
      </div>
      <ContextMenu />
    </div>
  )
}

export const Timeline = memo(TimelineImpl)
