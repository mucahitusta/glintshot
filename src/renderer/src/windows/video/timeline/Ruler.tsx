// The time ruler (adaptive ticks for the visible range, frames at high zoom), click/drag scrubbing, the playhead
// head, and markers (click to seek, drag to move, double-click to rename, right-click for a menu). Also the
// playhead line drawn over the lanes.
import { memo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { snapTime } from '@shared/comp/timing'
import { updateMarker } from '@shared/comp/ops'
import type { Marker } from '@shared/comp/types'
import { formatTimecode } from '../format'
import { preview } from '../preview'
import { useEditor } from '../store'
import { formatTick, msToPx, pxToMs, SNAP_PX, tickSpec } from './geometry'
import { openMarkerMenu } from './menus'
import { beginTransient, setTl, trackDrag, useTl } from './state'
import { edgeScroll, laneXAt, onView, timeAt, view } from './view'
import css from './timeline.module.css'

const getScroll = (): number => view.scrollLeft
const getWidth = (): number => view.width

function scrubTo(clientX: number, ev: { altKey: boolean; shiftKey: boolean }): void {
  const st = useEditor.getState()
  let t = timeAt(clientX)
  if (st.snapping && !ev.altKey && ev.shiftKey) t = snapTime(st.comp, t, pxToMs(SNAP_PX, st.timelineZoom)).t
  preview.seek(t)
}

/** Click/drag on the ruler (or the playhead head) scrubs; Shift snaps to edges and markers. */
function startScrub(e: React.PointerEvent): void {
  if (e.button !== 0) return
  e.preventDefault()
  preview.pause()
  setTl({ cameraKf: null })
  scrubTo(e.clientX, e)
  trackDrag(e, {
    threshold: 0,
    move: (ev) => { edgeScroll(ev.clientX); scrubTo(ev.clientX, ev) },
    end: () => undefined
  })
}

const MarkerView = memo(function MarkerView({ marker, zoom, editing }: { marker: Marker; zoom: number; editing: boolean }): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const x = msToPx(marker.t, zoom)
  const name = marker.label || t('marker.unnamed')
  if (editing) {
    return (
      <input
        className={css.markerInput} style={{ left: x + 6 }} defaultValue={marker.label} autoFocus dir="auto"
        aria-label={t('marker.name')} placeholder={t('marker.unnamed')}
        onFocus={(e) => e.currentTarget.select()}
        onPointerDown={(e) => e.stopPropagation()}
        onBlur={(e) => {
          const v = e.currentTarget.value.trim()
          if (v !== marker.label) useEditor.getState().apply(updateMarker, marker.id, { label: v })
          setTl({ editingMarker: null })
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') { e.currentTarget.value = marker.label; e.currentTarget.blur() }
        }}
      />
    )
  }
  return (
    <>
      <button
        type="button" className={css.marker} style={{ left: x, ['--mk' as string]: marker.color }}
        aria-label={t('marker.aria', { name })} title={`${name} — ${t('marker.hint')}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.stopPropagation()
          const tx = beginTransient('tl-marker')
          const x0 = laneXAt(e.clientX)
          trackDrag(e, {
            move: (ev) => {
              edgeScroll(ev.clientX)
              const st = useEditor.getState()
              let tm = Math.max(0, marker.t + pxToMs(laneXAt(ev.clientX) - x0, st.timelineZoom))
              if (st.snapping && !ev.altKey) tm = snapTime(tx.base, tm, pxToMs(SNAP_PX, st.timelineZoom), { playhead: st.playhead }).t
              tx.set(updateMarker(tx.base, marker.id, { t: tm }))
            },
            end: (_ev, moved, cancelled) => {
              tx.finish(moved && !cancelled)
              if (!moved && !cancelled) preview.seek(marker.t)
            }
          })
        }}
        onDoubleClick={(e) => { e.stopPropagation(); setTl({ editingMarker: marker.id }) }}
        onContextMenu={(e) => openMarkerMenu(e, marker)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); preview.seek(marker.t) }
          else if (e.key === 'F2') { e.preventDefault(); setTl({ editingMarker: marker.id }) }
        }}
      />
      {marker.label && <span className={css.markerLabel} style={{ left: x }} dir="auto">{marker.label}</span>}
    </>
  )
})

const PlayheadHead = memo(function PlayheadHead({ zoom, fps }: { zoom: number; fps: number }): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const playhead = useEditor((s) => s.playhead)
  return (
    <div
      className={css.phHead} style={{ transform: `translateX(${msToPx(playhead, zoom)}px)` }}
      role="slider" aria-label={t('playhead')} aria-valuemin={0} aria-valuenow={Math.round(playhead)}
      aria-valuetext={formatTimecode(playhead, fps)}
      onPointerDown={(e) => { e.stopPropagation(); startScrub(e) }}
    />
  )
})

/** The playhead line over the lanes (its own component: only it re-renders while playing / scrubbing). */
export const PlayheadLine = memo(function PlayheadLine({ zoom, left, top }: { zoom: number; left: number; top: number }): React.JSX.Element {
  const playhead = useEditor((s) => s.playhead)
  return <div className={css.phLine} style={{ top, transform: `translateX(${left + msToPx(playhead, zoom)}px)` }} />
})

export const MarkerLines = memo(function MarkerLines({ markers, zoom, left, top }: { markers: readonly Marker[]; zoom: number; left: number; top: number }): React.JSX.Element {
  return (
    <>
      {markers.map((m) => <div key={m.id} className={css.markerLine} style={{ left: left + msToPx(m.t, zoom), top, ['--mk' as string]: m.color }} />)}
    </>
  )
})

export const Ruler = memo(function Ruler({ width, zoom, fps, markers }: { width: number; zoom: number; fps: number; markers: readonly Marker[] }): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const scrollLeft = useSyncExternalStore(onView, getScroll)
  const vw = useSyncExternalStore(onView, getWidth)
  const editing = useTl((s) => s.editingMarker)
  const spec = tickSpec(zoom, fps)
  const majors: number[] = []
  const first = Math.max(0, Math.floor(pxToMs(scrollLeft - 100, zoom) / spec.major))
  const last = Math.ceil(pxToMs(scrollLeft + vw, zoom) / spec.major)
  for (let i = first; i <= last; i++) majors.push(i * spec.major)
  const minorPx = spec.minor > 0 ? msToPx(spec.minor, zoom) : 0
  return (
    <div className={css.ruler} style={{ width }} onPointerDown={startScrub} aria-label={t('ruler')}>
      {minorPx > 0 && (
        <div
          className={css.minor}
          style={{ backgroundImage: `repeating-linear-gradient(to right, var(--line-2) 0 1px, transparent 1px ${minorPx}px)` }}
        />
      )}
      {majors.map((ms) => (
        <div key={ms} className={css.major} style={{ left: msToPx(ms, zoom) }}><span>{formatTick(ms, spec, fps)}</span></div>
      ))}
      {markers.map((m) => <MarkerView key={m.id} marker={m} zoom={zoom} editing={editing === m.id} />)}
      <PlayheadHead zoom={zoom} fps={fps} />
    </div>
  )
})
