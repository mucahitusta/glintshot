// Compact numeric input for inspectors: shows the live value, commits valid numbers while typing / stepping (callers
// pass a coalesce key so one edit burst is one undo step) and ends the gesture on blur. Dragging the label left/right
// scrubs the value (Shift = x10, Alt = x0.1); the drag ends the gesture on release.
import { memo, useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useEditor } from './store'
import s from './editor.module.css'

export interface NumberFieldProps {
  label: string
  value: number
  onChange: (v: number) => void
  step?: number
  min?: number
  max?: number
  /** decimals shown when not editing */
  precision?: number
  unit?: string
  /** marks the value as keyframed */
  animated?: boolean
  disabled?: boolean
  /** extra controls at the end of the label row (e.g. keyframe buttons) */
  accessory?: ReactNode
}

/** px of pointer travel per `step` while scrubbing */
const SCRUB_PX = 3

function NumberFieldImpl({ label, value, onChange, step = 1, min, max, precision = 2, unit, animated, disabled, accessory }: NumberFieldProps): React.JSX.Element {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const scrub = useRef<{ x: number; v: number } | null>(null)
  const shown = draft ?? String(Number(value.toFixed(precision)))
  const clampV = (v: number): number => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))
  const commit = (raw: string): void => {
    setDraft(raw)
    const v = Number(raw)
    if (raw.trim() === '' || !Number.isFinite(v)) return
    onChange(clampV(v))
  }
  const onScrubDown = (e: ReactPointerEvent<HTMLSpanElement>): void => {
    if (disabled || e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    scrub.current = { x: e.clientX, v: value }
  }
  const onScrubMove = (e: ReactPointerEvent<HTMLSpanElement>): void => {
    const st = scrub.current
    if (!st) return
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1
    const raw = st.v + ((e.clientX - st.x) / SCRUB_PX) * step * mult
    const next = clampV(Number(raw.toFixed(Math.max(precision, 0))))
    if (next !== value) onChange(next)
  }
  const onScrubEnd = (): void => {
    if (!scrub.current) return
    scrub.current = null
    useEditor.getState().endGesture()
  }
  return (
    <div>
      <div className={s.numLabel}>
        <span
          className={disabled ? undefined : s.numScrub} onPointerDown={onScrubDown} onPointerMove={onScrubMove}
          onPointerUp={onScrubEnd} onPointerCancel={onScrubEnd}
        >
          {animated && <span className={s.kfDot} aria-hidden="true" />}
          <label htmlFor={id}>{label}</label>
        </span>
        {accessory}
      </div>
      <div className={s.numWrap}>
        <input
          id={id} className={s.num} type="number" inputMode="decimal" step={step} min={min} max={max} value={shown} disabled={disabled}
          onChange={(e) => commit(e.target.value)}
          onFocus={(e) => { setDraft(e.target.value); e.target.select() }}
          onBlur={() => { setDraft(null); useEditor.getState().endGesture() }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }}
        />
        {unit && <span className={s.numUnit}>{unit}</span>}
      </div>
    </div>
  )
}

export const NumberField = memo(NumberFieldImpl)
