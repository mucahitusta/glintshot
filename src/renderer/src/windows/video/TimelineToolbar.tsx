import { useTranslation } from 'react-i18next'
import { Droplet, Grid3x3, Scissors, Search, Trash2, Type } from 'lucide-react'
import { IconButton } from '@renderer/ui'
import { addEffect, deleteSelected, splitAtPlayhead } from './actions'
import { useEditor } from './store'
import s from './video.module.css'

export function TimelineToolbar(): React.JSX.Element {
  const { t } = useTranslation('video')
  const hasSel = useEditor((st) => st.selection !== null)
  const icon = { size: 16, strokeWidth: 1.75 }
  return (
    <div className={s.toolGroup} role="toolbar" aria-label={t('timeline.toolbar')}>
      <IconButton aria-label={`${t('tools.split')} (S)`} size="sm" onClick={splitAtPlayhead}><Scissors {...icon} /></IconButton>
      <IconButton aria-label={`${t('tools.delete')} (Del)`} size="sm" disabled={!hasSel} onClick={deleteSelected}><Trash2 {...icon} /></IconButton>
      <span className={s.toolSep} />
      <IconButton aria-label={`${t('tools.zoom')} (Z)`} size="sm" onClick={() => addEffect('zoom')}><Search {...icon} /></IconButton>
      <IconButton aria-label={`${t('tools.blur')} (B)`} size="sm" onClick={() => addEffect('blur')}><Droplet {...icon} /></IconButton>
      <IconButton aria-label={`${t('tools.pixelate')} (P)`} size="sm" onClick={() => addEffect('pixelate')}><Grid3x3 {...icon} /></IconButton>
      <IconButton aria-label={`${t('tools.text')} (T)`} size="sm" onClick={() => addEffect('text')}><Type {...icon} /></IconButton>
    </div>
  )
}
