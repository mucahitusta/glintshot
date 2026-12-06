import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Clapperboard, Maximize, Monitor, ScanLine, Video, AppWindow, type LucideIcon } from 'lucide-react'
import type { CaptureIntent, CaptureMode, HotkeyAction, LibraryItem } from '@shared/types'
import { invoke, on } from '../../lib/api'
import { Button, Card, EmptyState, Kbd, toast, useSettings } from '../../ui'
import Thumb from './Thumb'
import { baseName } from './format'

const HOTKEY_ORDER: HotkeyAction[] = [
  'captureRegionCopy', 'captureRegionCopyPath', 'captureRegionEdit', 'captureRegionSave', 'captureFullscreen',
  'captureWindow', 'recordRegion', 'recordFullscreen', 'recordStop', 'openApp'
]

interface TileDef { key: string; icon: LucideIcon; hotkey?: HotkeyAction; run: () => Promise<void> }

export default function Home(): React.JSX.Element {
  const { t } = useTranslation('home')
  const { t: tc } = useTranslation('common')
  const { settings } = useSettings()
  const [items, setItems] = useState<LibraryItem[] | null>(null)

  useEffect(() => {
    let alive = true
    invoke('library:list').then((l) => { if (alive) setItems(l) }).catch(() => { if (alive) setItems([]) })
    const off = on('library:changed', (l) => setItems(l))
    return () => { alive = false; off() }
  }, [])

  const capture = (mode: CaptureMode, intent: CaptureIntent) => async (): Promise<void> => { await invoke('capture:start', mode, intent) }
  const tiles: TileDef[] = [
    { key: 'region', icon: ScanLine, hotkey: 'captureRegionEdit', run: capture('region', 'edit') },
    { key: 'window', icon: AppWindow, hotkey: 'captureWindow', run: capture('window', 'edit') },
    { key: 'fullscreen', icon: Maximize, hotkey: 'captureFullscreen', run: capture('fullscreen', 'edit') },
    { key: 'recordRegion', icon: Video, hotkey: 'recordRegion', run: capture('region', 'record') },
    { key: 'recordScreen', icon: Monitor, hotkey: 'recordFullscreen', run: capture('fullscreen', 'record') },
    { key: 'videoEditor', icon: Clapperboard, run: async () => { await invoke('video:open') } }
  ]

  const run = (def: TileDef): void => { def.run().catch(() => toast('error', t('startError'))) }
  const recent = items?.slice(0, 8) ?? []
  const open = (it: LibraryItem): void => {
    const p = it.kind === 'video' ? invoke('video:open', it.path) : invoke('library:edit', it.id)
    p.catch(() => toast('error', tc('error.generic')))
  }

  return (
    <div className="page">
      <section className="hero">
        <h2>{t('hero.title')}</h2>
        <p>{t('hero.subtitle')}</p>
      </section>

      <section className="tiles">
        {tiles.map((d) => {
          const Icon = d.icon
          return (
            <button key={d.key} type="button" className="tile" onClick={() => run(d)}>
              <span className="tile__icon"><Icon size={22} strokeWidth={1.75} /></span>
              <span className="tile__text">
                <span className="tile__title" style={{ display: 'block' }}>{t(`tiles.${d.key}.title`)}</span>
                <span className="tile__desc" style={{ display: 'block' }}>{t(`tiles.${d.key}.desc`)}</span>
              </span>
              {d.hotkey && settings?.hotkeys[d.hotkey] && <Kbd accelerator={settings.hotkeys[d.hotkey]} />}
            </button>
          )
        })}
      </section>

      <div className="home-cols">
        <Card>
          <div className="section-head">
            <h3>{t('recent.title')}</h3>
            {recent.length > 0 && <Button variant="ghost" size="sm" onClick={() => { window.location.hash = '/library' }}>{t('recent.viewAll')}</Button>}
          </div>
          {items && recent.length === 0 ? (
            <EmptyState icon={<Camera size={24} strokeWidth={1.75} />} title={t('recent.empty')} description={t('recent.emptyDesc')} />
          ) : (
            <div className="recent-grid">
              {recent.map((it) => (
                <button key={it.id} type="button" className="recent-item" onClick={() => open(it)} title={baseName(it.path)}>
                  <Thumb item={it} />
                  <div className="recent-item__name">{baseName(it.path)}</div>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card title={t('shortcuts.title')} description={t('shortcuts.desc')}>
          <ul className="shortcut-list">
            {HOTKEY_ORDER.map((a) => (
              <li key={a}>
                <span>{tc(`hotkeys.${a}`)}</span>
                {settings?.hotkeys[a] ? <Kbd accelerator={settings.hotkeys[a]} /> : <span className="ui-hint">{t('shortcuts.unassigned')}</span>}
              </li>
            ))}
          </ul>
          <div style={{ marginTop: 12 }}>
            <Button variant="secondary" size="sm" block onClick={() => { window.location.hash = '/settings/hotkeys' }}>{t('shortcuts.edit')}</Button>
          </div>
        </Card>
      </div>
    </div>
  )
}

