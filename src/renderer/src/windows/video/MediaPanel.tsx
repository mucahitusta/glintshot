// The Media panel: import files, drop files from the OS, and the asset bin. Drag an asset onto the viewer (or
// double-click / Enter) to add it at the playhead.
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Film, Image as ImageIcon, Music, Plus } from 'lucide-react'
import type { Composition, MediaAsset } from '@shared/comp/types'
import { Button } from '@renderer/ui'
import { addAssetsToTimeline, ASSET_DRAG_TYPE, dropFiles, importMedia } from './document'
import { formatDuration } from './format'
import { mediaUrl } from './media'
import { useEditor } from './store'
import { THUMB_H, THUMB_W, videoThumb } from './thumbs'
import s from './editor.module.css'

const KIND_ICON = { video: Film, image: ImageIcon, audio: Music } as const

const VideoThumb = memo(function VideoThumb({ asset }: { asset: MediaAsset }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let alive = true
    void videoThumb(asset.path, asset.durationMs).then((src) => {
      const ctx = ref.current?.getContext('2d')
      if (alive && src && ctx) ctx.drawImage(src, 0, 0)
    })
    return () => { alive = false }
  }, [asset.path, asset.durationMs])
  return <canvas ref={ref} width={THUMB_W} height={THUMB_H} />
})

function usedAssetIds(comp: Composition): Set<string> {
  const out = new Set<string>()
  for (const tr of comp.tracks) for (const c of tr.clips) if ('assetId' in c) out.add(c.assetId)
  return out
}

const AssetCard = memo(function AssetCard({ asset, used }: { asset: MediaAsset; used: boolean }): React.JSX.Element {
  const { t } = useTranslation('video')
  const Icon = KIND_ICON[asset.kind]
  return (
    <button
      type="button" className={s.asset} draggable title={t('media.addHint', { name: asset.name })}
      onDragStart={(e) => {
        e.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id)
        e.dataTransfer.effectAllowed = 'copy'
      }}
      onDoubleClick={() => addAssetsToTimeline([asset.id])}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addAssetsToTimeline([asset.id]) } }}
    >
      <span className={s.assetThumb}>
        {asset.kind === 'video' && <VideoThumb asset={asset} />}
        {asset.kind === 'image' && <img src={mediaUrl(asset.path)} alt="" draggable={false} crossOrigin="anonymous" />}
        {asset.kind === 'audio' && <Music size={28} strokeWidth={1.5} />}
        <span className={s.assetKind}><Icon size={14} strokeWidth={2} /></span>
        {asset.kind !== 'image' && <span className={s.assetBadge}>{formatDuration(asset.durationMs)}</span>}
      </span>
      <span className={`${s.assetName} ${used ? s.assetUsed : ''}`}>{asset.name}</span>
    </button>
  )
})

export function MediaPanel(): React.JSX.Element {
  const { t } = useTranslation('video')
  const comp = useEditor((st) => st.comp)
  const [over, setOver] = useState(false)
  const assets = useMemo(() => Object.values(comp.assets).sort((a, b) => a.name.localeCompare(b.name)), [comp.assets])
  const used = useMemo(() => usedAssetIds(comp), [comp])

  return (
    <div
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        void dropFiles(e.dataTransfer.files, { place: false })
      }}
    >
      <Button block variant="secondary" icon={<Plus size={16} strokeWidth={1.75} />} onClick={() => void importMedia()}>{t('media.import')}</Button>
      <div className={`${s.dropHint} ${over ? s.dropHintOn : ''}`}>{t('media.dropHint')}</div>
      {assets.length === 0
        ? <p className={s.panelEmpty}>{t('media.empty')}</p>
        : <div className={s.assetGrid}>{assets.map((a) => <AssetCard key={a.id} asset={a} used={used.has(a.id)} />)}</div>}
    </div>
  )
}
