// Shape clips: kind, size, fill, stroke and corner radius.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Circle, Minus, Square, type LucideIcon } from 'lucide-react'
import * as O from '@shared/comp/ops'
import { findClip } from '@shared/comp/timing'
import type { ShapeClip, ShapeKind } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { NumberField } from '../../NumberField'
import { editComp, editKey } from '../anim'
import { ColorField, SliderNumber } from '../controls'
import s from '../inspector.module.css'

type ShapePatch = Partial<Pick<ShapeClip, 'shape' | 'width' | 'height' | 'fill' | 'stroke' | 'strokeWidth' | 'radius'>>

const KINDS: readonly { value: ShapeKind; icon: LucideIcon }[] = [
  { value: 'rect', icon: Square }, { value: 'ellipse', icon: Circle }, { value: 'line', icon: Minus }, { value: 'arrow', icon: ArrowRight }
]

function ShapeSectionImpl({ clip, comp }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  if (clip.type !== 'shape') return null
  const patch = (field: string, p: ShapePatch): void => {
    editComp(editKey(clip.id, `shape.${field}`), (c) => (findClip(c, clip.id)?.clip.type === 'shape' ? O.updateClip(c, clip.id, p) : c))
  }
  const linear = clip.shape === 'line' || clip.shape === 'arrow'
  return (
    <>
      <div className={s.grid4} role="radiogroup" aria-label={t('shape.kind')}>
        {KINDS.map(({ value, icon: Icon }) => (
          <button
            key={value} type="button" role="radio" aria-checked={clip.shape === value} className={`${s.btn} ${clip.shape === value ? s.btnOn : ''}`}
            title={t(`shape.kinds.${value}`)} aria-label={t(`shape.kinds.${value}`)} onClick={() => patch('kind', { shape: value })}
          >
            <Icon size={14} />
          </button>
        ))}
      </div>
      <div className={s.grid2}>
        <NumberField
          label={t('shape.width')} unit="px" step={1} precision={0} min={-comp.width} max={comp.width * 2} value={clip.width * comp.width}
          onChange={(v) => patch('width', { width: v / comp.width })}
        />
        <NumberField
          label={t('shape.height')} unit="px" step={1} precision={0} min={linear ? -comp.height : 0} max={comp.height * 2} value={clip.height * comp.height}
          onChange={(v) => patch('height', { height: v / comp.height })}
        />
      </div>
      {!linear && <ColorField label={t('shape.fill')} value={clip.fill} nullable fallback="#3034FF" onChange={(v) => patch('fill', { fill: v })} />}
      <ColorField
        label={t('shape.stroke')} value={clip.stroke} nullable fallback="#FFFFFF"
        onChange={(v) => patch('stroke', v !== null && clip.strokeWidth <= 0 ? { stroke: v, strokeWidth: 4 } : { stroke: v })}
      />
      {clip.stroke !== null && (
        <NumberField label={t('shape.strokeWidth')} unit="px" step={0.5} precision={1} min={0} max={100} value={clip.strokeWidth} onChange={(v) => patch('strokeWidth', { strokeWidth: v })} />
      )}
      {clip.shape === 'rect' && (
        <SliderNumber label={t('shape.radius')} unit="px" step={1} precision={0} min={0} max={540} range={[0, 200]} value={clip.radius} onChange={(v) => patch('radius', { radius: v })} />
      )}
    </>
  )
}

export const ShapeSection = memo(ShapeSectionImpl)
