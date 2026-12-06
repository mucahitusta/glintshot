// Elements panel: shapes, quick stickers (subscribe pill, step numbers) and region effects (blur, pixelate, spotlight,
// magnifier). Click / Enter adds the element at the playhead on the overlay tracks and selects it.
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { constant } from '@shared/comp/animate'
import { createRegionClip, createShapeClip, createTextClip, type ShapeOptions } from '@shared/comp/factory'
import { BRAND_ACCENT, type Clip, type Composition, type Ms, type RegionEffect, type ShapeKind, type TextStyle } from '@shared/comp/types'
import { Helper } from './common'
import { insertClips, placeStacked } from './insert'
import { useLivePreview, type Painter } from './preview'
import { paintComp, previewComp, previewOverlay } from './scene'
import p from './panels.module.css'

const WHITE = '#FFFFFF'
const INK = '#111216'
/** circle of 0.05 canvas widths on a 16:9 canvas */
const DOT_W = 0.05
const DOT_H = DOT_W * (16 / 9)

type Tr = (key: string) => string
type Build = (start: Ms, trackId: string, t: Tr) => Clip[]

function at<C extends Clip>(clip: C, x: number, y: number, name?: string): C {
  return { ...clip, name: name ?? clip.name, transform: { ...clip.transform, x: constant(x), y: constant(y) } }
}

const shape = (kind: ShapeKind, o: ShapeOptions, x = 0.5, y = 0.5) => (start: Ms, trackId: string): Clip =>
  at(createShapeClip(kind, start, trackId, o), x, y)

function label(text: string, start: Ms, trackId: string, x: number, y: number, style: Partial<TextStyle>): Clip {
  const c = createTextClip(text, start, trackId, { shadow: null, ...style })
  return at({ ...c, animIn: { kind: 'pop', durationMs: 400 }, animOut: { kind: 'fade', durationMs: 300 } }, x, y)
}

interface ElementDef { id: string; build: Build }

const SHAPES: readonly ElementDef[] = [
  { id: 'rect', build: (s, tr) => [shape('rect', { width: 0.3, height: 0.2, fill: BRAND_ACCENT, radius: 0 })(s, tr)] },
  { id: 'roundedRect', build: (s, tr) => [shape('rect', { width: 0.3, height: 0.2, fill: BRAND_ACCENT, radius: 36 })(s, tr)] },
  { id: 'ellipse', build: (s, tr) => [shape('ellipse', { width: 0.2, height: 0.2 * (16 / 9), fill: BRAND_ACCENT })(s, tr)] },
  { id: 'line', build: (s, tr) => [shape('line', { width: 0.3, height: 0, stroke: WHITE, strokeWidth: 8 })(s, tr)] },
  { id: 'arrow', build: (s, tr) => [shape('arrow', { width: 0.25, height: -0.12, stroke: BRAND_ACCENT, strokeWidth: 10 })(s, tr)] },
  {
    id: 'highlight',
    build: (s, tr) => [shape('rect', { width: 0.3, height: 0.2, fill: 'rgba(48,52,255,0.22)', stroke: BRAND_ACCENT, strokeWidth: 4, radius: 12 })(s, tr)]
  },
  {
    id: 'callout',
    build: (s, tr, t) => [
      shape('rect', { width: 0.28, height: 0.14, fill: WHITE, radius: 22 }, 0.5, 0.4)(s, tr),
      shape('arrow', { width: -0.06, height: 0.13, stroke: WHITE, strokeWidth: 8 }, 0.44, 0.535)(s, tr),
      label(t('elements.calloutText'), s, tr, 0.5, 0.4, { fontSize: 44, fontWeight: 700, color: INK, maxWidth: 0.26 })
    ]
  }
]

const STICKERS: readonly ElementDef[] = [
  {
    id: 'subscribe',
    build: (s, tr, t) => [
      shape('rect', { width: 0.2, height: 0.09, fill: BRAND_ACCENT, radius: 999 })(s, tr),
      label(t('elements.subscribeText'), s, tr, 0.5, 0.5, { fontSize: 40, fontWeight: 700, color: WHITE })
    ]
  }
]

