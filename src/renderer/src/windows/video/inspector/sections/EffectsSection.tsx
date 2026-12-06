// Effects stack of a visual clip: enable, keyframe-able amount (EFFECT_SPECS range/unit), reorder, remove, add.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { Toggle } from '@renderer/ui'
import { EFFECT_KINDS, EFFECT_SPECS, type Clip, type Effect, type EffectKind, type EffectUnit, type Ms } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { ops } from '../../store'
import { AnimatedField } from '../AnimatedField'
import { effectAdapter } from '../anim'
import s from '../inspector.module.css'

const DISPLAY: Record<EffectUnit, { factor: number; unit: string; step: number; precision: number }> = {
  px: { factor: 1, unit: 'px', step: 1, precision: 0 },
  ratio: { factor: 100, unit: '%', step: 1, precision: 0 },
  factor: { factor: 1, unit: '×', step: 0.05, precision: 2 },
  offset: { factor: 100, unit: '%', step: 1, precision: 0 },
  deg: { factor: 1, unit: '°', step: 1, precision: 0 }
}

interface EffectItemProps { clip: Clip; effect: Effect; index: number; count: number; relT: Ms }

function EffectItem({ clip, effect, index, count, relT }: EffectItemProps): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const spec = EFFECT_SPECS[effect.kind]
  const d = DISPLAY[spec.unit]
  const name = t(`effects.kind.${effect.kind}`)
  return (
    <div className={`${s.item} ${effect.enabled ? '' : s.itemOff}`}>
      <div className={s.itemHead}>
        <Toggle checked={effect.enabled} aria-label={t('effects.enable', { name })} onChange={(v) => ops.updateEffect(clip.id, effect.id, { enabled: v })} />
        <span className={s.itemTitle}>{name}</span>
        <button type="button" className={s.iconBtn} disabled={index === 0} title={t('effects.up')} aria-label={t('effects.up')} onClick={() => ops.moveEffect(clip.id, effect.id, index - 1)}>
          <ArrowUp size={13} />
        </button>
        <button type="button" className={s.iconBtn} disabled={index === count - 1} title={t('effects.down')} aria-label={t('effects.down')} onClick={() => ops.moveEffect(clip.id, effect.id, index + 1)}>
          <ArrowDown size={13} />
        </button>
        <button type="button" className={`${s.iconBtn} ${s.danger}`} title={t('effects.remove')} aria-label={t('effects.remove')} onClick={() => ops.removeEffect(clip.id, effect.id)}>
          <Trash2 size={13} />
        </button>
      </div>
      <AnimatedField
        label={t('effects.amount')} anim={effect.amount} t={relT} base={clip.start} clipId={clip.id} prop={`effect:${effect.id}`}
        adapter={effectAdapter(clip.id, effect.id)} factor={d.factor} unit={d.unit} step={d.step} precision={d.precision}
        min={spec.min * d.factor} max={spec.max * d.factor} range={[spec.min * d.factor, spec.max * d.factor]}
      />
    </div>
  )
}

function EffectsSectionImpl({ clip, relT }: InspectorSectionProps): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  return (
    <>
      {clip.effects.length === 0 && <p className={s.hint}>{t('effects.empty')}</p>}
      <div className={s.list}>
        {clip.effects.map((e, i) => <EffectItem key={e.id} clip={clip} effect={e} index={i} count={clip.effects.length} relT={relT} />)}
      </div>
      <select
        className={s.select} value="" aria-label={t('effects.add')}
        onChange={(e) => { if (e.target.value) ops.addEffect(clip.id, e.target.value as EffectKind) }}
      >
        <option value="">{t('effects.addPlaceholder')}</option>
        {EFFECT_KINDS.map((k) => <option key={k} value={k}>{t(`effects.kind.${k}`)}</option>)}
      </select>
    </>
  )
}

export const EffectsSection = memo(EffectsSectionImpl)
