// Text clips: entrance and exit animation (TEXT_ANIMS) with durations.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { TEXT_ANIMS, type TextAnim, type TextAnimation } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { ops, opsWith } from '../../store'
import { editKey } from '../anim'
import { SelectField, SliderNumber } from '../controls'
import s from '../inspector.module.css'

function TextAnimSectionImpl({ clip }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  if (clip.type !== 'text') return null
  const options = TEXT_ANIMS.map((k) => ({ value: k, label: t(`textAnim.kind.${k}`) }))
  const max = Math.max(0, clip.duration / 2)
  return (
    <>
      {(['in', 'out'] as const).map((which) => {
        const cur = which === 'in' ? clip.animIn : clip.animOut
        const field = which === 'in' ? 'animIn' : 'animOut'
        const patch = (a: TextAnimation): { animIn: TextAnimation } | { animOut: TextAnimation } => (which === 'in' ? { animIn: a } : { animOut: a })
        return (
          <div key={which} className={s.list}>
            <SelectField
              label={t(`textAnim.${which}`)} value={cur.kind} options={options}
              onChange={(k: TextAnim) => ops.updateClip(clip.id, patch({ ...cur, kind: k }))}
            />
            {cur.kind !== 'none' && (
              <SliderNumber
                label={t('textAnim.duration')} unit="ms" step={50} precision={0} min={0} max={max} range={[0, Math.min(3000, max)]} value={cur.durationMs}
                onChange={(v) => opsWith(editKey(clip.id, field)).updateClip(clip.id, patch({ ...cur, durationMs: v }))}
              />
            )}
          </div>
        )
      })}
    </>
  )
}

export const TextAnimSection = memo(TextAnimSectionImpl)
