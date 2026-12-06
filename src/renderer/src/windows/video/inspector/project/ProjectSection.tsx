// Project: name, canvas size (presets or custom) and frame rate.
import { memo, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Composition } from '@shared/comp/types'
import { NumberField } from '../../NumberField'
import { useEditor } from '../../store'
import { editComp, editKey } from '../anim'
import { Row, SelectField } from '../controls'
import s from '../inspector.module.css'

const SIZES = [
  { id: 'hd', w: 1920, h: 1080 },
  { id: '4k', w: 3840, h: 2160 },
  { id: 'vertical', w: 1080, h: 1920 },
  { id: 'square', w: 1080, h: 1080 },
  { id: 'portrait', w: 1080, h: 1350 }
] as const
const FPS = [24, 25, 30, 50, 60] as const
const MAX_SIDE = 7680
/** even sizes keep H.264 encoders happy */
const even = (v: number): number => Math.max(16, Math.min(MAX_SIDE, Math.round(v / 2) * 2))

const patchComp = (prop: string, patch: Partial<Composition>): void => {
  editComp(editKey(null, prop), (c) => ({ ...c, ...patch }))
}

function ProjectSectionImpl({ comp }: { comp: Composition }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const nameId = useId()
  const preset = SIZES.find((p) => p.w === comp.width && p.h === comp.height)?.id ?? 'custom'
  const sizeOptions = [
    ...SIZES.map((p) => ({ value: p.id as string, label: `${t(`project.sizes.${p.id}`)} · ${p.w}×${p.h}` })),
    { value: 'custom', label: t('project.sizes.custom') }
  ]
  const fpsOptions = (FPS as readonly number[]).includes(comp.fps) ? FPS : [...FPS, comp.fps]
  return (
    <>
      <Row label={t('project.name')} htmlFor={nameId}>
        <input
          id={nameId} className={s.textInput} value={comp.name}
          onChange={(e) => patchComp('name', { name: e.target.value })}
          onBlur={() => useEditor.getState().endGesture()}
        />
      </Row>
      <SelectField
        label={t('project.size')} value={preset} options={sizeOptions}
        onChange={(id) => {
          const p = SIZES.find((x) => x.id === id)
          if (p) patchComp('size', { width: p.w, height: p.h })
        }}
      />
      <div className={s.grid2}>
        <NumberField label={t('project.width')} unit="px" step={2} precision={0} min={16} max={MAX_SIDE} value={comp.width} onChange={(v) => patchComp('width', { width: even(v) })} />
        <NumberField label={t('project.height')} unit="px" step={2} precision={0} min={16} max={MAX_SIDE} value={comp.height} onChange={(v) => patchComp('height', { height: even(v) })} />
      </div>
      <SelectField
        label={t('project.fps')} value={comp.fps} options={fpsOptions.map((f) => ({ value: f, label: t('project.fpsValue', { fps: f }) }))}
        onChange={(fps) => patchComp('fps', { fps })}
      />
    </>
  )
}

export const ProjectSection = memo(ProjectSectionImpl)
