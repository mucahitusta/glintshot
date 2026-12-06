// Caption style shared by all subtitle clips: font, size, colour, background, position and margin.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '@renderer/ui'
import type { Composition, SubtitleStyle } from '@shared/comp/types'
import { NumberField } from '../../NumberField'
import { editComp, editKey } from '../anim'
import { ColorField, SelectField, SliderNumber } from '../controls'
import { fontOptions } from '../fonts'

function patchSub(prop: string, patch: Partial<SubtitleStyle>): void {
  editComp(editKey(null, `sub.${prop}`), (c) => ({ ...c, subtitleStyle: { ...c.subtitleStyle, ...patch } }))
}

function SubtitleStyleSectionImpl({ comp }: { comp: Composition }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const st = comp.subtitleStyle
  return (
    <>
      <SelectField label={t('text.font')} value={st.fontFamily} options={fontOptions(st.fontFamily)} onChange={(v) => patchSub('font', { fontFamily: v })} />
      <NumberField label={t('text.size')} unit="px" step={1} precision={0} min={8} max={300} value={st.fontSize} onChange={(v) => patchSub('size', { fontSize: v })} />
      <ColorField label={t('text.color')} value={st.color} onChange={(v) => patchSub('color', { color: v ?? '#FFFFFF' })} />
      <ColorField label={t('look.background')} value={st.background} nullable fallback="rgba(0,0,0,0.6)" onChange={(v) => patchSub('bg', { background: v })} />
      <SegmentedControl
        value={st.position} aria-label={t('subStyle.position')}
        options={[{ value: 'top', label: t('subStyle.top') }, { value: 'bottom', label: t('subStyle.bottom') }]}
        onChange={(v) => patchSub('position', { position: v })}
      />
      <SliderNumber label={t('subStyle.margin')} unit="%" step={0.5} precision={1} min={0} max={40} value={st.marginY * 100} onChange={(v) => patchSub('margin', { marginY: v / 100 })} />
    </>
  )
}

export const SubtitleStyleSection = memo(SubtitleStyleSectionImpl)
