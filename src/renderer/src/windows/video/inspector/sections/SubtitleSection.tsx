// Subtitle cue clips: the caption text (timing lives in the Clip section).
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import type { InspectorSectionProps } from '../../inspector'
import { opsWith, useEditor } from '../../store'
import { editKey } from '../anim'
import s from '../inspector.module.css'

function SubtitleSectionImpl({ clip }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  if (clip.type !== 'subtitle') return null
  return (
    <>
      <textarea
        className={s.textArea} value={clip.text} rows={3} aria-label={t('subtitle.text')} placeholder={t('subtitle.placeholder')}
        onChange={(e) => opsWith(editKey(clip.id, 'text')).updateClip(clip.id, { text: e.target.value })}
        onBlur={() => useEditor.getState().endGesture()}
      />
      <p className={s.hint}>{t('subtitle.styleHint')}</p>
    </>
  )
}

export const SubtitleSection = memo(SubtitleSectionImpl)
