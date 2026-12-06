import { useTranslation } from 'react-i18next'

export const DEFAULT_PALETTE = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#06b6d4', '#3034ff', '#a855f7', '#ec4899', '#111827', '#ffffff'] as const

export interface ColorSwatchProps {
  value: string
  onChange: (color: string) => void
  palette?: readonly string[]
  /** Show the custom color input (default true). */
  custom?: boolean
  'aria-label'?: string
}

export function ColorSwatch({ value, onChange, palette = DEFAULT_PALETTE, custom = true, ...aria }: ColorSwatchProps): React.JSX.Element {
  const { t } = useTranslation('common')
  const v = value.toLowerCase()
  const isCustom = !palette.some((c) => c.toLowerCase() === v)
  return (
    <div className="ui-swatches" role="radiogroup" aria-label={aria['aria-label'] ?? t('color.label')}>
      {palette.map((c) => (
        <button key={c} type="button" role="radio" className="ui-swatch" style={{ background: c }} aria-checked={c.toLowerCase() === v} aria-label={c} title={c} onClick={() => onChange(c)} />
      ))}
      {custom && (
        <span
          className="ui-swatch ui-swatch--custom" role="radio" aria-checked={isCustom} aria-label={t('color.custom')} title={t('color.custom')}
          style={isCustom ? { background: value } : undefined}
        >
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#3034ff'} onChange={(e) => onChange(e.target.value)} aria-label={t('color.custom')} />
        </span>
      )}
    </div>
  )
}
