// Transform of visual clips: position (px of the canvas, stored normalized), scale %, rotation, opacity %, each with
// keyframes; Reset and quick layout presets (fit, fill, picture-in-picture corners) for video/image clips.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw } from 'lucide-react'
import { defaultTransform } from '@shared/comp/factory'
import { containSize, frameBox } from '@shared/comp/geometry'
import * as O from '@shared/comp/ops'
import type { Clip, Composition, Track, TransformProp } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { AnimatedField } from '../AnimatedField'
import { editComp, transformAdapter } from '../anim'
import s from '../inspector.module.css'

type Layout = 'fit' | 'fill' | 'tl' | 'tr' | 'bl' | 'br'
const PIP_SCALE = 0.3
const PIP_MARGIN_PX = 32

/** x/y/scale for a layout preset, or null when the clip has no media size. */
function layoutValues(comp: Composition, track: Track, clip: Clip, layout: Layout): { x: number; y: number; scale: number } | null {
  if (clip.type !== 'video' && clip.type !== 'image') return null
  const asset = comp.assets[clip.assetId]
  if (!asset || asset.width <= 0 || asset.height <= 0) return null
  const box = track.kind === 'video' ? frameBox(comp) : { x: 0, y: 0, width: 1, height: 1 }
  const bw = box.width * comp.width
  const bh = box.height * comp.height
  const mw = asset.width * clip.crop.width
  const mh = asset.height * clip.crop.height
  if (layout === 'fit') return { x: 0.5, y: 0.5, scale: 1 }
  if (layout === 'fill') return { x: 0.5, y: 0.5, scale: Math.max(bw / mw, bh / mh) / Math.min(bw / mw, bh / mh) }
  const size = containSize(mw, mh, bw, bh)
  const hw = (size.width * PIP_SCALE) / 2
  const hh = (size.height * PIP_SCALE) / 2
  const mx = PIP_MARGIN_PX / bw
  const my = PIP_MARGIN_PX / bh
  const left = layout === 'tl' || layout === 'bl'
  const top = layout === 'tl' || layout === 'tr'
  return { x: left ? mx + hw : 1 - mx - hw, y: top ? my + hh : 1 - my - hh, scale: PIP_SCALE }
}

function CornerIcon({ corner }: { corner: Layout }): React.JSX.Element {
  const x = corner === 'tl' || corner === 'bl' ? 2 : 11
  const y = corner === 'tl' || corner === 'tr' ? 2 : 8
  return (
    <svg className={s.cornerIcon} width={20} height={14} viewBox="0 0 20 14" aria-hidden="true">
      <rect x={0.5} y={0.5} width={19} height={13} rx={2} fill="none" stroke="currentColor" opacity={0.6} />
      <rect x={x} y={y} width={7} height={4} rx={1} fill="currentColor" />
    </svg>
  )
}

const FIELDS: readonly { prop: TransformProp; step: number; precision: number; unit: string; range?: [number, number]; min?: number; max?: number }[] = [
  { prop: 'scale', step: 1, precision: 0, unit: '%', range: [0, 400], min: 0 },
  { prop: 'rotation', step: 1, precision: 1, unit: '°', range: [-180, 180] },
  { prop: 'opacity', step: 1, precision: 0, unit: '%', range: [0, 100], min: 0, max: 100 }
]

function TransformSectionImpl({ clip, track, comp, relT }: InspectorSectionProps): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const tr = clip.transform
  const common = { t: relT, base: clip.start, clipId: clip.id }
  const media = clip.type === 'video' || clip.type === 'image'

  const applyLayout = (layout: Layout): void => {
    editComp(null, (c) => {
      const v = layoutValues(c, track, clip, layout)
      if (!v) return c
      let n = O.setTransformValue(c, clip.id, 'x', v.x, relT)
      n = O.setTransformValue(n, clip.id, 'y', v.y, relT)
      return O.setTransformValue(n, clip.id, 'scale', v.scale, relT)
    })
  }
  const reset = (): void => { editComp(null, (c) => O.updateClip(c, clip.id, { transform: defaultTransform() })) }

  return (
    <>
      <div className={s.grid2}>
        <AnimatedField
          {...common} prop="x" label={t('transform.x')} anim={tr.x} adapter={transformAdapter(clip.id, 'x')}
          factor={comp.width} unit="px" step={1} precision={0}
        />
        <AnimatedField
          {...common} prop="y" label={t('transform.y')} anim={tr.y} adapter={transformAdapter(clip.id, 'y')}
          factor={comp.height} unit="px" step={1} precision={0}
        />
      </div>
      {FIELDS.map((f) => (
        <AnimatedField
          key={f.prop} {...common} prop={f.prop} label={t(`transform.${f.prop}`)} anim={tr[f.prop]} adapter={transformAdapter(clip.id, f.prop)}
          factor={f.prop === 'rotation' ? 1 : 100} unit={f.unit} step={f.step} precision={f.precision} range={f.range} min={f.min} max={f.max}
        />
      ))}
      {media && (
        <>
          <div className={s.sub}>{t('transform.layout')}</div>
          <div className={s.inline}>
            <button type="button" className={s.btn} onClick={() => applyLayout('fit')}>{t('transform.fit')}</button>
            <button type="button" className={s.btn} onClick={() => applyLayout('fill')}>{t('transform.fill')}</button>
            {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
              <button key={c} type="button" className={s.btn} title={t(`transform.pip.${c}`)} aria-label={t(`transform.pip.${c}`)} onClick={() => applyLayout(c)}>
                <CornerIcon corner={c} />
              </button>
            ))}
          </div>
        </>
      )}
      <div className={s.inline}>
        <button type="button" className={s.btn} onClick={reset}><RotateCcw size={12} />{t('transform.reset')}</button>
      </div>
    </>
  )
}

export const TransformSection = memo(TransformSectionImpl)
