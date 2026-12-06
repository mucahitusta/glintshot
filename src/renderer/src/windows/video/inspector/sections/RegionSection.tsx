// Region effect clips: effect kind, strength, and the keyframe-able rect (so a blur can follow something).
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import type { RegionEffect } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { opsWith, ops } from '../../store'
import { AnimatedField } from '../AnimatedField'
import { editKey, regionRectAdapter, type RectProp } from '../anim'
import { SelectField, SliderNumber } from '../controls'
import s from '../inspector.module.css'

const EFFECTS: readonly RegionEffect[] = ['blur', 'pixelate', 'spotlight', 'magnify']
const RECT: readonly RectProp[] = ['x', 'y', 'width', 'height']

function RegionSectionImpl({ clip, comp, relT }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  if (clip.type !== 'region') return null
  return (
    <>
      <SelectField
        label={t('region.effect')} value={clip.effect} options={EFFECTS.map((e) => ({ value: e, label: t(`region.effects.${e}`) }))}
        onChange={(v) => ops.updateClip(clip.id, { effect: v })}
      />
      <SliderNumber
        label={t('region.strength')} step={1} precision={0} min={1} max={100} value={clip.strength}
        onChange={(v) => opsWith(editKey(clip.id, 'strength')).updateClip(clip.id, { strength: v })}
      />
      <div className={s.sub}>{t('region.area')}</div>
      <div className={s.grid2}>
        {RECT.map((p) => (
          <AnimatedField
            key={p} label={t(`region.rect.${p}`)} anim={clip.rect[p]} t={relT} base={clip.start} clipId={clip.id} prop={`rect.${p}`}
            adapter={regionRectAdapter(clip.id, p)} factor={p === 'x' || p === 'width' ? comp.width : comp.height} unit="px" step={1} precision={0}
            min={p === 'width' || p === 'height' ? 1 : undefined}
          />
        ))}
      </div>
    </>
  )
}

export const RegionSection = memo(RegionSectionImpl)
