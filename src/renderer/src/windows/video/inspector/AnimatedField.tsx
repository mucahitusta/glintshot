// A keyframe-able numeric property: the value AT THE PLAYHEAD, a diamond toggling a keyframe there, prev/next
// keyframe arrows (seek + select) and, for the selected keyframe, an easing picker with delete. With keyframes,
// editing the value sets/inserts a keyframe at the playhead; without, it is a constant edit.
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Diamond } from 'lucide-react'
import { KEYFRAME_EPS_MS, valueAt } from '@shared/comp/animate'
import type { Animated, Keyframe, Ms } from '@shared/comp/types'
import { NumberField } from '../NumberField'
import { useEditor } from '../store'
import type { AnimAdapter } from './anim'
import { SliderNumber } from './controls'
import { EasingPicker } from './EasingPicker'
import s from './inspector.module.css'

export interface AnimatedFieldProps {
  label: string
  anim: Animated
  /** playhead in the keyframes' time base (clip-relative, or composition time for the camera) */
  t: Ms
  /** composition time of t = 0 (clip.start, or 0 for the camera); used to seek to keyframes */
  base: Ms
  adapter: AnimAdapter
  /** owner of the keyframes for the selection; null = composition camera (selection kept locally) */
  clipId: string | null
  /** keyframe prop name, e.g. 'x', 'volume', 'effect:<id>', 'rect.x' */
  prop: string
  /** displayed = stored * factor */
  factor?: number
  unit?: string
  step?: number
  /** display units */
  min?: number
  max?: number
  precision?: number
  /** show a slider over this display range */
  range?: [number, number]
}

/** Selected keyframe id of (clipId, prop): the store selection for clips, local state for the camera. */
function useKfSelection(clipId: string | null, prop: string): [string | null, (id: string | null) => void] {
  const sel = useEditor((st) => st.selection.keyframe)
  const [local, setLocal] = useState<string | null>(null)
  if (clipId === null) return [local, setLocal]
  const id = sel && sel.clipId === clipId && sel.prop === prop ? sel.keyframeId : null
  return [id, (kid) => useEditor.getState().selectKeyframe(kid ? { clipId, prop, keyframeId: kid } : null)]
}

function AnimatedFieldImpl(p: AnimatedFieldProps): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const { anim, adapter, factor = 1 } = p
  const [selId, select] = useKfSelection(p.clipId, p.prop)
  const kfs = anim.keyframes
  const here = kfs.find((k) => Math.abs(k.t - p.t) <= KEYFRAME_EPS_MS) ?? null
  const prev = [...kfs].reverse().find((k) => k.t < p.t - KEYFRAME_EPS_MS) ?? null
  const next = kfs.find((k) => k.t > p.t + KEYFRAME_EPS_MS) ?? null
  const selected = selId ? kfs.find((k) => k.id === selId) ?? null : null
  const value = valueAt(anim, p.t)

  const go = (k: Keyframe): void => {
    useEditor.getState().setPlayhead(p.base + k.t)
    select(k.id)
  }
  const toggle = (): void => {
    if (here) {
      if (selId === here.id) select(null)
      adapter.removeKey(here.id)
    } else adapter.addKey(p.t, value)
  }

  const accessory = (
    <span className={s.kfCtl}>
      <button type="button" className={s.iconBtn} disabled={!prev} title={t('kf.prev')} aria-label={t('kf.prev')} onClick={() => prev && go(prev)}>
        <ChevronLeft size={12} />
      </button>
      <button
        type="button" className={`${s.iconBtn} ${here ? s.diamondOn : s.diamond}`} aria-pressed={here !== null}
        title={here ? t('kf.remove') : t('kf.add')} aria-label={here ? t('kf.remove') : t('kf.add')} onClick={toggle}
      >
        <Diamond size={11} fill={here ? 'currentColor' : 'none'} />
      </button>
      <button type="button" className={s.iconBtn} disabled={!next} title={t('kf.next')} aria-label={t('kf.next')} onClick={() => next && go(next)}>
        <ChevronRight size={12} />
      </button>
    </span>
  )
  const fieldProps = {
    label: p.label, value: value * factor, onChange: (d: number) => adapter.setValue(d / factor, p.t), step: p.step, min: p.min, max: p.max,
    precision: p.precision, unit: p.unit, animated: kfs.length > 0, accessory
  }
  // a fragment so that, inside a grid, the easing picker spans the full row
  return (
    <>
      {p.range ? <SliderNumber {...fieldProps} range={p.range} /> : <NumberField {...fieldProps} />}
      {selected && (
        <EasingPicker
          value={selected.easing}
          onChange={(e) => adapter.setEasing(selected, e)}
          onDelete={() => { select(null); adapter.removeKey(selected.id) }}
          onClose={() => select(null)}
        />
      )}
    </>
  )
}

export const AnimatedField = memo(AnimatedFieldImpl)
