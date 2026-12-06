// Speed (with presets), keyframe-able volume, mute and fades of video/audio clips.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_SPEED, MIN_SPEED } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { NumberField } from '../../NumberField'
import { ops, opsWith } from '../../store'
import { AnimatedField } from '../AnimatedField'
import { editKey, volumeAdapter } from '../anim'
import { Check } from '../controls'
import s from '../inspector.module.css'

const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4] as const

function SpeedAudioSectionImpl({ clip, relT }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  if (clip.type !== 'video' && clip.type !== 'audio') return null
  const o = (field: string): ReturnType<typeof opsWith> => opsWith(editKey(clip.id, field))
  return (
    <>
      <NumberField
        label={t('speed.speed')} unit="×" step={0.05} precision={2} min={MIN_SPEED} max={MAX_SPEED} value={clip.speed}
        onChange={(v) => o('speed').setClipSpeed(clip.id, v)}
      />
      <div className={s.inline} role="group" aria-label={t('speed.presets')}>
        {SPEED_PRESETS.map((p) => (
          <button
            key={p} type="button" className={`${s.btn} ${Math.abs(clip.speed - p) < 1e-6 ? s.btnOn : ''}`} aria-pressed={Math.abs(clip.speed - p) < 1e-6}
            onClick={() => ops.setClipSpeed(clip.id, p)}
          >
            {p}×
          </button>
        ))}
      </div>
      <div className={s.divider} />
      <AnimatedField
        label={t('speed.volume')} anim={clip.volume} t={relT} base={clip.start} clipId={clip.id} prop="volume"
        adapter={volumeAdapter(clip.id)} factor={100} unit="%" step={1} precision={0} min={0} max={200} range={[0, 200]}
      />
      <Check label={t('speed.mute')} checked={clip.muted} onChange={(v) => ops.updateClip(clip.id, { muted: v })} />
      <div className={s.grid2}>
        <NumberField
          label={t('speed.fadeIn')} unit="ms" step={50} precision={0} min={0} max={clip.duration} value={clip.fadeInMs}
          onChange={(v) => o('fadeIn').updateClip(clip.id, { fadeInMs: v })}
        />
        <NumberField
          label={t('speed.fadeOut')} unit="ms" step={50} precision={0} min={0} max={clip.duration} value={clip.fadeOutMs}
          onChange={(v) => o('fadeOut').updateClip(clip.id, { fadeOutMs: v })}
        />
      </div>
    </>
  )
}

export const SpeedAudioSection = memo(SpeedAudioSectionImpl)
