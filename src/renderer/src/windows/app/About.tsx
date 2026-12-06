import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, RotateCcw } from 'lucide-react'
import { invoke } from '../../lib/api'
import { Button, Card, ConfirmDialog, toast, useSettingsStore } from '../../ui'
import Logo from './Logo'

const GITHUB = 'https://github.com/mucahitusta/glintshot'

export function AboutSection(): React.JSX.Element {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const [info, setInfo] = useState<{ version: string; platform: string } | null>(null)
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    invoke('app:info').then(setInfo).catch(() => setInfo(null))
  }, [])

  const reset = async (): Promise<void> => {
    try {
      const s = await invoke('settings:reset')
      useSettingsStore.setState({ settings: s })
      toast('success', t('about.reset.done'))
    } catch {
      toast('error', tc('error.generic'))
    }
    setConfirm(false)
  }

  return (
    <>
      <Card>
        <div className="about-hero">
          <Logo size={56} />
          <div>
            <h2>{tc('app.name')}</h2>
            <p>{info ? t('about.version', { version: info.version }) : t('about.desc')}</p>
          </div>
        </div>
        <p style={{ marginTop: 16, color: 'var(--muted)' }}>{t('about.desc')}</p>
        <dl className="about-list">
          <dt>{t('about.license')}</dt><dd>{t('about.licenseValue')}</dd>
          <dt>{t('about.platform')}</dt><dd>{info?.platform ?? '—'}</dd>
          <dt>{t('about.source')}</dt>
          <dd>
            <Button variant="secondary" size="sm" icon={<ExternalLink size={14} />} onClick={() => void invoke('app:openExternal', GITHUB)}>{t('about.github')}</Button>
          </dd>
        </dl>
      </Card>
      <Card title={t('about.reset.title')} description={t('about.reset.desc')}>
        <Button variant="danger" icon={<RotateCcw size={16} />} onClick={() => setConfirm(true)}>{t('about.reset.button')}</Button>
      </Card>
      <ConfirmDialog
        open={confirm} danger title={t('about.reset.confirmTitle')} message={t('about.reset.confirmMessage')}
        confirmLabel={t('about.reset.confirm')} onCancel={() => setConfirm(false)} onConfirm={reset}
      />
    </>
  )
}

export function AboutPage(): React.JSX.Element {
  return <div className="page" style={{ maxWidth: 720 }}><AboutSection /></div>
}
