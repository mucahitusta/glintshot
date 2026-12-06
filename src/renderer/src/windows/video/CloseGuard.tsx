// Ask to save unsaved changes when the window is closed: beforeunload cancels the close while dirty and opens this
// dialog (Save / Don't save / Cancel); the window is then closed with window.close().
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@renderer/ui'
import { discardAutosave, saveDocument } from './document'
import { preview } from './preview'
import { useEditor } from './store'

let allowClose = false

export function CloseGuard(): React.JSX.Element {
  const { t } = useTranslation('video')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      if (allowClose || !useEditor.getState().dirty) return
      e.preventDefault()
      e.returnValue = ''
      preview.pause()
      setOpen(true)
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const closeNow = (): void => {
    allowClose = true
    window.close()
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      if (await saveDocument(false)) closeNow()
    } finally {
      setBusy(false)
    }
  }
  const dontSave = async (): Promise<void> => {
    setBusy(true)
    await discardAutosave()
    closeNow()
  }

  return (
    <Modal
      open={open} onClose={() => setOpen(false)} title={t('close.title')} dismissible={!busy}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t('close.cancel')}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => void dontSave()}>{t('close.dontSave')}</Button>
          <Button loading={busy} onClick={() => void save()} data-autofocus>{t('close.save')}</Button>
        </>
      )}
    >
      <p>{t('close.message', { name: useEditor.getState().comp.name })}</p>
    </Modal>
  )
}
