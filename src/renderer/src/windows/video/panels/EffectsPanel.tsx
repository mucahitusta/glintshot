// Effects panel: every clip effect with a before/after swatch, plus "Looks" presets adding several effects at once.
// Click / Enter adds to every selected visual clip (video, image, text, shape).
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { addEffect } from '@shared/comp/ops'
import { EFFECT_KINDS, EFFECT_SPECS, type Composition, type EffectKind } from '@shared/comp/types'
import { toast } from '@renderer/ui'
import { useEditor } from '../store'
import { Helper, Hint, matches, SearchBox } from './common'
import { selectedVisual, useSelectedClips } from './insert'
import { useLivePreview, type Painter } from './preview'
import p from './panels.module.css'

interface FxAmount { kind: EffectKind; amount: number }

interface Look { id: string; effects: readonly FxAmount[] }
const LOOKS: readonly Look[] = [
  { id: 'vivid', effects: [{ kind: 'saturation', amount: 1.45 }, { kind: 'contrast', amount: 1.15 }] },
  { id: 'blackWhite', effects: [{ kind: 'grayscale', amount: 1 }, { kind: 'contrast', amount: 1.1 }] },
  { id: 'vintage', effects: [{ kind: 'sepia', amount: 0.6 }, { kind: 'contrast', amount: 1.1 }, { kind: 'vignette', amount: 0.5 }] },
  { id: 'cinematic', effects: [{ kind: 'contrast', amount: 1.25 }, { kind: 'saturation', amount: 0.8 }, { kind: 'vignette', amount: 0.45 }] },
  { id: 'bright', effects: [{ kind: 'brightness', amount: 0.18 }, { kind: 'contrast', amount: 1.05 }] },
  { id: 'dreamy', effects: [{ kind: 'blur', amount: 2 }, { kind: 'brightness', amount: 0.12 }, { kind: 'saturation', amount: 1.1 }] }
]

/* ------------------------------------------------------------------ swatches */

let sample: HTMLCanvasElement | null = null

/** A small colourful scene (sky, sun, hills) the swatches filter. */
function sampleImage(w: number, h: number): HTMLCanvasElement {
  if (sample && sample.width === w && sample.height === h) return sample
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (ctx) {
    const sky = ctx.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, '#2B6CFF')
    sky.addColorStop(0.55, '#FF8A5B')
    sky.addColorStop(1, '#FFD166')
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#FFF4C2'
    ctx.beginPath()
    ctx.arc(w * 0.68, h * 0.42, h * 0.16, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#1E7F4F'
    ctx.beginPath()
    ctx.moveTo(0, h)
    ctx.lineTo(0, h * 0.7)
    ctx.quadraticCurveTo(w * 0.25, h * 0.45, w * 0.5, h * 0.72)
    ctx.quadraticCurveTo(w * 0.75, h * 0.55, w, h * 0.68)
    ctx.lineTo(w, h)
    ctx.fill()
    ctx.fillStyle = '#0F4D30'
    ctx.fillRect(0, h * 0.88, w, h * 0.12)
  }
  sample = c
  return c
}

/** Preview px per effect px@1080p: swatches show a close-up so small amounts stay visible. */
const pxScale = (h: number): number => h / 360

function cssFilter(effects: readonly FxAmount[], h: number): string {
  let f = ''
  for (const e of effects) {
    switch (e.kind) {
      case 'blur': f += ` blur(${(e.amount * pxScale(h)).toFixed(2)}px)`; break
      case 'brightness': f += ` brightness(${Math.min(2, Math.max(0, 1 + e.amount))})`; break
      case 'contrast': f += ` contrast(${e.amount})`; break
      case 'saturation': f += ` saturate(${e.amount})`; break
      case 'hue': f += ` hue-rotate(${e.amount}deg)`; break
      case 'grayscale': f += ` grayscale(${e.amount})`; break
      case 'sepia': f += ` sepia(${e.amount})`; break
      case 'invert': f += ` invert(${e.amount})`; break
      default: break
    }
  }
  return f.trim() || 'none'
}

