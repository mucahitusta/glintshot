// Virtual camera: keyframe-able zoom and center (composition time), auto zoom following the recorded cursor, reset.
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Crosshair, RotateCcw } from 'lucide-react'
import { toast } from '@renderer/ui'
import type { CursorSample } from '@shared/comp/ops'
import type { Composition, VideoClip } from '@shared/comp/types'
import { invoke } from '../../../../lib/api'
import { ops, useEditor } from '../../store'
import { AnimatedField } from '../AnimatedField'
import { cameraAdapter } from '../anim'
import { SliderNumber } from '../controls'
import s from '../inspector.module.css'

/** The earliest video clip whose asset carries a cursor track. */
function cursorClip(comp: Composition): { clip: VideoClip; path: string } | null {
  let best: { clip: VideoClip; path: string } | null = null
  for (const tr of comp.tracks) {
    for (const c of tr.clips) {
      if (c.type !== 'video') continue
      const path = comp.assets[c.assetId]?.cursorPath
      if (path && (!best || c.start < best.clip.start)) best = { clip: c, path }
    }
  }
  return best
}

/** Source-time samples -> composition time through the clip (dropping those outside it). */
function toCompSamples(clip: VideoClip, samples: readonly { t: number; x: number; y: number; inside?: boolean }[]): CursorSample[] {
  const end = clip.start + clip.duration
  const out: CursorSample[] = []
  for (const p of samples) {
    if (p.inside === false || p.t < clip.in) continue
    const t = clip.start + (p.t - clip.in) / clip.speed
    if (t > end) continue
    out.push({ t, x: p.x, y: p.y })
  }
  return out
}

function CameraSectionImpl({ comp }: { comp: Composition }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const playhead = useEditor((st) => st.playhead)
  const [zoom, setZoom] = useState(1.8)
  const [busy, setBusy] = useState(false)
  const source = cursorClip(comp)
  const cam = comp.camera
  const animated = cam.scale.keyframes.length + cam.x.keyframes.length + cam.y.keyframes.length > 0
  const common = { t: playhead, base: 0, clipId: null }

  const autoZoom = async (): Promise<void> => {
    if (!source) return
    setBusy(true)
    try {
      const track = await invoke('comp:readCursor', source.path)
      const samples = track ? toCompSamples(source.clip, track.samples) : []
      if (samples.length === 0) { toast('error', t('camera.noSamples')); return }
      ops.applyCursorAutoZoom(samples, { zoom, minHoldMs: 700, maxSpeed: 1.2 })
      const n = useEditor.getState().comp.camera.scale.keyframes.length
      toast(n > 0 ? 'success' : 'info', n > 0 ? t('camera.applied') : t('camera.noDwell'))
    } catch {
      toast('error', t('camera.readError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <AnimatedField
        {...common} prop="camera.scale" label={t('camera.zoom')} anim={cam.scale} adapter={cameraAdapter('scale')}
        factor={100} unit="%" step={1} precision={0} min={100} max={800} range={[100, 400]}
      />
      <div className={s.grid2}>
        <AnimatedField {...common} prop="camera.x" label={t('camera.x')} anim={cam.x} adapter={cameraAdapter('x')} factor={100} unit="%" step={0.5} precision={1} min={0} max={100} />
        <AnimatedField {...common} prop="camera.y" label={t('camera.y')} anim={cam.y} adapter={cameraAdapter('y')} factor={100} unit="%" step={0.5} precision={1} min={0} max={100} />
      </div>
      <div className={s.divider} />
      <div className={s.sub}>{t('camera.auto')}</div>
      <SliderNumber label={t('camera.autoZoom')} unit="×" step={0.1} precision={1} min={1.2} max={3} value={zoom} onChange={setZoom} disabled={!source} />
      <div className={s.inline}>
        <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={!source || busy} onClick={() => void autoZoom()}>
          <Crosshair size={13} />{t('camera.autoButton')}
        </button>
        <button type="button" className={s.btn} disabled={!animated && cam.scale.value === 1} onClick={() => ops.resetCamera()}>
          <RotateCcw size={12} />{t('camera.remove')}
        </button>
      </div>
      <p className={s.hint}>{source ? t('camera.autoHint') : t('camera.noCursor')}</p>
    </>
  )
}

export const CameraSection = memo(CameraSectionImpl)
