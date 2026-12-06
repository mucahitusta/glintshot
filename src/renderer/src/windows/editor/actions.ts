import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@renderer/lib/api'
import { toast, useSettings } from '@renderer/ui'
import type { ImageFormat } from '@shared/types'
import { renderDocument } from './export'
import { finishActiveText } from './TextEditor'
import { useEditor } from './store'

const extFormat = (path: string | undefined): ImageFormat | null => {
  const ext = /\.([a-z0-9]+)$/i.exec(path ?? '')?.[1]?.toLowerCase()
  return ext === 'png' ? 'png' : ext === 'jpg' || ext === 'jpeg' ? 'jpg' : ext === 'webp' ? 'webp' : null
}

const baseName = (path: string): string => path.split('/').join(String.fromCharCode(92)).split(String.fromCharCode(92)).pop() ?? path

export interface EditorActions {
  busy: boolean
  copy: () => Promise<void>
  save: () => Promise<void>
  saveAs: (format?: ImageFormat) => Promise<void>
  /** Save (in place, or as a new file) and copy the saved file's path. */
  copyPath: () => Promise<void>
}

/** Copy / save operations over the current document. */
export function useEditorActions(): EditorActions {
  const { t } = useTranslation('editor')
  const { settings } = useSettings()
  const [busy, setBusy] = useState(false)
  const defaultFormat: ImageFormat = settings?.imageFormat ?? 'png'
  const quality = settings?.imageQuality ?? 90

  const render = useCallback(async (format: ImageFormat): Promise<string> => {
    const st = useEditor.getState()
    if (!st.image) throw new Error('No image')
    return renderDocument(st.image, st.history.present, format, quality)
  }, [quality])

  const run = useCallback(async (failKey: string, fn: () => Promise<void>): Promise<void> => {
    finishActiveText()
    setBusy(true)
    try { await fn() } catch { toast('error', t(failKey)) } finally { setBusy(false) }
  }, [t])

  const copy = useCallback(() => run('toast.copyFailed', async () => {
    await invoke('editor:copy', await render('png'))
    toast('success', t('toast.copied'))
  }), [render, run, t])

  const persist = useCallback(async (format: ImageFormat, saveAs: boolean, quiet = false): Promise<string | null> => {
    const st = useEditor.getState()
    const overwritePath = st.source?.path
    const dataUrl = await render(format)
    const saved = await invoke('editor:save', dataUrl, { format, quality, saveAs, overwritePath })
    if (!saved) return null
    useEditor.setState({ source: { path: saved, libraryId: st.source?.libraryId, fileName: baseName(saved) } })
    document.title = baseName(saved)
    st.markSaved()
    if (!quiet) toast('success', t('toast.saved', { path: saved }))
    return saved
  }, [quality, render, t])

  const save = useCallback(() => run('toast.saveFailed', () => {
    const path = useEditor.getState().source?.path
    return persist(extFormat(path) ?? defaultFormat, false).then(() => undefined)
  }), [defaultFormat, persist, run])

  const saveAs = useCallback((format?: ImageFormat) => run('toast.saveFailed', () => persist(format ?? extFormat(useEditor.getState().source?.path) ?? defaultFormat, true).then(() => undefined)), [defaultFormat, persist, run])

  const copyPath = useCallback(() => run('toast.saveFailed', async () => {
    const path = useEditor.getState().source?.path
    const saved = await persist(extFormat(path) ?? defaultFormat, false, true)
    if (!saved) return
    await invoke('app:copyText', saved)
    toast('success', t('toast.pathCopied', { path: saved }))
  }), [defaultFormat, persist, run, t])

  return { busy, copy, save, saveAs, copyPath }
}
