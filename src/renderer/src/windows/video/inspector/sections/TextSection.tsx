// Text clips: content and typography (font, size, weight, italic, colour, align, line height, spacing, max width).
import { memo, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { AlignCenter, AlignLeft, AlignRight, Italic } from 'lucide-react'
import * as O from '@shared/comp/ops'
import { findClip } from '@shared/comp/timing'
import type { TextStyle } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { NumberField } from '../../NumberField'
import { opsWith, useEditor } from '../../store'
import { editComp, editKey } from '../anim'
import { ColorField, SelectField, SliderNumber } from '../controls'
import { FONT_WEIGHTS, fontOptions } from '../fonts'
import s from '../inspector.module.css'

/** Patch the style of a text clip (read fresh, one coalesced step per field). */
export function patchTextStyle(clipId: string, field: string, patch: Partial<TextStyle>): void {
  editComp(editKey(clipId, `style.${field}`), (c) => {
    const f = findClip(c, clipId)
    return f && f.clip.type === 'text' ? O.updateClip(c, clipId, { style: { ...f.clip.style, ...patch } }) : c
  })
}

const ALIGNS = [
  { value: 'left', icon: AlignLeft },
  { value: 'center', icon: AlignCenter },
  { value: 'right', icon: AlignRight }
] as const

function TextSectionImpl({ clip }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  const textId = useId()
  if (clip.type !== 'text') return null
  const st = clip.style
  const patch = (field: string, p: Partial<TextStyle>): void => patchTextStyle(clip.id, field, p)
  return (
    <>
      <textarea
        id={textId} className={s.textArea} value={clip.text} rows={3} aria-label={t('text.content')} placeholder={t('text.placeholder')}
        onChange={(e) => opsWith(editKey(clip.id, 'text')).updateClip(clip.id, { text: e.target.value })}
        onBlur={() => useEditor.getState().endGesture()}
      />
      <SelectField label={t('text.font')} value={st.fontFamily} options={fontOptions(st.fontFamily)} onChange={(v) => patch('font', { fontFamily: v })} />
      <div className={s.grid2}>
        <NumberField label={t('text.size')} unit="px" step={1} precision={0} min={4} max={600} value={st.fontSize} onChange={(v) => patch('size', { fontSize: v })} />
        <div>
          <label className={s.fieldLabel} htmlFor={`${textId}-w`}>{t('text.weight')}</label>
          <select
            id={`${textId}-w`} className={s.select} value={st.fontWeight}
            onChange={(e) => patch('weight', { fontWeight: Number(e.target.value) })}
          >
            {FONT_WEIGHTS.map((w) => <option key={w} value={w}>{t(`text.weights.${w}`)}</option>)}
          </select>
        </div>
      </div>
      <div className={s.inline}>
        <button
          type="button" className={`${s.btn} ${st.italic ? s.btnOn : ''}`} aria-pressed={st.italic} title={t('text.italic')} aria-label={t('text.italic')}
          onClick={() => patch('italic', { italic: !st.italic })}
        >
          <Italic size={13} />
        </button>
        <span className={s.inline} role="radiogroup" aria-label={t('text.align')}>
          {ALIGNS.map(({ value, icon: Icon }) => (
            <button
              key={value} type="button" role="radio" aria-checked={st.align === value} className={`${s.btn} ${st.align === value ? s.btnOn : ''}`}
              title={t(`text.aligns.${value}`)} aria-label={t(`text.aligns.${value}`)} onClick={() => patch('align', { align: value })}
            >
              <Icon size={13} />
            </button>
          ))}
        </span>
      </div>
      <ColorField label={t('text.color')} value={st.color} onChange={(v) => patch('color', { color: v ?? '#FFFFFF' })} />
      <div className={s.grid2}>
        <NumberField label={t('text.lineHeight')} unit="×" step={0.05} precision={2} min={0.5} max={4} value={st.lineHeight} onChange={(v) => patch('lineHeight', { lineHeight: v })} />
        <NumberField label={t('text.letterSpacing')} unit="px" step={0.5} precision={1} min={-50} max={200} value={st.letterSpacing} onChange={(v) => patch('letterSpacing', { letterSpacing: v })} />
      </div>
      <SliderNumber
        label={t('text.maxWidth')} unit="%" step={1} precision={0} min={5} max={100} value={st.maxWidth * 100}
        onChange={(v) => patch('maxWidth', { maxWidth: v / 100 })}
      />
    </>
  )
}

export const TextSection = memo(TextSectionImpl)
