// Shown in place of the viewer while the composition has no clips: a drop zone, import / open buttons and recent
// projects.
import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileVideo, FolderOpen, Plus, Upload } from 'lucide-react'
import type { RecentProject } from '@shared/comp/io'
import { Button } from '@renderer/ui'
import { invoke } from '../../lib/api'
import { addAssetsToTimeline, ASSET_DRAG_TYPE, dropFiles, importMedia, openProject } from './document'
import s from './editor.module.css'

const MAX_RECENT = 6

function EmptyStageImpl(): React.JSX.Element {
  const { t, i18n } = useTranslation('video')
  const [over, setOver] = useState(false)
  const [recent, setRecent] = useState<RecentProject[]>([])
  useEffect(() => {
    let alive = true
    invoke('comp:recent').then((r) => { if (alive) setRecent(r.slice(0, MAX_RECENT)) }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })

  return (
    <div
      className={s.emptyStage}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE)
        if (assetId) addAssetsToTimeline([assetId], 0)
        else if (e.dataTransfer.files.length) void dropFiles(e.dataTransfer.files, { place: true })
      }}
    >
      <div>
        <div className={`${s.dropZone} ${over ? s.dropZoneOn : ''}`}>
          <Upload size={32} strokeWidth={1.5} />
          <h2>{t('empty.title')}</h2>
          <p>{t('empty.description')}</p>
          <div className={s.dropActions}>
            <Button icon={<Plus size={16} strokeWidth={1.75} />} onClick={() => void importMedia(undefined, { place: true })}>{t('empty.import')}</Button>
            <Button variant="secondary" icon={<FolderOpen size={16} strokeWidth={1.75} />} onClick={() => void openProject()}>{t('empty.openProject')}</Button>
          </div>
        </div>
        {recent.length > 0 && (
          <div className={s.recent}>
            <h3>{t('empty.recent')}</h3>
            {recent.map((r) => (
              <button key={r.path} type="button" className={s.recentItem} title={r.path} onClick={() => void openProject(r.path)}>
                <FileVideo size={16} strokeWidth={1.75} />
                <span className={s.recentName}>{r.name}</span>
                <span className={s.recentDate}>{date.format(r.updatedAt)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export const EmptyStage = memo(EmptyStageImpl)