const stepBuild = (n: number): Build => (s, tr) => [
  shape('ellipse', { width: DOT_W, height: DOT_H, fill: BRAND_ACCENT }, 0.1, 0.15)(s, tr),
  label(String(n), s, tr, 0.1, 0.15, { fontSize: 52, fontWeight: 800, color: WHITE })
]
const STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9]

const REGIONS: readonly RegionEffect[] = ['blur', 'pixelate', 'spotlight', 'magnify']
const REGION_DEFS: readonly ElementDef[] = REGIONS.map((r) => ({ id: `region-${r}`, build: (s, tr) => [createRegionClip(r, s, tr)] }))

/* ------------------------------------------------------------------ previews */

const previews = new Map<string, Composition>()

/** Something busy to show region effects on: brand gradient, a few dots and a word. */
function regionScene(trackId: string): Clip[] {
  const dot = (x: number, y: number, color: string, size: number): Clip =>
    at(createShapeClip('ellipse', 0, trackId, { width: size, height: size * (16 / 9), fill: color }), x, y)
  return [
    dot(0.3, 0.35, '#FFB547', 0.16), dot(0.72, 0.62, '#FF5C8A', 0.2), dot(0.55, 0.3, '#22C55E', 0.08),
    at(createTextClip('Glintshot', 0, trackId, { fontSize: 190, fontWeight: 800, shadow: null }), 0.5, 0.5)
  ]
}

function previewFor(key: string, build: Build, t: Tr, scene: boolean): Composition {
  const hit = previews.get(key)
  if (hit) return hit
  let comp = previewComp(scene ? { kind: 'gradient' } : undefined)
  const base = previewOverlay(comp)
  if (scene) comp = placeStacked(comp, regionScene(base), base)
  comp = placeStacked(comp, build(0, base, t), base)
  previews.set(key, comp)
  return comp
}

const ElementCard = memo(function ElementCard(
  { id, name, tip, build, scene }: { id: string; name: string; tip: string; build: Build; scene: boolean }
): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const paint = useMemo<Painter>(() => (ctx, w) => paintComp(ctx, previewFor(id, build, t, scene), 1000, w), [id, build, t, scene])
  const ref = useLivePreview(paint, false)
  return (
    <button type="button" className={p.card} title={tip} onClick={() => insertClips((s, tr) => build(s, tr, t))}>
      <span className={`${p.thumb} ${scene ? '' : p.checker}`}><canvas ref={ref} width={256} height={144} aria-hidden="true" /></span>
      <span className={p.name}>{name}</span>
    </button>
  )
})

export function ElementsPanel(): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const card = (def: ElementDef, scene = false): React.JSX.Element => {
    const name = t(`elements.items.${def.id}`)
    return <ElementCard key={def.id} id={def.id} name={name} tip={t('elements.addHint', { name })} build={def.build} scene={scene} />
  }
  return (
    <div>
      <Helper>{t('elements.helper')}</Helper>
      <section className={p.section} aria-label={t('elements.shapes')}>
        <h3 className={p.sectionTitle}>{t('elements.shapes')}</h3>
        <div className={p.grid}>{SHAPES.map((d) => card(d))}</div>
      </section>
      <section className={p.section} aria-label={t('elements.stickers')}>
        <h3 className={p.sectionTitle}>{t('elements.stickers')}</h3>
        <div className={p.grid}>{STICKERS.map((d) => card(d))}</div>
        <h3 className={p.sectionTitle}>{t('elements.steps')}</h3>
        <div className={p.chips} role="group" aria-label={t('elements.steps')}>
          {STEPS.map((n) => (
            <button
              key={n} type="button" className={p.chip} title={t('elements.stepHint', { n })} aria-label={t('elements.stepHint', { n })}
              onClick={() => insertClips((s, tr) => stepBuild(n)(s, tr, t))}
            >
              {n}
            </button>
          ))}
        </div>
      </section>
      <section className={p.section} aria-label={t('elements.regions')}>
        <h3 className={p.sectionTitle}>{t('elements.regions')}</h3>
        <Helper>{t('elements.regionsHelper')}</Helper>
        <div className={p.grid}>{REGION_DEFS.map((d) => card(d, true))}</div>
      </section>
    </div>
  )
}
