import {
  forwardRef, useId, useRef,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes
} from 'react'
import { Spinner } from './feedback'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark'
export type ButtonSize = 'sm' | 'md' | 'lg'

const cx = (...a: Array<string | false | null | undefined>): string => a.filter(Boolean).join(' ')

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  block?: boolean
  /** Icon rendered before the label. */
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, block, icon, className, children, disabled, type = 'button', ...rest }, ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx('ui-btn', `ui-btn--${variant}`, size !== 'md' && `ui-btn--${size}`, block && 'ui-btn--block', loading && 'ui-btn--loading', className)}
      {...rest}
    >
      {icon}
      {children}
      {loading && <Spinner />}
    </button>
  )
})

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon' | 'block'> {
  /** Required accessible name (also used as native title). */
  'aria-label': string
  children: ReactNode
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant = 'ghost', className, title, ...rest }, ref
) {
  return <Button ref={ref} variant={variant} className={cx('ui-btn--icon', className)} title={title ?? rest['aria-label']} {...rest} />
})

export interface FieldProps {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  className?: string
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & FieldProps & { size?: never; compact?: boolean; leadingIcon?: ReactNode }>(function Input(
  { label, hint, error, className, compact, leadingIcon, id, ...rest }, ref
) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <div className={cx('ui-field', className)}>
      {label && <label className="ui-label" htmlFor={fid}>{label}</label>}
      <div className="ui-input-wrap">
        {leadingIcon}
        <input
          ref={ref}
          id={fid}
          className={cx('ui-input', compact && 'ui-input--sm', !!leadingIcon && 'ui-input--icon')}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${fid}-d` : undefined}
          {...rest}
        />
      </div>
      {(error || hint) && <div id={`${fid}-d`} className={error ? 'ui-error' : 'ui-hint'}>{error || hint}</div>}
    </div>
  )
})

export interface SelectOption<T extends string | number = string> { value: T; label: string; disabled?: boolean }

export interface SelectProps<T extends string | number> extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>, FieldProps {
  value: T
  options: ReadonlyArray<SelectOption<T>>
  onChange: (value: T) => void
  compact?: boolean
}

export function Select<T extends string | number>(
  { label, hint, error, className, compact, value, options, onChange, id, ...rest }: SelectProps<T>
): React.JSX.Element {
  const auto = useId()
  const fid = id ?? auto
  return (
    <div className={cx('ui-field', className)}>
      {label && <label className="ui-label" htmlFor={fid}>{label}</label>}
      <select
        id={fid}
        className={cx('ui-select', compact && 'ui-select--sm')}
        value={String(value)}
        onChange={(e) => {
          const opt = options.find((o) => String(o.value) === e.target.value)
          if (opt) onChange(opt.value)
        }}
        {...rest}
      >
        {options.map((o) => <option key={String(o.value)} value={String(o.value)} disabled={o.disabled}>{o.label}</option>)}
      </select>
      {(error || hint) && <div className={error ? 'ui-error' : 'ui-hint'}>{error || hint}</div>}
    </div>
  )
}

export interface ToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  'aria-label'?: string
  'aria-labelledby'?: string
  id?: string
}

export function Toggle({ checked, onChange, disabled, ...aria }: ToggleProps): React.JSX.Element {
  return (
    <span className="ui-toggle">
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} {...aria} />
      <span className="ui-toggle__track" aria-hidden="true" />
    </span>
  )
}

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type'> {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
}

export function Checkbox({ checked, onChange, label, className, ...rest }: CheckboxProps): React.JSX.Element {
  return (
    <label className={cx('ui-check', className)}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} {...rest} />
      <span>{label}</span>
    </label>
  )
}

export interface SliderProps {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  disabled?: boolean
  /** Custom value label; pass null to hide. */
  format?: ((v: number) => string) | null
  'aria-label'?: string
  'aria-labelledby'?: string
}

export function Slider({ value, min, max, step = 1, onChange, disabled, format, ...aria }: SliderProps): React.JSX.Element {
  const pct = ((value - min) / (max - min)) * 100
  return (
    <div className="ui-slider">
      <input
        type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        {...aria}
      />
      {format !== null && <span className="ui-slider__value">{format ? format(value) : value}</span>}
    </div>
  )
}

export interface SegmentedOption<T extends string | number> { value: T; label: ReactNode; disabled?: boolean }

export interface SegmentedControlProps<T extends string | number> {
  value: T
  options: ReadonlyArray<SegmentedOption<T>>
  onChange: (value: T) => void
  'aria-label'?: string
  className?: string
}

function arrowNav(e: KeyboardEvent<HTMLElement>, selector: string): void {
  const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(e.key)) return
  const group = e.currentTarget
  const items = Array.from(group.querySelectorAll<HTMLElement>(`${selector}:not(:disabled)`))
  const i = items.indexOf(document.activeElement as HTMLElement)
  if (i < 0) return
  e.preventDefault()
  const rtl = getComputedStyle(group).direction === 'rtl'
  const fwd = e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (fwd ? 1 : -1) + items.length) % items.length
  items[next]?.focus()
  items[next]?.click()
}

export function SegmentedControl<T extends string | number>({ value, options, onChange, className, ...aria }: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <div className={cx('ui-seg', className)} role="radiogroup" onKeyDown={(e) => arrowNav(e, '.ui-seg__item')} {...aria}>
      {options.map((o) => (
        <button
          key={String(o.value)} type="button" role="radio" className="ui-seg__item" disabled={o.disabled}
          aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export interface TabItem<T extends string> { value: T; label: ReactNode; count?: number }

export interface TabsProps<T extends string> {
  value: T
  items: ReadonlyArray<TabItem<T>>
  onChange: (value: T) => void
  'aria-label'?: string
  className?: string
}

export function Tabs<T extends string>({ value, items, onChange, className, ...aria }: TabsProps<T>): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className={cx('ui-tabs', className)} role="tablist" onKeyDown={(e) => arrowNav(e, '.ui-tab')} {...aria}>
      {items.map((t) => (
        <button
          key={t.value} type="button" role="tab" className="ui-tab"
          aria-selected={t.value === value} tabIndex={t.value === value ? 0 : -1}
          onClick={() => onChange(t.value)}
        >
          {t.label}
          {t.count !== undefined && <span className="ui-tab__count">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}
