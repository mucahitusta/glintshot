import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, ExternalLink, FolderOpen, Images, Link2, Pencil, Search, Trash2 } from 'lucide-react'
import type { LibraryItem } from '@shared/types'
import { invoke, on } from '../../lib/api'
import { Button, ConfirmDialog, EmptyState, IconButton, Input, Select, Skeleton, Tabs, toast, useSettings } from '../../ui'
import Thumb from './Thumb'
import { baseName, formatBytes, formatDate } from './format'

type Filter = 'all' | 'image' | 'video'
type Sort = 'newest' | 'oldest' | 'largest'

export default function Library(): React.JSX.Element {
  const { t, i18n } = useTranslation('library')
  const { t: tc } = useTranslation('common')
  const { settings } = useSettings()
  const locale = settings?.language ?? i18n.language
  const [items, setItems] = useState<LibraryItem[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('newest')
  const [query, setQuery] = useState('')
  const [toDelete, setToDelete] = useState<LibraryItem | null>(null)

  useEffect(() => {
    let alive = true
    invoke('library:list').then((l) => { if (alive) setItems(l) }).catch(() => { if (alive) setItems([]) })
    const off = on('library:changed', (l) => setItems(l))
    return () => { alive = false; off() }
  }, [])

  const counts = useMemo(() => {
    const all = items ?? []
    return { all: all.length, image: all.filter((i) => i.kind === 'image').length, video: all.filter((i) => i.kind === 'video').length }
  }, [items])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = (items ?? []).filter((i) => (filter === 'all' || i.kind === filter) && (!q || baseName(i.path).toLowerCase().includes(q)))
    return list.sort((a, b) => sort === 'oldest' ? a.createdAt - b.createdAt : sort === 'largest' ? b.bytes - a.bytes : b.createdAt - a.createdAt)
  }, [items, filter, sort, query])

  const guard = (p: Promise<unknown>, okMsg?: string): void => {
    p.then(() => { if (okMsg) toast('success', okMsg) }).catch(() => toast('error', t('actionFailed')))
  }

  const edit = (it: LibraryItem): void => guard(it.kind === 'video' ? invoke('video:open', it.path) : invoke('library:edit', it.id))

  return (
    <div className="page">
      <div className="lib-bar">
        <Tabs
          aria-label={t('tabs.label')} value={filter} onChange={setFilter}
          items={[
            { value: 'all', label: t('tabs.all'), count: counts.all },
            { value: 'image', label: t('tabs.image'), count: counts.image },
            { value: 'video', label: t('tabs.video'), count: counts.video }
          ]}
        />
        <div className="lib-toolbar">
          <Input
            className="lib-toolbar__search" type="search" compact value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search')} aria-label={t('search')} leadingIcon={<Search size={16} />}
          />
          <Select
            className="lib-toolbar__sort" compact aria-label={t('sort.label')} value={sort} onChange={setSort}
            options={[{ value: 'newest', label: t('sort.newest') }, { value: 'oldest', label: t('sort.oldest') }, { value: 'largest', label: t('sort.largest') }]}
          />
        </div>
      </div>

      {items === null ? (
        <div className="lib-grid">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} height={220} style={{ borderRadius: 12 }} />)}</div>
      ) : counts.all === 0 ? (
        <EmptyState
          icon={<Images size={26} strokeWidth={1.75} />} title={t('empty.title')} description={t('empty.desc')}
          action={<Button onClick={() => guard(invoke('capture:start', 'region', 'edit'))}>{t('empty.action')}</Button>}
        />
      ) : visible.length === 0 ? (
        <EmptyState icon={<Search size={26} strokeWidth={1.75} />} title={t('noResults.title')} description={t('noResults.desc')} />
      ) : (
        <div className="lib-grid">
          {visible.map((it) => (
            <article key={it.id} className="lib-card">
              <Thumb item={it} />
              <div className="lib-card__actions">
                <IconButton size="sm" variant="secondary" aria-label={tc('actions.open')} onClick={() => guard(invoke('library:open', it.id))}><ExternalLink size={16} /></IconButton>
                <IconButton size="sm" variant="secondary" aria-label={tc('actions.edit')} onClick={() => edit(it)}><Pencil size={16} /></IconButton>
                {it.kind === 'image' && (
                  <IconButton size="sm" variant="secondary" aria-label={tc('actions.copy')} onClick={() => guard(invoke('library:copyImage', it.id), t('copied'))}><Copy size={16} /></IconButton>
                )}
                <IconButton size="sm" variant="secondary" aria-label={tc('actions.copyPath')} onClick={() => guard(invoke('library:copyPath', it.id), t('pathCopied'))}><Link2 size={16} /></IconButton>
                <IconButton size="sm" variant="secondary" aria-label={tc('actions.reveal')} onClick={() => guard(invoke('library:reveal', it.id))}><FolderOpen size={16} /></IconButton>
                <IconButton size="sm" variant="secondary" className="ui-btn--danger" aria-label={tc('actions.delete')} onClick={() => setToDelete(it)}><Trash2 size={16} /></IconButton>
              </div>
              <div className="lib-card__body">
                <div className="lib-card__name" title={it.path}>{baseName(it.path)}</div>
                <div className="lib-card__meta">
                  <span>{formatDate(it.createdAt, locale)}</span>
                </div>
                <div className="lib-card__meta">
                  <span>{formatBytes(it.bytes, locale)}</span>
                  {it.width > 0 && <span>{it.width} × {it.height}</span>}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={toDelete !== null} danger
        title={t('delete.title')}
        message={toDelete ? t('delete.message', { name: baseName(toDelete.path) }) : undefined}
        checkboxLabel={t('delete.alsoFile')}
        confirmLabel={t('delete.confirm')}
        onCancel={() => setToDelete(null)}
        onConfirm={async (alsoFile) => {
          const it = toDelete
          if (!it) return
          try {
            await invoke('library:remove', it.id, alsoFile)
            toast('success', t('deleted'))
          } catch {
            toast('error', t('actionFailed'))
          }
          setToDelete(null)
        }}
      />
    </div>
  )
}
