// Transition in/out of a visual clip: kind (icon grid) + duration (clamped by ops.setTransition), or none.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ban, Blend, ChevronsDown, ChevronsLeft, ChevronsRight, ChevronsUp, Droplet, Moon, Sun,
  ZoomIn, ZoomOut, type LucideIcon
} from 'lucide-react'
import { TRANSITION_KINDS, type Clip, type Transition, type TransitionKind } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { ops, opsWith } from '../../store'
import { editKey } from '../anim'
import { SliderNumber } from '../controls'
import s from '../inspector.module.css'

export const TRANSITION_ICONS: Record<TransitionKind, LucideIcon> = {
  crossfade: Blend, dipBlack: Moon, dipWhite: Sun,
  slideLeft: ArrowLeft, slideRight: ArrowRight, slideUp: ArrowUp, slideDown: ArrowDown,
  wipeLeft: ChevronsLeft, wipeRight: ChevronsRight, wipeUp: ChevronsUp, wipeDown: ChevronsDown,
  zoomIn: ZoomIn, zoomOut: ZoomOut, blur: Droplet
}

const DEFAULT_MS = 500

function TransitionEditor({ clip, which }: { clip: Clip; which: 'in' | 'out' }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const cur: Transition | null = which === 'in' ? clip.transitionIn : clip.transitionOut
  const set = (tr: Transition | null): void => { ops.setTransition(clip.id, which, tr) }
  return (
    <>
      <div className={s.sub}>{t(`transitions.${which}`)}{cur ? ` · ${t(`transitions.kind.${cur.kind}`)}` : ''}</div>
      <div className={s.grid5} role="radiogroup" aria-label={t(`transitions.${which}`)}>
        <button type="button" role="radio" aria-checked={!cur} className={`${s.btn} ${!cur ? s.btnOn : ''}`} title={t('common.none')} aria-label={t('common.none')} onClick={() => set(null)}>
          <Ban size={13} />
        </button>
        {TRANSITION_KINDS.map((k) => {
          const Icon = TRANSITION_ICONS[k]
          const on = cur?.kind === k
          return (
            <button
              key={k} type="button" role="radio" aria-checked={on} className={`${s.btn} ${on ? s.btnOn : ''}`} title={t(`transitions.kind.${k}`)}
              aria-label={t(`transitions.kind.${k}`)} onClick={() => set({ kind: k, durationMs: cur?.durationMs ?? DEFAULT_MS })}
            >
              <Icon size={13} />
            </button>
          )
        })}
      </div>
      {cur && (
        <SliderNumber
          label={t('transitions.duration')} unit="ms" step={50} precision={0} min={0} max={clip.duration / 2} range={[0, Math.min(3000, clip.duration / 2)]}
          value={cur.durationMs}
          onChange={(v) => opsWith(editKey(clip.id, `transition.${which}`)).setTransition(clip.id, which, { kind: cur.kind, durationMs: v })}
        />
      )}
    </>
  )
}

function TransitionsSectionImpl({ clip }: InspectorSectionProps): React.JSX.Element {
  return (
    <>
      <TransitionEditor clip={clip} which="in" />
      <TransitionEditor clip={clip} which="out" />
    </>
  )
}

export const TransitionsSection = memo(TransitionsSectionImpl)
