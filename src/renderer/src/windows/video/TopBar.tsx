// Top bar (project name, dirty marker, undo/redo, save, export) and the recovery banner.
import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clapperboard, Download, Redo2, Save, Undo2 } from 'lucide-react'
import { Button, IconButton } from '@renderer/ui'
import { dismissRecovered, renameProject, saveDocument } from './document'
import { preview } from './preview'
import { useEditor } from './store'
import s from './editor.module.css'

const ICON = { size: 18, strokeWidth: 1.75 } as const

const ProjectName = memo(function ProjectName(): React.JSX.Element {
  const { t } = useTranslation('video')
  const name = useEditor((st) => st.comp.name)
  const dirty = useEditor((st) => st.dirty)
  const [draft, setDraft] = useState(name)
  useEffect(() => setDraft(name), [name])
  return (
    <div className={s.nameWrap}>
      <input
        className={s.nameInput} value={draft} aria-label={t('top.projectName')} spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { renameProject(draft); setDraft(useEditor.getState().comp.name) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') { setDraft(name); e.currentTarget.blur() }
        }}
      />
      {dirty && <span className={s.dirtyDot} title={t('top.unsaved')} aria-label={t('top.unsaved')} role="img" />}
    </div>
  )
})

function TopBarImpl(): React.JSX.Element {
  const { t } = useTranslation('video')
  const canUndo = useEditor((st) => st.past.length > 0)
  const canRedo = useEditor((st) => st.future.length > 0)
  const [saving, setSaving] = useState(false)
  const save = async (): Promise<void> => {
    setSaving(true)
    try { await saveDocument(false) } finally { setSaving(false) }
  }
  return (
    <header className={s.topbar}>
      <span className={s.brand}><Clapperboard {...ICON} /></span>
      <ProjectName />
      <div className={s.topActions}>
        <IconButton aria-label={`${t('top.undo')} (Ctrl+Z)`} disabled={!canUndo} onClick={() => useEditor.getState().undo()}><Undo2 {...ICON} /></IconButton>
        <IconButton aria-label={`${t('top.redo')} (Ctrl+Shift+Z)`} disabled={!canRedo} onClick={() => useEditor.getState().redo()}><Redo2 {...ICON} /></IconButton>
        <span className={s.topSep} />
        <Button variant="secondary" size="sm" loading={saving} icon={<Save size={16} strokeWidth={1.75} />} title="Ctrl+S" onClick={() => void save()}>{t('top.save')}</Button>
        <Button
          size="sm" icon={<Download size={16} strokeWidth={1.75} />} title="Ctrl+E"
          onClick={() => { preview.pause(); useEditor.getState().setExportOpen(true) }}
        >
          {t('top.export')}
        </Button>
      </div>
    </header>
  )
}

export const TopBar = memo(TopBarImpl)

export const RecoveryBanner = memo(function RecoveryBanner(): React.JSX.Element | null {
  const { t } = useTranslation('video')
  const recovered = useEditor((st) => st.recovered)
  if (!recovered) return null
  return (
    <div className={s.banner} role="status">
      <span>{t('top.recovered')}</span>
      <Button size="sm" variant="secondary" onClick={() => void saveDocument(false)}>{t('top.save')}</Button>
      <Button size="sm" variant="ghost" onClick={() => void dismissRecovered()}>{t('top.dismiss')}</Button>
    </div>
  )
})
