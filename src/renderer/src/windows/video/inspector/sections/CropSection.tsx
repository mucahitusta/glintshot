// Crop (per edge, % of the source) and corner radius of video/image clips.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Rect } from '@shared/comp/types'
import type { InspectorSectionProps } from '../../inspector'
import { opsWith } from '../../store'
import { editKey } from '../anim'
import { SliderNumber } from '../controls'
import s from '../inspector.module.css'

type Edge = 'left' | 'right' | 'top' | 'bottom'
const EDGES: readonly Edge[] = ['left', 'right', 'top', 'bottom']
/** the visible part never gets smaller than this */
const MIN_VISIBLE = 0.05

function edges(c: Rect): Record<Edge, number> {
  return { left: c.x, top: c.y, right: 1 - c.x - c.width, bottom: 1 - c.y - c.height }
}

function withEdge(c: Rect, edge: Edge, v: number): Rect {
  const e = edges(c)
  const opposite: Record<Edge, Edge> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }
  e[edge] = Math.min(Math.max(0, v), 1 - MIN_VISIBLE - e[opposite[edge]])
  return { x: e.left, y: e.top, width: 1 - e.left - e.right, height: 1 - e.top - e.bottom }
}

function CropSectionImpl({ clip }: InspectorSectionProps): React.JSX.Element | null {
  const { t } = useTranslation('vinspect')
  if (clip.type !== 'video' && clip.type !== 'image') return null
  const e = edges(clip.crop)
  const reset = clip.crop.x === 0 && clip.crop.y === 0 && clip.crop.width === 1 && clip.crop.height === 1
  return (
    <>
      <div className={s.grid2}>
        {EDGES.map((edge) => (
          <SliderNumber
            key={edge} label={t(`crop.${edge}`)} unit="%" step={1} precision={0} min={0} max={95} value={e[edge] * 100}
            onChange={(v) => opsWith(editKey(clip.id, `crop.${edge}`)).updateClip(clip.id, { crop: withEdge(clip.crop, edge, v / 100) })}
          />
        ))}
      </div>
      <SliderNumber
        label={t('crop.radius')} unit="px" step={1} precision={0} min={0} max={540} range={[0, 120]} value={clip.cornerRadius}
        onChange={(v) => opsWith(editKey(clip.id, 'cornerRadius')).updateClip(clip.id, { cornerRadius: v })}
      />
      <div className={s.inline}>
        <button
          type="button" className={s.btn} disabled={reset}
          onClick={() => opsWith(editKey(clip.id, 'crop')).updateClip(clip.id, { crop: { x: 0, y: 0, width: 1, height: 1 } })}
        >
          {t('crop.reset')}
        </button>
      </div>
    </>
  )
}

export const CropSection = memo(CropSectionImpl)
