import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Copy, Download, FolderOpen, Maximize, Minus, Plus, Redo2, Save, Undo2, Link2 } from 'lucide-react'
import { canRedo, canUndo, effectiveBounds } from '@shared/editor'
import type { ImageFormat } from '@shared/types'
import { Button, IconButton, Tooltip } from '@renderer/ui'
import type { EditorActions } from './actions'
import { isDirty, useEditor } from './store'
import { nextZoom } from './tools'
import s from './Editor.module.css'

const FORMATS: ImageFormat[] = ['png', 'jpg', 'webp']

function ExportMenu({ onPick, disabled }: { onPick: (f: ImageFormat) => void; disabled: boolean }): React.JSX.Element {
  const { t } = useTranslation('editor')
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', key) }
  }, [open])
  return (
    <div ref={ref} className={s.menuWrap}>
      <Button variant="secondary" size="sm" icon={<Download size={16} />} disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {t('actions.export')}
        <ChevronDown size={14} />
      </Button>
      {open && (
        <div className={s.menu} role="menu" aria-label={t('actions.export')}>
          {FORMATS.map((f) => (
            <button key={f} type="button" role="menuitem" className={s.menuItem} onClick={() => { setOpen(false); onPick(f) }}>
              {t(`formats.${f}`)}
              <span className={s.menuExt}>.{f}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function TopBar({ actions, onOpen }: { actions: EditorActions; onOpen: () => void }): React.JSX.Element {
  const { t } = useTranslation('editor')
  const source = useEditor((st) => st.source)
  const history = useEditor((st) => st.history)
  const dirty = useEditor(isDirty)
  const zoom = useEditor((st) => st.view.zoom)
  const ready = useEditor((st) => st.image !== null)
  const doc = history.present
  const b = effectiveBounds(doc)
  const st = useEditor.getState
  const zoomTo = (z: number): void => useEditor.getState().zoomAt(z)

  return (
    <header className={s.topbar}>
      <div className={s.fileInfo}>
        <IconButton variant="ghost" size="sm" aria-label={t('actions.open')} onClick={onOpen}><FolderOpen size={17} strokeWidth={1.75} /></IconButton>
        <div className={s.fileText}>
          <span className={s.fileName} title={source?.path ?? undefined}>{source?.fileName ?? t('untitled')}{dirty && <span className={s.dirty} title={t('status.unsaved')} />}</span>
          {ready && (
            <span className={s.fileMeta}>
              {t('status.size', { width: b.width, height: b.height })}{doc.crop ? ` · ${t('status.cropped')}` : ''}
            </span>
          )}
        </div>
      </div>

      <div className={s.topCenter}>
        <div className={s.group}>
          <Tooltip label={t('actions.undo')} placement="bottom"><IconButton size="sm" aria-label={t('actions.undo')} disabled={!ready || !canUndo(history)} onClick={() => st().undo()}><Undo2 size={17} strokeWidth={1.75} /></IconButton></Tooltip>
          <Tooltip label={t('actions.redo')} placement="bottom"><IconButton size="sm" aria-label={t('actions.redo')} disabled={!ready || !canRedo(history)} onClick={() => st().redo()}><Redo2 size={17} strokeWidth={1.75} /></IconButton></Tooltip>
        </div>
        <div className={s.group} role="group" aria-label={t('zoom.label')}>
          <Tooltip label={t('zoom.out')} placement="bottom"><IconButton size="sm" aria-label={t('zoom.out')} disabled={!ready} onClick={() => zoomTo(nextZoom(zoom, -1))}><Minus size={16} strokeWidth={1.75} /></IconButton></Tooltip>
          <Tooltip label={t('zoom.actual')} placement="bottom">
            <button type="button" className={s.zoomValue} disabled={!ready} onClick={() => zoomTo(1)} aria-label={t('zoom.actual')}>{Math.round(zoom * 100)}%</button>
          </Tooltip>
          <Tooltip label={t('zoom.in')} placement="bottom"><IconButton size="sm" aria-label={t('zoom.in')} disabled={!ready} onClick={() => zoomTo(nextZoom(zoom, 1))}><Plus size={16} strokeWidth={1.75} /></IconButton></Tooltip>
          <Tooltip label={t('zoom.fit')} placement="bottom"><IconButton size="sm" aria-label={t('zoom.fit')} disabled={!ready} onClick={() => st().fit()}><Maximize size={16} strokeWidth={1.75} /></IconButton></Tooltip>
        </div>
      </div>

      <div className={s.topActions}>
        <Tooltip label={t('actions.copyTip')} placement="bottom">
          <Button size="sm" icon={<Copy size={16} />} disabled={!ready || actions.busy} onClick={() => void actions.copy()}>{t('actions.copy')}</Button>
        </Tooltip>
        <Tooltip label={t('actions.copyPathTip')} placement="bottom">
          <Button variant="secondary" size="sm" icon={<Link2 size={16} />} disabled={!ready || actions.busy} onClick={() => void actions.copyPath()}>{t('actions.copyPath')}</Button>
        </Tooltip>
        <Button variant="secondary" size="sm" icon={<Save size={16} />} disabled={!ready || actions.busy} onClick={() => void actions.save()}>{t('actions.save')}</Button>
        <Button variant="secondary" size="sm" disabled={!ready || actions.busy} onClick={() => void actions.saveAs()}>{t('actions.saveAs')}</Button>
        <ExportMenu disabled={!ready || actions.busy} onPick={(f) => void actions.saveAs(f)} />
      </div>
    </header>
  )
}
