// Background behind the video: colour, gradient, image or a blurred copy of the video, with preset swatches.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePlus } from 'lucide-react'
import { SegmentedControl, toast } from '@renderer/ui'
import { BRAND_ACCENT, type Background, type Composition } from '@shared/comp/types'
import { invoke } from '../../../../lib/api'
import { editComp, editKey } from '../anim'
import { ColorField, SliderNumber } from '../controls'
import s from '../inspector.module.css'

type Kind = Background['kind']
const KINDS: readonly Kind[] = ['color', 'gradient', 'image', 'blur']

interface Preset { id: string; bg: Partial<Background> }
const PRESETS: readonly Preset[] = [
  { id: 'brand', bg: { kind: 'gradient', gradient: { from: BRAND_ACCENT, to: '#9B5CFF', angle: 135 } } },
  { id: 'ocean', bg: { kind: 'gradient', gradient: { from: BRAND_ACCENT, to: '#00C2FF', angle: 135 } } },
  { id: 'night', bg: { kind: 'gradient', gradient: { from: '#0B0B0F', to: BRAND_ACCENT, angle: 160 } } },
  { id: 'sunset', bg: { kind: 'gradient', gradient: { from: '#FF5C8A', to: '#FFB86B', angle: 135 } } },
  { id: 'teal', bg: { kind: 'gradient', gradient: { from: '#0F2027', to: '#2C5364', angle: 135 } } },
  { id: 'mist', bg: { kind: 'gradient', gradient: { from: '#F5F7FA', to: '#C3CFE2', angle: 135 } } },
  { id: 'ink', bg: { kind: 'color', color: '#0B0B0F' } },
  { id: 'white', bg: { kind: 'color', color: '#FFFFFF' } },
  { id: 'accent', bg: { kind: 'color', color: BRAND_ACCENT } }
]

const previewCss = (b: Partial<Background>): string =>
  b.kind === 'gradient' && b.gradient ? `linear-gradient(${b.gradient.angle}deg, ${b.gradient.from}, ${b.gradient.to})` : b.color ?? '#000'

function patchBg(prop: string, patch: Partial<Background>): void {
  editComp(editKey(null, `bg.${prop}`), (c) => ({ ...c, background: { ...c.background, ...patch } }))
}

async function pickImage(errorText: string): Promise<void> {
  try {
    const items = await invoke('comp:importMedia')
    const img = items.find((i) => i.asset.kind === 'image')
    if (img) patchBg('image', { kind: 'image', imagePath: img.asset.path })
    else if (items.length > 0) toast('error', errorText)
  } catch {
    toast('error', errorText)
  }
}

function BackgroundSectionImpl({ comp }: { comp: Composition }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const bg = comp.background
  const g = bg.gradient
  return (
    <>
      <div className={s.presets} role="group" aria-label={t('background.presets')}>
        {PRESETS.map((p) => (
          <button
            key={p.id} type="button" className={s.preset} style={{ background: previewCss(p.bg) }} title={t(`background.preset.${p.id}`)}
            aria-label={t(`background.preset.${p.id}`)} onClick={() => patchBg(`preset`, p.bg)}
          />
        ))}
      </div>
      <SegmentedControl
        value={bg.kind} aria-label={t('background.kind')} options={KINDS.map((k) => ({ value: k, label: t(`background.kinds.${k}`) }))}
        onChange={(k) => patchBg('kind', { kind: k })}
      />
      {bg.kind === 'color' && <ColorField label={t('background.color')} value={bg.color} onChange={(v) => patchBg('color', { color: v ?? bg.color })} />}
      {bg.kind === 'gradient' && (
        <>
          <ColorField label={t('background.from')} value={g.from} onChange={(v) => patchBg('from', { gradient: { ...g, from: v ?? g.from } })} />
          <ColorField label={t('background.to')} value={g.to} onChange={(v) => patchBg('to', { gradient: { ...g, to: v ?? g.to } })} />
          <SliderNumber
            label={t('background.angle')} unit="°" step={1} precision={0} min={0} max={360} value={g.angle}
            onChange={(v) => patchBg('angle', { gradient: { ...g, angle: v } })}
          />
        </>
      )}
      {bg.kind === 'image' && (
        <>
          <p className={s.hint} title={bg.imagePath ?? undefined}>{bg.imagePath ? bg.imagePath.split(/[\\/]/).pop() : t('background.noImage')}</p>
          <div className={s.inline}>
            <button type="button" className={s.btn} onClick={() => void pickImage(t('background.imageError'))}>
              <ImagePlus size={13} />{t('background.chooseImage')}
            </button>
          </div>
        </>
      )}
      {bg.kind === 'blur' && (
        <SliderNumber
          label={t('background.blurAmount')} unit="px" step={1} precision={0} min={0} max={200} range={[0, 120]} value={bg.blurAmount}
          onChange={(v) => patchBg('blur', { blurAmount: v })}
        />
      )}
    </>
  )
}

export const BackgroundSection = memo(BackgroundSectionImpl)
