// The multi-track editor window ('#/video'): top bar, side panels (panels.ts), the viewer (or the empty stage),
// the inspector (inspector.ts) and the timeline slot (timeline/index.ts).
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Spinner, Toaster, useThemeAndLanguage } from '@renderer/ui'
import { on } from '../../lib/api'
import { CloseGuard } from './CloseGuard'
import { registerDefaultShortcuts } from './defaultShortcuts'
import { dropFiles, isEmptyComp, loadDocument, startAutosave } from './document'
import { EmptyStage } from './EmptyStage'
import { ExportModal } from './ExportModal'
import { registerBuiltins } from './extensions'
import { InspectorSlot } from './InspectorSlot'
import { media } from './media'
import { useShortcutHandler } from './shortcuts'
import { SidePanel } from './SidePanel'
import { useEditor } from './store'
import { Timeline } from './timeline'
import { RecoveryBanner, TopBar } from './TopBar'
import { Viewer } from './Viewer'
import s from './editor.module.css'

registerBuiltins()

/** Files dropped anywhere else in the window join the media bin; over [data-drop="place"] they go on the timeline. */
function useWindowDrop(): void {
  useEffect(() => {
    const onOver = (e: DragEvent): void => {
      if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }
    }
    const onDrop = (e: DragEvent): void => {
      const files = e.dataTransfer?.files
      e.preventDefault()
      if (!files || files.length === 0) return
      const place = e.target instanceof Element && e.target.closest('[data-drop="place"]') !== null
      void dropFiles(files, { place })
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => { window.removeEventListener('dragover', onOver); window.removeEventListener('drop', onDrop) }
  }, [])
}

function useDocumentLifecycle(): void {
  useEffect(() => {
    void loadDocument()
    const offChanged = on('comp:documentChanged', () => { void loadDocument() })
    const offAutosave = startAutosave()
    const offShortcuts = registerDefaultShortcuts()
    const onUnload = (): void => media.clear()
    window.addEventListener('unload', onUnload)
    return () => {
      offChanged()
      offAutosave()
      offShortcuts()
      window.removeEventListener('unload', onUnload)
    }
  }, [])
}

function CenterStage(): React.JSX.Element {
  const empty = useEditor((st) => isEmptyComp(st.comp))
  return empty ? <div className={s.stage} data-drop="place"><EmptyStage /></div> : <Viewer />
}

const TL_KEY = 'glint.timelineHeight'
const clampTl = (h: number): number => Math.round(Math.min(window.innerHeight * 0.7, Math.max(180, h)))

/** Drag handle on top of the timeline: sets the timeline height (remembered between sessions). */
function TimelineResizer(): React.JSX.Element {
  const { t } = useTranslation('video')
  useEffect(() => {
    const saved = Number(localStorage.getItem(TL_KEY))
    const h = clampTl(saved > 0 ? saved : window.innerHeight * 0.36)
    document.documentElement.style.setProperty('--tl-h', `${h}px`)
  }, [])
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent): void => {
      const h = clampTl(window.innerHeight - ev.clientY)
      document.documentElement.style.setProperty('--tl-h', `${h}px`)
      localStorage.setItem(TL_KEY, String(h))
    }
    const up = (): void => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  return <div className={s.tlResizer} role="separator" aria-orientation="horizontal" aria-label={t('timeline.resize')} onPointerDown={onPointerDown} />
}

export default function VideoEditor(): React.JSX.Element {
  useThemeAndLanguage()
  const { t } = useTranslation('video')
  const loaded = useEditor((st) => st.loaded)
  useDocumentLifecycle()
  useShortcutHandler()
  useWindowDrop()

  if (!loaded) {
    return <div className={s.loading}><Spinner size={22} label={t('loading')} /><Toaster /></div>
  }
  return (
    <div className={s.app}>
      <TopBar />
      <RecoveryBanner />
      <SidePanel />
      <CenterStage />
      <InspectorSlot />
      <section className={s.timelineArea} data-drop="place" aria-label={t('timeline.label')}><TimelineResizer /><Timeline /></section>
      <ExportModal />
      <CloseGuard />
      <Toaster />
    </div>
  )
}
