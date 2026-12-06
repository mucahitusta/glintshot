import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Crop, Film, Home as HomeIcon, Images, Info, Settings as SettingsIcon, Video, type LucideIcon } from 'lucide-react'
import { Button, Toaster, toast, useThemeAndLanguage } from '../../ui'
import { invoke, on } from '../../lib/api'
import Logo from './Logo'
import Home from './Home'
import Library from './Library'
import Settings from './Settings'
import { AboutPage } from './About'
import { normalizeRoute, useRoute } from './useRoute'
import './app.css'

interface NavItem { to: string; icon: LucideIcon; label: string; match: (r: string) => boolean }

export default function AppShell(): React.JSX.Element {
  const { t } = useTranslation('common')
  const [route, go] = useRoute()
  useThemeAndLanguage()

  useEffect(() => on('navigate', (r) => go(normalizeRoute(r))), [go])
  useEffect(() => on('toast', (p) => {
    const [ns, key] = p.messageKey.includes(':') ? p.messageKey.split(':') : ['common', p.messageKey]
    const msg = t(key, { ns, ...p.params })
    toast(p.kind, msg)
  }), [t])

  const nav: NavItem[] = [
    { to: '/', icon: HomeIcon, label: t('nav.home'), match: (r) => r === '/' || r === '' },
    { to: '/library', icon: Images, label: t('nav.library'), match: (r) => r.startsWith('/library') },
    { to: '/settings', icon: SettingsIcon, label: t('nav.settings'), match: (r) => r.startsWith('/settings') },
    { to: '/about', icon: Info, label: t('nav.about'), match: (r) => r.startsWith('/about') }
  ]
  const current = nav.find((n) => n.match(route))
  const title = current?.label ?? t('nav.home')

  const start = (mode: 'region' | 'fullscreen', intent: 'edit' | 'record'): void => {
    invoke('capture:start', mode, intent).catch(() => toast('error', t('error.generic')))
  }

  const page = route.startsWith('/library') ? <Library />
    : route.startsWith('/settings') ? <Settings section={route.split('/')[2]} />
      : route.startsWith('/about') ? <AboutPage />
        : <Home />

  return (
    <div className="app">
      <aside className="app-side">
        <div className="app-brand">
          <Logo size={32} />
          <span className="app-brand__name">{t('app.name')}</span>
        </div>
        <nav className="app-nav" aria-label={t('nav.main')}>
          {nav.slice(0, 2).map((n) => <NavLink key={n.to} item={n} active={n.match(route)} onGo={go} />)}
          <button type="button" className="app-nav__item" onClick={() => void invoke('video:open')}>
            <Film size={18} strokeWidth={1.75} />
            <span>{t('nav.videoEditor')}</span>
          </button>
          {nav.slice(2).map((n) => <NavLink key={n.to} item={n} active={n.match(route)} onGo={go} />)}
        </nav>
        <div className="app-side__foot">{t('app.tagline')}</div>
      </aside>
      <div className="app-main">
        <header className="app-top">
          <h1 className="app-top__title">{title}</h1>
          <div className="app-top__actions">
            <Button variant="secondary" size="sm" icon={<Video size={16} strokeWidth={1.75} />} onClick={() => start('fullscreen', 'record')}>
              {t('quick.recordScreen')}
            </Button>
            <Button size="sm" icon={<Crop size={16} strokeWidth={1.75} />} onClick={() => start('region', 'edit')}>
              {t('quick.captureRegion')}
            </Button>
          </div>
        </header>
        <main className="app-content">{page}</main>
      </div>
      <Toaster />
    </div>
  )
}

function NavLink({ item, active, onGo }: { item: NavItem; active: boolean; onGo: (r: string) => void }): React.JSX.Element {
  const Icon = item.icon
  return (
    <a
      href={`#${item.to}`}
      className={`app-nav__item${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={(e) => { e.preventDefault(); onGo(item.to) }}
    >
      <Icon size={18} strokeWidth={1.75} />
      <span>{item.label}</span>
    </a>
  )
}
