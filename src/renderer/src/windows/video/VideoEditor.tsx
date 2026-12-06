import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, FolderOpen, Film, Redo2, Undo2 } from 'lucide-react'
import { Button, EmptyState, IconButton, Spinner, Toaster, toast, useThemeAndLanguage } from '@renderer/ui'
import { invoke } from '../../lib/api'
import { addEffect, deleteSelected, seekBy, splitAtPlayhead, stepFrames } from './actions'
import { Controls } from './Controls'
import { ExportModal } from './ExportModal'
import { Inspector } from './Inspector'
import { player } from './player'
import { useEditor } from './store'
import { Timeline } from './Timeline'
import { Viewer } from './Viewer'
import s from './video.module.css'

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/** Keys typed into these must never trigger editor shortcuts. */
function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.tagName !== 'INPUT') return false
  const type = (el as HTMLInputElement).type
  return !['range', 'checkbox', 'radio', 'button', 'color'].includes(type)
}

function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || isTyping(e.target) || !useEditor.getState().project) return
      if (document.querySelector('[aria-modal="true"]')) return
      const mod = e.ctrlKey || e.metaKey
      const k = e.key
      const lower = k.toLowerCase()
      const st = useEditor.getState()
      const onSlider = e.target instanceof HTMLInputElement && e.target.type === 'range'
      const handled = ((): boolean => {
        if (mod) {
          if (lower === 'z') { if (e.shiftKey) st.redo(); else st.undo(); return true }
          if (lower === 'y') { st.redo(); return true }
          return false
        }
        if (e.altKey) return false
        switch (k) {
          case ' ': player.toggle(); return true
          case 'ArrowLeft': if (onSlider) return false; if (e.shiftKey) seekBy(-1000); else stepFrames(-1); return true
          case 'ArrowRight': if (onSlider) return false; if (e.shiftKey) seekBy(1000); else stepFrames(1); return true
          case 'Home': player.seekOut(0); return true
          case 'End': player.seekOut(player.total()); return true
          case 'Delete': case 'Backspace': deleteSelected(); return true
          case 'Escape': st.select(null); return true
        }
        switch (lower) {
          case 'j': seekBy(-1000); return true
          case 'k': player.pause(); return true
          case 'l': if (player.video && !player.video.paused) seekBy(1000); else player.play(); return true
          case 's': splitAtPlayhead(); return true
          case 'z': addEffect('zoom'); return true
          case 'b': addEffect('blur'); return true
          case 'p': addEffect('pixelate'); return true
          case 't': addEffect('text'); return true
        }
        return false
      })()
      if (handled) e.preventDefault()
    }
    // Space on a focused button would otherwise also "click" it on key up.
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === ' ' && !isTyping(e.target) && useEditor.getState().project) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp) }
  }, [])
}

export default function VideoEditor(): React.JSX.Element {
  useThemeAndLanguage()
  const { t } = useTranslation('video')
  const project = useEditor((st) => st.project)
  const fileUrl = useEditor((st) => st.fileUrl)
  const canUndo = useEditor((st) => st.past.length > 0)
  const canRedo = useEditor((st) => st.future.length > 0)
  const [loading, setLoading] = useState(true)
  const [dragOver, setDragOver] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  useShortcuts()

  const load = useCallback(async (): Promise<void> => {
    try {
      const r = await invoke('video:load')
      const cur = useEditor.getState().project
      if (r && (!cur || cur.sourcePath !== r.path)) {
        player.pause()
        useEditor.getState().load(r.path, r.fileUrl, r.probe)
      }
    } catch {
      toast('error', t('errors.load'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => { void load() }, [load])
  // another video may have been opened from the app while this window stayed around
  useEffect(() => {
    const onFocus = (): void => { void load() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const openDialog = async (): Promise<void> => {
    try {
      await invoke('video:open')
      await load()
    } catch { toast('error', t('errors.open')) }
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (!file) return
    try {
      const path = window.glint.pathForFile(file)
      if (!path) throw new Error('no path')
      await invoke('video:open', path)
      await load()
    } catch { toast('error', t('errors.open')) }
  }

  if (!project || !fileUrl) {
    return (
      <div
        className={`${s.empty} ${dragOver ? s.emptyDrag : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)} onDrop={(e) => void onDrop(e)}
      >
        {loading ? <Spinner size={22} label={t('loading')} /> : (
          <EmptyState
            icon={<Film size={24} strokeWidth={1.75} />} title={t('empty.title')} description={t('empty.description')}
            action={<Button icon={<FolderOpen size={16} strokeWidth={1.75} />} onClick={() => void openDialog()}>{t('empty.open')}</Button>}
          />
        )}
        <Toaster />
      </div>
    )
  }

  return (
    <div className={s.app}>
      <header className={s.topbar}>
        <div className={s.fileInfo}>
          <Film size={18} strokeWidth={1.75} />
          <span className={s.fileName} title={project.sourcePath}>{baseName(project.sourcePath)}</span>
          <span className={s.fileMeta}>{project.width}×{project.height} · {Number(project.fps.toFixed(2))} fps</span>
        </div>
        <div className={s.topActions}>
          <IconButton aria-label={`${t('actions.undo')} (Ctrl+Z)`} disabled={!canUndo} onClick={() => useEditor.getState().undo()}><Undo2 size={18} strokeWidth={1.75} /></IconButton>
          <IconButton aria-label={`${t('actions.redo')} (Ctrl+Shift+Z)`} disabled={!canRedo} onClick={() => useEditor.getState().redo()}><Redo2 size={18} strokeWidth={1.75} /></IconButton>
          <Button icon={<Download size={16} strokeWidth={1.75} />} onClick={() => { player.pause(); setExportOpen(true) }}>{t('actions.export')}</Button>
        </div>
      </header>
      <main className={s.stageArea}>
        <Viewer fileUrl={fileUrl} />
        <Controls />
      </main>
      <Inspector />
      <section className={s.timelineArea}><Timeline /></section>
      <ExportModal open={exportOpen} project={project} onClose={() => setExportOpen(false)} />
      <Toaster />
    </div>
  )
}
