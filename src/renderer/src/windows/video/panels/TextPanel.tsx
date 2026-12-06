// Text panel: quick "add text" buttons and the gallery of animated text templates (live previews rendered with the
// real compositor). Click / Enter adds at the playhead; cards can also be dragged onto the viewer or the timeline.
import { memo, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createTextClip } from '@shared/comp/factory'
import { applyTemplate, TEXT_TEMPLATES, type TemplateCategory, type TextTemplate } from '@shared/comp/templates'
import { clipEnd } from '@shared/comp/timing'
import type { Composition, TextStyle } from '@shared/comp/types'
import { Helper, matches, SearchBox } from './common'
import { TEMPLATE_DRAG_TYPE, useTemplateDropTarget } from './dnd'
import { insertClips, insertTemplate } from './insert'
import { useHot, useLivePreview, type Painter } from './preview'
import { paintComp, previewComp, previewOverlay } from './scene'
import p from './panels.module.css'

const CATEGORIES: readonly TemplateCategory[] = ['title', 'lowerThird', 'callout', 'social', 'caption']

/** hold after the in-animations before the hover loop restarts */
const HOLD_MS = 1000

interface TemplatePreview { comp: Composition; still: number; cycle: number }
const previews = new Map<string, TemplatePreview>()

/** The template applied at 0 on a transparent 1080p composition, with its static and loop timings (cached). */
function templatePreview(id: string): TemplatePreview | null {
  const hit = previews.get(id)
  if (hit) return hit
  const empty = previewComp()
  const comp = applyTemplate(empty, id, 0, previewOverlay(empty))
  const clips = comp.tracks.flatMap((tr) => tr.clips)
  if (clips.length === 0) return null
  const duration = Math.max(...clips.map(clipEnd))
  const inEnd = Math.max(...clips.map((c) => c.start + (c.type === 'text' ? c.animIn.durationMs : c.transitionIn?.durationMs ?? 0)))
  const out: TemplatePreview = { comp, still: duration / 2, cycle: Math.max(400, Math.min(duration - 1, inEnd + HOLD_MS)) }
  previews.set(id, out)
  return out
}

function paintTemplate(id: string): Painter {
  return (ctx, w, _h, elapsed) => {
    const pv = templatePreview(id)
    if (!pv) return
    const t = elapsed === null ? pv.still : elapsed % pv.cycle
    paintComp(ctx, pv.comp, t, w)
  }
}

const TemplateCard = memo(function TemplateCard({ tpl, name }: { tpl: TextTemplate; name: string }): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const [hot, hotProps] = useHot()
  const paint = useMemo(() => paintTemplate(tpl.id), [tpl.id])
  const ref = useLivePreview(paint, hot)
  return (
    <button
      type="button" className={p.card} draggable title={t('text.addHint', { name })} {...hotProps}
      onClick={() => insertTemplate(tpl.id)}
      onDragStart={(e) => {
        e.dataTransfer.setData(TEMPLATE_DRAG_TYPE, tpl.id)
        e.dataTransfer.effectAllowed = 'copy'
      }}
    >
      <span className={`${p.thumb} ${p.checker}`}><canvas ref={ref} width={256} height={144} aria-hidden="true" /></span>
      <span className={p.name}>{name}</span>
    </button>
  )
})

type QuickKind = 'heading' | 'subheading' | 'body'
const QUICK: Readonly<Record<QuickKind, Partial<TextStyle>>> = {
  heading: { fontSize: 110, fontWeight: 800, letterSpacing: -1 },
  subheading: { fontSize: 64, fontWeight: 600 },
  body: { fontSize: 42, fontWeight: 400, lineHeight: 1.35, maxWidth: 0.6, shadow: { color: 'rgba(0,0,0,0.35)', blur: 10, x: 0, y: 3 } }
}
const QUICK_CLASS: Readonly<Record<QuickKind, string>> = { heading: p.quickH, subheading: p.quickS, body: p.quickB }

function QuickAdd(): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const add = (kind: QuickKind): void => {
    insertClips((start, trackId) => [{ ...createTextClip(t(`text.${kind}Text`), start, trackId, QUICK[kind]), name: t(`text.${kind}`) }])
  }
  return (
    <div className={p.quickRow} role="group" aria-label={t('text.addText')}>
      {(Object.keys(QUICK) as QuickKind[]).map((k) => (
        <button key={k} type="button" className={p.quick} title={t('text.quickHint', { name: t(`text.${k}`) })} onClick={() => add(k)}>
          <span className={QUICK_CLASS[k]}>{t('text.sample')}</span>
          <span className={p.quickLabel}>{t(`text.${k}`)}</span>
        </button>
      ))}
    </div>
  )
}

export function TextPanel(): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const [query, setQuery] = useState('')
  useTemplateDropTarget()
  const nameOf = useCallback((tpl: TextTemplate) => t(tpl.nameKey), [t])
  const groups = useMemo(() => CATEGORIES.map((cat) => ({
    cat,
    items: TEXT_TEMPLATES.filter((tpl) => tpl.category === cat && matches(query, nameOf(tpl), t(`text.categories.${cat}`)))
  })).filter((g) => g.items.length > 0), [query, nameOf, t])

  return (
    <div>
      <Helper>{t('text.helper')}</Helper>
      <div className={p.sectionTitle}>{t('text.addText')}</div>
      <QuickAdd />
      <SearchBox value={query} onChange={setQuery} placeholder={t('text.search')} />
      {groups.length === 0 && <p className={p.empty}>{t('common.noResults', { query: query.trim() })}</p>}
      {groups.map((g) => (
        <section key={g.cat} className={p.section} aria-label={t(`text.categories.${g.cat}`)}>
          <h3 className={p.sectionTitle}>{t(`text.categories.${g.cat}`)}</h3>
          <div className={p.grid}>{g.items.map((tpl) => <TemplateCard key={tpl.id} tpl={tpl} name={nameOf(tpl)} />)}</div>
        </section>
      ))}
    </div>
  )
}
