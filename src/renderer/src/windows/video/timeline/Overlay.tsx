// Drag feedback drawn over the lanes: move ghosts, the snap guide, the marquee, the media drop indicator and the
// track reorder line.
import { memo } from 'react'
import { useEditor } from '../store'
import { HEAD_W, msToPx } from './geometry'
import { useTl } from './state'
import { view } from './view'
import css from './timeline.module.css'

export const Overlay = memo(function Overlay({ top, width, height }: { top: number; width: number; height: number }): React.JSX.Element {
  const zoom = useEditor((s) => s.timelineZoom)
  const ghosts = useTl((s) => s.ghosts)
  const guide = useTl((s) => s.guide)
  const marquee = useTl((s) => s.marquee)
  const drop = useTl((s) => s.drop)
  const trackDrop = useTl((s) => s.trackDrop)
  const dropRow = drop ? view.rows[drop.rowIndex] : undefined
  return (
    <>
      <div className={css.overlay} style={{ left: HEAD_W, top, width, height }}>
        {ghosts?.map((g) => {
          const r = view.rows[g.rowIndex]
          if (!r) return null
          return (
            <div
              key={g.id} className={`${css.ghost} ${g.ok ? '' : css.ghostBad}`}
              style={{ left: msToPx(g.start, zoom), width: Math.max(2, msToPx(g.duration, zoom)), top: r.top + 3, height: r.height - 7 }}
            />
          )
        })}
        {guide !== null && <div className={css.guide} style={{ left: msToPx(guide, zoom) }} />}
        {marquee && (
          <div
            className={css.marquee}
            style={{
              left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1),
              width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0)
            }}
          />
        )}
        {drop && dropRow && <div className={css.dropLine} style={{ left: msToPx(drop.t, zoom), top: dropRow.top + 2, height: dropRow.height - 4 }} />}
      </div>
      {trackDrop !== null && <div className={css.trackDrop} style={{ top: top + trackDrop, zIndex: 8 }} />}
    </>
  )
})
