// The "Camera" row shown above the tracks while the camera is animated: one diamond per keyframe time (composition
// time). Click selects (and seeks), drag moves all keyframes at that time, Delete removes the selected one.
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Video } from 'lucide-react'
import type { Camera, CameraProp } from '@shared/comp/types'
import { preview } from '../preview'
import { useEditor } from '../store'
import { CAMERA_ROW_H, HEAD_W, msToPx, pxToMs, SNAP_PX } from './geometry'
import { cameraEntries, groupKeyframes, moveCameraKeyframes, type KfGroup } from './keyframes'
import { beginTransient, setTl, trackDrag, useTl } from './state'
import { laneXAt } from './view'
import css from './timeline.module.css'

function onKfDown(e: React.PointerEvent, g: KfGroup): void {
  if (e.button !== 0) return
  e.stopPropagation()
  const cur = useTl.getState().cameraKf
  const keep = cur && g.refs.find((r) => r.id === cur.id)
  const first = keep ?? g.refs[0]
  setTl({ cameraKf: { prop: first.prop as CameraProp, id: first.id } })
  useEditor.getState().selectKeyframe(null)
  preview.seek(g.t)
  const tx = beginTransient('tl-camkf')
  const x0 = laneXAt(e.clientX)
  trackDrag(e, {
    move: (ev) => {
      const st = useEditor.getState()
      let t = Math.max(0, g.t + pxToMs(laneXAt(ev.clientX) - x0, st.timelineZoom))
      if (st.snapping && !ev.altKey && Math.abs(t - st.playhead) <= pxToMs(SNAP_PX, st.timelineZoom)) t = st.playhead
      t = Math.round(t)
      tx.set(moveCameraKeyframes(tx.base, g.refs, t))
      preview.seek(t)
    },
    end: (_ev, moved, cancelled) => tx.finish(moved && !cancelled)
  })
}

export const CameraRow = memo(function CameraRow({ camera, zoom, width }: { camera: Camera; zoom: number; width: number }): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const sel = useTl((s) => s.cameraKf)
  const groups = useMemo(() => groupKeyframes(cameraEntries(camera)), [camera])
  return (
    <div className={css.camRow} style={{ height: CAMERA_ROW_H }}>
      <div className={`${css.head} ${css.camHead}`} style={{ width: HEAD_W, height: CAMERA_ROW_H - 1 }} dir="ltr">
        <Video size={14} strokeWidth={1.9} aria-hidden="true" />
        <span dir="auto">{t('camera.row')}</span>
      </div>
      <div className={css.lane} style={{ width, height: CAMERA_ROW_H - 1 }} role="group" aria-label={t('camera.row')}>
        {groups.map((g) => {
          const on = sel !== null && g.refs.some((r) => r.id === sel.id)
          return (
            <button
              key={g.refs[0].id} type="button" className={`${css.camKf} ${on ? css.kfSel : ''}`}
              style={{ left: msToPx(g.t, zoom) }} aria-pressed={on}
              aria-label={t('camera.keyframe', { props: g.refs.map((r) => r.prop).join(', ') })}
              title={g.refs.map((r) => r.prop).join(', ')}
              onPointerDown={(e) => onKfDown(e, g)}
            />
          )
        })}
      </div>
    </div>
  )
})