function paintEffects(effects: readonly FxAmount[]): Painter {
  return (ctx, w, h) => {
    const src = sampleImage(w, h)
    ctx.drawImage(src, 0, 0)
    const half = Math.round(w / 2)
    ctx.save()
    ctx.beginPath()
    ctx.rect(half, 0, w - half, h)
    ctx.clip()
    let img: CanvasImageSource = src
    const pix = effects.find((e) => e.kind === 'pixelate')
    if (pix) {
      const block = Math.max(2, pix.amount * pxScale(h))
      const small = document.createElement('canvas')
      small.width = Math.max(1, Math.round(w / block))
      small.height = Math.max(1, Math.round(h / block))
      small.getContext('2d')?.drawImage(src, 0, 0, small.width, small.height)
      ctx.imageSmoothingEnabled = false
      img = small
    }
    ctx.filter = cssFilter(effects, h)
    ctx.drawImage(img, 0, 0, w, h)
    ctx.filter = 'none'
    ctx.imageSmoothingEnabled = true
    const vig = effects.find((e) => e.kind === 'vignette')
    if (vig) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) / 2)
      g.addColorStop(0, 'rgba(0,0,0,0)')
      g.addColorStop(1, `rgba(0,0,0,${vig.amount})`)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    ctx.restore()
    ctx.fillStyle = 'rgba(255,255,255,0.9)'
    ctx.fillRect(half - 1, 0, 2, h)
  }
}

const EffectRow = memo(function EffectRow(
  { name, desc, effects, onAdd }: { name: string; desc: string; effects: readonly FxAmount[]; onAdd: () => void }
): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const paint = useMemo(() => paintEffects(effects), [effects])
  const ref = useLivePreview(paint, false)
  return (
    <button type="button" className={p.row} title={t('effects.addHint', { name })} onClick={onAdd}>
      <span className={p.swatch}><canvas ref={ref} width={144} height={81} aria-hidden="true" /></span>
      <span className={p.rowText}>
        <span className={p.rowName}>{name}</span>
        <span className={p.rowDesc}>{desc}</span>
      </span>
    </button>
  )
})

/* ------------------------------------------------------------------ actions */

function addEffects(comp: Composition, ids: readonly string[], effects: readonly FxAmount[]): Composition {
  let out = comp
  for (const id of ids) for (const e of effects) out = addEffect(out, id, e.kind, e.amount)
  return out
}

const SINGLE = new Map<EffectKind, readonly FxAmount[]>(EFFECT_KINDS.map((k) => [k, [{ kind: k, amount: EFFECT_SPECS[k].default }]]))
const single = (k: EffectKind): readonly FxAmount[] => SINGLE.get(k) ?? []

export function EffectsPanel(): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const [query, setQuery] = useState('')
  const selected = useSelectedClips(selectedVisual)

  const add = (name: string, effects: readonly FxAmount[]): void => {
    const st = useEditor.getState()
    const ids = selectedVisual(st.comp, st.selection.clipIds).map((c) => c.id)
    if (ids.length === 0) { toast('info', t('effects.selectFirst')); return }
    if (st.apply(addEffects, ids, effects)) toast('success', t('effects.added', { name, count: ids.length }))
  }

  const looks = LOOKS.filter((l) => matches(query, t(`effects.looks.${l.id}.name`), t(`effects.looks.${l.id}.desc`)))
  const kinds = EFFECT_KINDS.filter((k) => matches(query, t(`effects.items.${k}.name`), t(`effects.items.${k}.desc`)))

  return (
    <div>
      <Helper>{t('effects.helper')}</Helper>
      <SearchBox value={query} onChange={setQuery} placeholder={t('effects.search')} />
      {selected.length === 0 && <Hint>{t('effects.selectFirst')}</Hint>}
      {looks.length === 0 && kinds.length === 0 && <p className={p.empty}>{t('common.noResults', { query: query.trim() })}</p>}
      {looks.length > 0 && (
        <section className={p.section} aria-label={t('effects.looksTitle')}>
          <h3 className={p.sectionTitle}>{t('effects.looksTitle')}</h3>
          <div className={p.list}>
            {looks.map((l) => {
              const name = t(`effects.looks.${l.id}.name`)
              return <EffectRow key={l.id} name={name} desc={t(`effects.looks.${l.id}.desc`)} effects={l.effects} onAdd={() => add(name, l.effects)} />
            })}
          </div>
        </section>
      )}
      {kinds.length > 0 && (
        <section className={p.section} aria-label={t('effects.effectsTitle')}>
          <h3 className={p.sectionTitle}>{t('effects.effectsTitle')}</h3>
          <div className={p.list}>
            {kinds.map((k) => {
              const name = t(`effects.items.${k}.name`)
              return <EffectRow key={k} name={name} desc={t(`effects.items.${k}.desc`)} effects={single(k)} onAdd={() => add(name, single(k))} />
            })}
          </div>
        </section>
      )}
    </div>
  )
}
