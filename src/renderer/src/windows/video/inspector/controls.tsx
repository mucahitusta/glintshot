// Small building blocks shared by the inspector sections: labelled rows, number+slider, colour, select, checkbox.
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ColorSwatch, Slider } from '@renderer/ui'
import { NumberField, type NumberFieldProps } from '../NumberField'
import { useEditor } from '../store'
import s from './inspector.module.css'

export function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }): React.JSX.Element {
  return (
    <div className={s.row}>
      {htmlFor ? <label className={s.rowLabel} htmlFor={htmlFor}>{label}</label> : <span className={s.rowLabel}>{label}</span>}
      {children}
    </div>
  )
}

export interface SliderNumberProps extends NumberFieldProps {
  /** slider range (display units); defaults to min/max */
  range?: [number, number]
}

/** NumberField with a slider underneath (both commit through `onChange`). */
export function SliderNumber({ range, ...p }: SliderNumberProps): React.JSX.Element {
  const lo = range?.[0] ?? p.min ?? 0
  const hi = range?.[1] ?? p.max ?? 1
  return (
    <div>
      <NumberField {...p} />
      <div className={s.slider} onPointerUp={() => useEditor.getState().endGesture()}>
        <Slider
          value={Math.min(hi, Math.max(lo, p.value))} min={lo} max={hi} step={p.step ?? 1} format={null} aria-label={p.label}
          disabled={p.disabled} onChange={p.onChange}
        />
      </div>
    </div>
  )
}

export interface SelectFieldProps<T extends string | number> {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string; style?: React.CSSProperties }>
  onChange: (v: T) => void
}

export function SelectField<T extends string | number>({ label, value, options, onChange }: SelectFieldProps<T>): React.JSX.Element {
  const id = useId()
  return (
    <Row label={label} htmlFor={id}>
      <select
        id={id} className={s.select} value={String(value)}
        onChange={(e) => { const o = options.find((x) => String(x.value) === e.target.value); if (o) onChange(o.value) }}
      >
        {options.map((o) => <option key={String(o.value)} value={String(o.value)} style={o.style}>{o.label}</option>)}
      </select>
    </Row>
  )
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }): React.JSX.Element {
  return (
    <label className={s.check}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

const PALETTE = ['#FFFFFF', '#0B0B0F', '#3034FF', '#9B5CFF', '#22C55E', '#FACC15', '#EF4444'] as const
const CSS_COLOR = /^(#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([\d\s.,%]+\))$/i

/** Hex/CSS colour text input; commits valid colours only. */
function HexInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      className={`${s.textInput} ${s.hex}`} aria-label={label} spellCheck={false} value={draft ?? value}
      onChange={(e) => { setDraft(e.target.value); if (CSS_COLOR.test(e.target.value.trim())) onChange(e.target.value.trim()) }}
      onFocus={() => setDraft(value)}
      onBlur={() => { setDraft(null); useEditor.getState().endGesture() }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }}
    />
  )
}

export interface ColorFieldProps {
  label: string
  value: string | null
  onChange: (v: string | null) => void
  /** offers a "None" toggle (value null) */
  nullable?: boolean
  /** colour used when switching from None back on */
  fallback?: string
}

/** Colour row: swatches + hex input, optionally with a None toggle. */
export function ColorField({ label, value, onChange, nullable, fallback = '#000000' }: ColorFieldProps): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const none = value === null
  return (
    <div>
      <div className={s.row}>
        <span className={s.rowLabel}>{label}</span>
        <div className={s.rowEnd}>
          {!none && <HexInput value={value} onChange={onChange} label={label} />}
          {nullable && (
            <button type="button" className={`${s.btn} ${none ? s.btnOn : ''}`} aria-pressed={none} onClick={() => onChange(none ? fallback : null)}>
              {t('common.none')}
            </button>
          )}
        </div>
      </div>
      {!none && <ColorSwatch value={value} onChange={onChange} palette={PALETTE} aria-label={label} />}
    </div>
  )
}
