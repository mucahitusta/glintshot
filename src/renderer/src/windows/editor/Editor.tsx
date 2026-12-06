import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderOpen, ImageOff } from 'lucide-react'
import { invoke } from '@renderer/lib/api'
import { Button, EmptyState, Spinner, Toaster, toast, useThemeAndLanguage } from '@renderer/ui'
import { useEditorActions } from './actions'
import Canvas from './Canvas'
import { Properties, CropPanel } from './Properties'
import { ToolRail } from './ToolRail'
import { TopBar } from './TopBar'
import { MAX_ZOOM, useEditor } from './store'
import { TOOL_BY_KEY, nextZoom } from './tools'
import s from './Editor.module.css'

type Status = 'loading' | 'empty' | 'ready'

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('decode failed'))
    img.src = src
  })
}

const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

export default function Editor(): React.JSX.Element {
  useThemeAndLanguage()
  const { t } = useTranslation('editor')
  const [status, setStatus] = useState<Status>('loading')
  const loadedUrl = useRef<string | null>(null)
  const actions = useEditorActions()
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  const tool = useEditor((st) => st.tool)
  const hasImage = useEditor((st) => st.image !== null)
  const fileName = useEditor((st) => st.source?.fileName)

  const loadFromMain = useCallback(async (): Promise<void> => {
    try {
      const res = await invoke('editor:load')
      if (!res) { if (!useEditor.getState().image) setStatus('empty'); return }
      if (res.dataUrl === loadedUrl.current && useEditor.getState().image) return
      const img = await loadImage(res.dataUrl)
      loadedUrl.current = res.dataUrl
      useEditor.getState().load(img, { path: res.path, libraryId: res.libraryId, fileName: res.path ? baseName(res.path) : t('untitled') })
      setStatus('ready')
    } catch {
      toast('error', t('toast.loadFailed'))
      if (!useEditor.getState().image) setStatus('empty')
    }
  }, [t])

  useEffect(() => { void loadFromMain() }, [loadFromMain])

  const openFile = useCallback(async (): Promise<void> => {
    try {
      await invoke('editor:openFile')
      await loadFromMain()
    } catch {
      toast('error', t('toast.openFailed'))
    }
  }, [loadFromMain, t])

  useEffect(() => { document.title = fileName ?? t('title') }, [fileName, t])

  // Keyboard shortcuts (never while typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTyping(e.target) || e.repeat && !/^Arrow/.test(e.key)) return
      const st = useEditor.getState()
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && k === 'o') { e.preventDefault(); void openFile(); return }
      if (!st.image) return
      if (mod) {
        const run = (fn: () => void): void => { e.preventDefault(); fn() }
        if (k === 'z') run(() => (e.shiftKey ? st.redo() : st.undo()))
        else if (k === 'y') run(() => st.redo())
        else if (k === 'c' && !window.getSelection()?.toString()) run(() => void actionsRef.current.copy())
        else if (k === 's') run(() => void (e.shiftKey ? actionsRef.current.saveAs() : actionsRef.current.save()))
        else if (k === 'd') run(() => st.duplicateSelected())
        else if (k === 'a') run(() => { if (st.tool !== 'select') st.setTool('select'); st.setSelected(st.history.present.annotations.map((a) => a.id)) })
        else if (k === '0') run(() => st.fit())
        else if (k === '1') run(() => st.zoomAt(1))
        else if (k === '=' || k === '+') run(() => st.zoomAt(Math.min(MAX_ZOOM, nextZoom(st.view.zoom, 1))))
        else if (k === '-') run(() => st.zoomAt(nextZoom(st.view.zoom, -1)))
        else if (k === ']') run(() => st.arrange(e.shiftKey ? 'front' : 'forward'))
        else if (k === '[') run(() => st.arrange(e.shiftKey ? 'back' : 'backward'))
        return
      }
      if (e.altKey) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (st.tool === 'crop') st.cancelCrop()
        else if (st.selected.length > 0) st.setSelected([])
        else if (st.tool !== 'select') st.setTool('select')
        return
      }
      if (e.key === 'Enter' && st.tool === 'crop') { e.preventDefault(); st.applyCrop(); return }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.tool === 'select') { e.preventDefault(); st.deleteSelected(); return }
      if (e.key.startsWith('Arrow') && st.selected.length > 0 && st.tool === 'select') {
        e.preventDefault()
        const d = e.shiftKey ? 10 : 1
        st.nudgeSelected(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0)
        return
      }
      const next = TOOL_BY_KEY[k]
      if (next && !e.shiftKey) { e.preventDefault(); st.setTool(next) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openFile])

  const canvasReady = status === 'ready' && hasImage

  return (
    <div className={s.shell}>
      <TopBar actions={actions} onOpen={() => void openFile()} />
      <div className={s.body}>
        {canvasReady && <ToolRail />}
        <main className={s.stageWrap} aria-busy={status === 'loading'}>
          {canvasReady && <Canvas />}
          {canvasReady && tool === 'crop' && <div className={s.cropToast} role="note">{t('crop.hint')}</div>}
          {status === 'loading' && <div className={s.center}><Spinner size={22} label={t('loading')} /></div>}
          {status === 'empty' && (
            <div className={s.center}>
              <EmptyState
                icon={<ImageOff size={22} strokeWidth={1.75} />} title={t('empty.title')} description={t('empty.description')}
                action={<Button icon={<FolderOpen size={16} />} onClick={() => void openFile()}>{t('empty.action')}</Button>}
              />
            </div>
          )}
        </main>
        {canvasReady && (tool === 'crop' ? <CropPanel /> : <Properties />)}
      </div>
      <Toaster />
    </div>
  )
}

