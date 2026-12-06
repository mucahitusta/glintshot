// Text clips: background box, stroke and shadow.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Toggle } from '@renderer/ui'
import type { TextShadow } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { NumberField } from '../../NumberField'
import { ColorField } from '../controls'
import s from '../inspector.module.css'
import { patchTextStyle } from './TextSection'

const DEFAULT_SHADOW: TextShadow = { color: 'rgba(0,0,0,0.35)', blur: 12, x: 0, y: 4 }

function TextLookSectionImpl({ clip }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  if (clip.type !== 'text') return null
  const st = clip.style
  const patch = patchTextStyle.bind(null, clip.id)
  const shadow = st.shadow
  const setShadow = (field: string, p: Partial<TextShadow>): void => { if (shadow) patch(`shadow.${field}`, { shadow: { ...shadow, ...p } }) }
  return (
    <>
      <ColorField label={t('look.background')} value={st.background} nullable fallback="#000000" onChange={(v) => patch('background', { background: v })} />
      {st.background !== null && (
        <div className={s.grid2}>
          <NumberField label={t('look.padding')} unit="px" step={1} precision={0} min={0} max={200} value={st.backgroundPadding} onChange={(v) => patch('bgPadding', { backgroundPadding: v })} />
          <NumberField label={t('look.radius')} unit="px" step={1} precision={0} min={0} max={200} value={st.backgroundRadius} onChange={(v) => patch('bgRadius', { backgroundRadius: v })} />
        </div>
      )}
      <div className={s.divider} />
      <ColorField
        label={t('look.stroke')} value={st.stroke} nullable fallback="#000000"
        onChange={(v) => patch('stroke', v !== null && st.strokeWidth <= 0 ? { stroke: v, strokeWidth: 4 } : { stroke: v })}
      />
      {st.stroke !== null && (
        <NumberField label={t('look.strokeWidth')} unit="px" step={0.5} precision={1} min={0} max={60} value={st.strokeWidth} onChange={(v) => patch('strokeWidth', { strokeWidth: v })} />
      )}
      <div className={s.divider} />
      <div className={s.row}>
        <span className={s.rowLabel}>{t('look.shadow')}</span>
        <div className={s.rowEnd}>
          <Toggle checked={shadow !== null} aria-label={t('look.shadow')} onChange={(v) => patch('shadow', { shadow: v ? DEFAULT_SHADOW : null })} />
        </div>
      </div>
      {shadow && (
        <>
          <ColorField label={t('look.shadowColor')} value={shadow.color} onChange={(v) => setShadow('color', { color: v ?? DEFAULT_SHADOW.color })} />
          <div className={s.grid2}>
            <NumberField label={t('look.blur')} unit="px" step={1} precision={0} min={0} max={200} value={shadow.blur} onChange={(v) => setShadow('blur', { blur: v })} />
            <span />
            <NumberField label={t('look.offsetX')} unit="px" step={1} precision={0} min={-200} max={200} value={shadow.x} onChange={(v) => setShadow('x', { x: v })} />
            <NumberField label={t('look.offsetY')} unit="px" step={1} precision={0} min={-200} max={200} value={shadow.y} onChange={(v) => setShadow('y', { y: v })} />
          </div>
        </>
      )}
    </>
  )
}

export const TextLookSection = memo(TextLookSectionImpl)
