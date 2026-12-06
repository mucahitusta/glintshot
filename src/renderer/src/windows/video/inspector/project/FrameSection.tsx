// "Screen recording look": inset rounded frame with padding and shadow, with None / Soft / Floating presets.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Toggle } from '@renderer/ui'
import type { Composition, FrameStyle } from '@shared/comp/types'
import { editComp, editKey } from '../anim'
import { SliderNumber } from '../controls'
import s from '../inspector.module.css'

const PRESETS: readonly { id: string; frame: Partial<FrameStyle> }[] = [
  { id: 'none', frame: { inset: false } },
  { id: 'soft', frame: { inset: true, padding: 0.05, cornerRadius: 12, shadow: 0.35 } },
  { id: 'floating', frame: { inset: true, padding: 0.08, cornerRadius: 20, shadow: 0.75 } }
]

function patchFrame(prop: string, patch: Partial<FrameStyle>): void {
  editComp(editKey(null, `frame.${prop}`), (c) => ({ ...c, frame: { ...c.frame, ...patch } }))
}

const matches = (f: FrameStyle, p: Partial<FrameStyle>): boolean =>
  p.inset === false ? !f.inset : (Object.keys(p) as (keyof FrameStyle)[]).every((k) => f[k] === p[k])

function FrameSectionImpl({ comp }: { comp: Composition }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const f = comp.frame
  return (
    <>
      <div className={s.chips} role="group" aria-label={t('frame.presets')}>
        {PRESETS.map((p) => {
          const on = matches(f, p.frame)
          return (
            <button key={p.id} type="button" className={`${s.btn} ${on ? s.btnOn : ''}`} aria-pressed={on} onClick={() => patchFrame('preset', p.frame)}>
              {t(`frame.preset.${p.id}`)}
            </button>
          )
        })}
      </div>
      <div className={s.row}>
        <span className={s.rowLabel}>{t('frame.inset')}</span>
        <div className={s.rowEnd}><Toggle checked={f.inset} aria-label={t('frame.inset')} onChange={(v) => patchFrame('inset', { inset: v })} /></div>
      </div>
      {f.inset && (
        <>
          <SliderNumber label={t('frame.padding')} unit="%" step={0.5} precision={1} min={0} max={30} value={f.padding * 100} onChange={(v) => patchFrame('padding', { padding: v / 100 })} />
          <SliderNumber label={t('frame.radius')} unit="px" step={1} precision={0} min={0} max={200} range={[0, 64]} value={f.cornerRadius} onChange={(v) => patchFrame('radius', { cornerRadius: v })} />
          <SliderNumber label={t('frame.shadow')} unit="%" step={1} precision={0} min={0} max={100} value={f.shadow * 100} onChange={(v) => patchFrame('shadow', { shadow: v / 100 })} />
        </>
      )}
    </>
  )
}

export const FrameSection = memo(FrameSectionImpl)
