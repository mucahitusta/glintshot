import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button, Checkbox } from './controls'

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

export interface ModalProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  children?: ReactNode
  /** Footer buttons. */
  footer?: ReactNode
  size?: 'md' | 'lg'
  /** Allow closing via Esc / backdrop (default true). */
  dismissible?: boolean
}

export function Modal({ open, onClose, title, children, footer, size = 'md', dismissible = true }: ModalProps): React.JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const root = ref.current
    const first = root?.querySelector<HTMLElement>('[data-autofocus]') ?? root?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? root)?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && dismissible) { e.stopPropagation(); closeRef.current(); return }
      if (e.key !== 'Tab' || !root) return
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (items.length === 0) { e.preventDefault(); return }
      const a = items[0], z = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === a || document.activeElement === root)) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus?.() }
  }, [open, dismissible])

  if (!open) return null
  return createPortal(
    <div className="ui-backdrop" onMouseDown={(e) => { if (dismissible && e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className={`ui-modal${size === 'lg' ? ' ui-modal--lg' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="ui-modal__head"><h2 id={titleId} className="ui-modal__title">{title}</h2></div>
        <div className="ui-modal__body">{children}</div>
        {footer && <div className="ui-modal__foot">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

export interface ConfirmDialogProps {
  open: boolean
  title: ReactNode
  message?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** Shows a checkbox with this label; its state is passed to onConfirm. */
  checkboxLabel?: string
  onConfirm: (checked: boolean) => void | Promise<void>
  onCancel: () => void
}

export function ConfirmDialog({ open, title, message, confirmLabel, cancelLabel, danger, checkboxLabel, onConfirm, onCancel }: ConfirmDialogProps): React.JSX.Element | null {
  const { t } = useTranslation('common')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setChecked(false); setBusy(false) } }, [open])
  const run = async (): Promise<void> => {
    setBusy(true)
    try { await onConfirm(checked) } finally { setBusy(false) }
  }
  return (
    <Modal
      open={open} onClose={onCancel} title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} data-autofocus>{cancelLabel ?? t('actions.cancel')}</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={() => void run()}>{confirmLabel ?? t('actions.confirm')}</Button>
        </>
      }
    >
      {message && <p>{message}</p>}
      {checkboxLabel && <div style={{ marginTop: 12 }}><Checkbox checked={checked} onChange={setChecked} label={checkboxLabel} /></div>}
    </Modal>
  )
}
