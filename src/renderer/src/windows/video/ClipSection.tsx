// The built-in "Clip" inspector section: name and timing. Transform, speed/volume and the other properties live in
// the sections registered by ./inspector/register.ts.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { MIN_CLIP_MS } from '@shared/comp/types'
import type { InspectorSectionProps } from './inspector'
import { NumberField } from './NumberField'
import { opsWith } from './store'
import s from './editor.module.css'

function ClipSectionImpl({ clip }: InspectorSectionProps): React.JSX.Element {
  const { t } = useTranslation('video')
  const ops = (field: string): ReturnType<typeof opsWith> => opsWith(`inspector:${clip.id}:${field}`)
  const sec = (ms: number): number => ms / 1000
  return (
    <>
      <div className={s.fieldRow}>
        <label className={s.fieldLabel} htmlFor={`name-${clip.id}`}>{t('inspector.name')}</label>
        <input
          id={`name-${clip.id}`} className={s.textInput} value={clip.name ?? ''} placeholder={t(`clipType.${clip.type}`)}
          onChange={(e) => ops('name').updateClip(clip.id, { name: e.target.value })}
        />
      </div>
      <div className={s.grid2}>
        <NumberField
          label={t('inspector.start')} unit="s" step={0.1} min={0} value={sec(clip.start)}
          onChange={(v) => ops('start').moveClip(clip.id, v * 1000)}
        />
        <NumberField
          label={t('inspector.duration')} unit="s" step={0.1} min={MIN_CLIP_MS / 1000} value={sec(clip.duration)}
          onChange={(v) => ops('duration').trimClipEnd(clip.id, clip.start + v * 1000)}
        />
      </div>
    </>
  )
}

export const ClipSection = memo(ClipSectionImpl)
