import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pause, Play, Square, Trash2 } from 'lucide-react'
import type { RecorderStatus } from '@shared/types'
import { formatElapsed } from '@shared/recording'
import { invoke, on } from '@renderer/lib/api'
import { useThemeAndLanguage } from '@renderer/ui'
import s from './RecorderHud.module.css'

const CONFIRM_MS = 3000

export default function RecorderHud(): React.JSX.Element {
  useThemeAndLanguage()
  const { t } = useTranslation('recorder')
  const [status, setStatus] = useState<RecorderStatus>({ state: 'idle', elapsedMs: 0 })
  const [confirming, setConfirming] = useState(false)
  const confirmTimer = useRef<number | null>(null)

  useEffect(() => {
    const prev = [document.documentElement.style.background, document.body.style.background]
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    document.body.style.overflow = 'hidden'
    const off = on('recorder:status', setStatus)
    void invoke('recorder:status').then(setStatus).catch(() => undefined)
    return () => {
      off()
      document.documentElement.style.background = prev[0]
      document.body.style.background = prev[1]
    }
  }, [])

  useEffect(() => () => { if (confirmTimer.current) window.clearTimeout(confirmTimer.current) }, [])

  const discard = (): void => {
    if (!confirming) {
      setConfirming(true)
      confirmTimer.current = window.setTimeout(() => setConfirming(false), CONFIRM_MS)
      return
    }
    void invoke('recorder:cancel')
  }

  if (status.state === 'countdown') {
    return (
      <div className={s.pill} role="group" aria-label={t('hud.label')}>
        <div className={s.count} aria-live="polite">
          <span className={s.big}>{status.countdown ?? ''}</span>
          <span className={s.label}>{t('hud.startingIn', { count: status.countdown ?? 0 })}</span>
        </div>
        <button type="button" className={s.btn} onClick={() => void invoke('recorder:cancel')} aria-label={t('hud.cancel')} title={t('hud.cancel')}>
          <Trash2 size={16} strokeWidth={1.75} />
        </button>
      </div>
    )
  }

  if (status.state === 'processing') {
    return (
      <div className={s.pill} role="status" aria-label={t('hud.label')}>
        <span className={s.spinner} aria-hidden />
        <span className={s.time}>{t('hud.saving')}</span>
      </div>
    )
  }

  const paused = status.state === 'paused'
  const time = formatElapsed(status.elapsedMs)
  return (
    <div className={s.pill} role="group" aria-label={t('hud.label')}>
      <span className={`${s.dot} ${paused ? s.dotPaused : ''}`} aria-hidden />
      <span className={s.time} aria-label={t('hud.elapsed', { time })}>{confirming ? <span className={s.label}>{t('hud.confirmDiscard')}</span> : time}</span>
      <button
        type="button"
        className={s.btn}
        onClick={() => void invoke(paused ? 'recorder:resume' : 'recorder:pause')}
        aria-label={paused ? t('hud.resume') : t('hud.pause')}
        title={paused ? t('hud.resume') : t('hud.pause')}
      >
        {paused ? <Play size={16} strokeWidth={1.75} /> : <Pause size={16} strokeWidth={1.75} />}
      </button>
      <button type="button" className={`${s.btn} ${s.stop}`} onClick={() => void invoke('recorder:stop')} aria-label={t('hud.stop')} title={t('hud.stop')}>
        <Square size={14} strokeWidth={1.75} fill="currentColor" />
      </button>
      <button
        type="button"
        className={`${s.btn} ${confirming ? s.danger : ''}`}
        onClick={discard}
        aria-label={confirming ? t('hud.confirmDiscard') : t('hud.cancel')}
        title={confirming ? t('hud.confirmDiscard') : t('hud.cancel')}
      >
        <Trash2 size={16} strokeWidth={1.75} />
      </button>
    </div>
  )
}
