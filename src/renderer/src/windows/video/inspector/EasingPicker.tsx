// Easing picker for the selected keyframe: every easing with a small curve drawn from the real ease() function.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2, X } from 'lucide-react'
import { ease } from '@shared/comp/animate'
import { EASINGS, type Easing } from '@shared/comp/types'
import s from './inspector.module.css'

const W = 28
const H = 18
const PAD = 3

function curvePath(e: Easing): string {
  const n = 32
  const pts: string[] = []
  for (let i = 0; i <= n; i++) {
    const p = i / n
    // overshooting curves (back/elastic) stay readable: y range -0.25..1.25
    const y = ease(e, p)
    const px = PAD + p * (W - 2 * PAD)
    const py = H - PAD - ((y + 0.25) / 1.5) * (H - 2 * PAD)
    pts.push(`${i === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`)
  }
  return pts.join(' ')
}

const PATHS: Record<Easing, string> = Object.fromEntries(EASINGS.map((e) => [e, curvePath(e)])) as Record<Easing, string>

export function EasingIcon({ easing }: { easing: Easing }): React.JSX.Element {
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <path d={PATHS[easing]} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

interface EasingPickerProps {
  value: Easing
  onChange: (e: Easing) => void
  onDelete: () => void
  onClose: () => void
}

function EasingPickerImpl({ value, onChange, onDelete, onClose }: EasingPickerProps): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  return (
    <div className={s.easing} role="group" aria-label={t('kf.easing')}>
      <div className={s.easingHead}>
        <span>{t('kf.selected')}</span>
        <button type="button" className={`${s.iconBtn} ${s.danger}`} title={t('kf.delete')} aria-label={t('kf.delete')} onClick={onDelete}>
          <Trash2 size={13} />
        </button>
        <button type="button" className={s.iconBtn} title={t('kf.deselect')} aria-label={t('kf.deselect')} onClick={onClose}>
          <X size={13} />
        </button>
      </div>
      <div className={s.easingGrid}>
        {EASINGS.map((e) => (
          <button key={e} type="button" className={s.easeBtn} aria-pressed={e === value} title={t(`easing.${e}`)} onClick={() => onChange(e)}>
            <EasingIcon easing={e} />
            <span>{t(`easing.${e}`)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export const EasingPicker = memo(EasingPickerImpl)
