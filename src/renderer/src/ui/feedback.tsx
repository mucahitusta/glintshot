import { useId, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { create } from 'zustand'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { platform } from '../lib/api'

const cx = (...a: Array<string | false | null | undefined>): string => a.filter(Boolean).join(' ')

/* ---------- Spinner ---------- */
export function Spinner({ size = 16, label }: { size?: number; label?: string }): React.JSX.Element {
  return <span className="ui-spinner" style={{ ['--sz' as string]: `${size}px` } as CSSProperties} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
}

/* ---------- ProgressBar ---------- */
export function ProgressBar({ value, label }: { value?: number; label?: string }): React.JSX.Element {
  const det = typeof value === 'number'
  return (
    <div
      className={cx('ui-progress', !det && 'ui-progress--indeterminate')}
      role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={det ? Math.round(value * 100) : undefined}
    >
      <div className="ui-progress__bar" style={det ? { width: `${Math.max(0, Math.min(1, value)) * 100}%` } : undefined} />
    </div>
  )
}

/* ---------- Skeleton ---------- */
export function Skeleton({ width, height = 16, style, ...rest }: HTMLAttributes<HTMLSpanElement> & { width?: number | string; height?: number | string }): React.JSX.Element {
  return <span className="ui-skeleton" aria-hidden="true" style={{ width, height, ...style }} {...rest} />
}

/* ---------- Card ---------- */
export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode
  description?: ReactNode
  /** Right-aligned header slot (buttons, badges). */
  actions?: ReactNode
  flush?: boolean
  interactive?: boolean
}

export function Card({ title, description, actions, flush, interactive, className, children, ...rest }: CardProps): React.JSX.Element {
  return (
    <div className={cx('ui-card', flush && 'ui-card--flush', interactive && 'ui-card--interactive', className)} {...rest}>
      {(title || actions) && (
        <div className="ui-card__head">
          <div>
            {title && <h3 className="ui-card__title">{title}</h3>}
            {description && <p className="ui-card__desc">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </div>
  )
}

/* ---------- Badge ---------- */
export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
export function Badge({ tone = 'neutral', className, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }): React.JSX.Element {
  return <span className={cx('ui-badge', tone !== 'neutral' && `ui-badge--${tone}`, className)} {...rest} />
}
export const Pill = Badge

/* ---------- Tooltip ---------- */
export function Tooltip({ label, children, placement = 'top' }: { label: string; children: ReactNode; placement?: 'top' | 'bottom' }): React.JSX.Element {
  const id = useId()
  return (
    <span className={cx('ui-tip', placement === 'bottom' && 'ui-tip--bottom')} aria-describedby={id}>
      {children}
      <span role="tooltip" id={id} className="ui-tip__bubble">{label}</span>
    </span>
  )
}

/* ---------- Kbd ---------- */
const MAC: Record<string, string> = { command: '⌘', cmd: '⌘', meta: '⌘', super: '⌘', control: '⌃', ctrl: '⌃', alt: '⌥', option: '⌥', shift: '⇧', commandorcontrol: '⌘', cmdorctrl: '⌘' }
const OTHER: Record<string, string> = { command: 'Win', cmd: 'Win', meta: 'Win', super: 'Win', control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', option: 'Alt', shift: 'Shift', commandorcontrol: 'Ctrl', cmdorctrl: 'Ctrl' }
const KEYS: Record<string, string> = { arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', up: '↑', down: '↓', left: '←', right: '→', escape: 'Esc', esc: 'Esc', return: 'Enter', enter: 'Enter', space: 'Space', printscreen: 'PrtSc', backspace: '⌫', delete: 'Del', plus: '+' }

/** Split an Electron accelerator into display labels. */
export function acceleratorParts(accelerator: string, plat: string = platform()): string[] {
  const mac = plat === 'darwin'
  return accelerator.split('+').filter(Boolean).map((p) => {
    const k = p.toLowerCase()
    return (mac ? MAC[k] : OTHER[k]) ?? KEYS[k] ?? (p.length === 1 ? p.toUpperCase() : p)
  })
}

export function Kbd({ accelerator, className }: { accelerator: string; className?: string }): React.JSX.Element {
  if (!accelerator) return <span className="ui-kbd ui-kbd--muted">—</span>
  return (
    <span className={cx('ui-kbds', className)} aria-label={accelerator.replace(/\+/g, ' + ')}>
      {acceleratorParts(accelerator).map((p, i) => <kbd key={i} className="ui-kbd" aria-hidden="true">{p}</kbd>)}
    </span>
  )
}

/* ---------- EmptyState ---------- */
export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode }): React.JSX.Element {
  return (
    <div className="ui-empty">
      {icon && <div className="ui-empty__tile" aria-hidden="true">{icon}</div>}
      <h3 className="ui-empty__title">{title}</h3>
      {description && <p className="ui-empty__desc">{description}</p>}
      {action && <div className="ui-empty__action">{action}</div>}
    </div>
  )
}

/* ---------- Toasts ---------- */
export type ToastKind = 'success' | 'error' | 'info'
interface ToastItem { id: number; kind: ToastKind; message: string }
interface ToastState { toasts: ToastItem[]; push: (kind: ToastKind, message: string) => void; dismiss: (id: number) => void }
let toastId = 0

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (kind, message) => {
    const id = ++toastId
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, message }] }))
    window.setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 4000)
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}))

/** Show a toast (4 s, bottom-right). `message` must already be translated. */
export function toast(kind: ToastKind, message: string): void {
  useToastStore.getState().push(kind, message)
}

export function Toaster(): React.JSX.Element {
  const { t } = useTranslation('common')
  const toasts = useToastStore((s) => s.toasts)
  return (
    <div className="ui-toaster" role="region" aria-label={t('toast.region')} aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`ui-toast ui-toast--${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          {t.kind === 'success' ? <CheckCircle2 size={18} /> : t.kind === 'error' ? <AlertCircle size={18} /> : <Info size={18} />}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  )
}

