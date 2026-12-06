// Transitions panel: every transition kind with an animated A -> B preview. Click / Enter sets it as the transitionIn
// of the selected clips; "Apply to all cuts" sets it on every video-track clip that follows another clip.
import { memo, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WandSparkles } from 'lucide-react'
import { transitionStyle, type TransitionStyle } from '@shared/comp/evaluate'
import { setTransition } from '@shared/comp/ops'
import { prevNeighbour } from '@shared/comp/timing'
import { TRANSITION_KINDS, type Composition, type Ms, type TransitionKind } from '@shared/comp/types'
import { Button, SegmentedControl, toast } from '@renderer/ui'
import { useEditor } from '../store'
import { Helper, Hint } from './common'
import { TRANSITION_DRAG_TYPE } from './dnd'
import { selectedTransitionable, useSelectedClips } from './insert'
import { useHot, useLivePreview, type Painter } from './preview'
import p from './panels.module.css'

const DURATIONS: readonly Ms[] = [300, 500, 800, 1200]
let lastDuration: Ms = 500

/* ------------------------------------------------------------------ preview */

const HOLD_A = 350
const RUN = 900
const HOLD_B = 550
const CYCLE = HOLD_A + RUN + HOLD_B

function paintCard(ctx: CanvasRenderingContext2D, w: number, h: number, ts: TransitionStyle, fill: string, letter: string): void {
  ctx.save()
  ctx.globalAlpha = ts.opacity
  ctx.translate(w / 2 + ts.dx * w, h / 2 + ts.dy * h)
  ctx.scale(ts.scale, ts.scale)
  if (ts.blur > 0.05) ctx.filter = `blur(${((ts.blur * h) / 1080) * 3}px)`
  if (ts.reveal) {
    ctx.beginPath()
    ctx.rect(-w / 2 + ts.reveal.x * w, -h / 2 + ts.reveal.y * h, ts.reveal.width * w, ts.reveal.height * h)
    ctx.clip()
  }
  const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2)
  g.addColorStop(0, fill)
  g.addColorStop(1, `${fill}AA`)
  ctx.fillStyle = '#0b0d12'
  ctx.fillRect(-w / 2, -h / 2, w, h)
  ctx.fillStyle = g
  ctx.fillRect(-w / 2, -h / 2, w, h)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `800 ${Math.round(h * 0.42)}px Inter, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(letter, 0, h * 0.02)
  if (ts.dip) {
    ctx.filter = 'none'
    ctx.globalAlpha = ts.opacity * ts.dip.alpha
    ctx.fillStyle = ts.dip.color
    ctx.fillRect(-w / 2, -h / 2, w, h)
  }
  ctx.restore()
}

function paintTransition(kind: TransitionKind): Painter {
  return (ctx, w, h, elapsed) => {
    const t = elapsed === null ? HOLD_A + RUN * 0.45 : elapsed % CYCLE
    const progress = Math.min(1, Math.max(0, (t - HOLD_A) / RUN))
    ctx.fillStyle = '#0b0d12'
    ctx.fillRect(0, 0, w, h)
    if (progress <= 0) { paintCard(ctx, w, h, transitionStyle({ kind, progress: 1, phase: 'in', paired: true }), '#3034FF', 'A'); return }
    paintCard(ctx, w, h, transitionStyle({ kind, progress, phase: 'out', paired: true }), '#3034FF', 'A')
    paintCard(ctx, w, h, transitionStyle({ kind, progress, phase: 'in', paired: true }), '#F2552C', 'B')
  }
}

const TransitionCard = memo(function TransitionCard(
  { kind, name, on, durationMs, onApply }: { kind: TransitionKind; name: string; on: boolean; durationMs: Ms; onApply: (k: TransitionKind) => void }
): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const [hot, hotProps] = useHot()
  const paint = useMemo(() => paintTransition(kind), [kind])
  const ref = useLivePreview(paint, hot)
  return (
    <button
      type="button" className={`${p.card} ${on ? p.cardOn : ''}`} draggable aria-pressed={on} title={t('transitions.applyHint', { name })} {...hotProps}
      onClick={() => onApply(kind)}
      onDragStart={(e) => {
        e.dataTransfer.setData(TRANSITION_DRAG_TYPE, JSON.stringify({ kind, durationMs }))
        e.dataTransfer.effectAllowed = 'copy'
      }}
    >
      <span className={p.thumb}><canvas ref={ref} width={256} height={144} aria-hidden="true" /></span>
      <span className={p.name}>{name}</span>
    </button>
  )
})

/* ------------------------------------------------------------------ actions */

function applyToClips(comp: Composition, ids: readonly string[], kind: TransitionKind, durationMs: Ms): Composition {
  let out = comp
  for (const id of ids) out = setTransition(out, id, 'in', { kind, durationMs })
  return out
}

/** Ids of the clips on unlocked video tracks that follow (touch or overlap) a previous clip. */
function cutClipIds(comp: Composition): string[] {
  const ids: string[] = []
  for (const tr of comp.tracks) {
    if (tr.kind !== 'video' || tr.locked) continue
    for (const c of tr.clips) if (prevNeighbour(tr, c)) ids.push(c.id)
  }
  return ids
}

export function TransitionsPanel(): React.JSX.Element {
  const { t } = useTranslation('vpanels')
  const [durationMs, setDurationMs] = useState<Ms>(lastDuration)
  const selected = useSelectedClips(selectedTransitionable)
  const cuts = useEditor((st) => cutClipIds(st.comp).length)
  const activeKind = selected.length > 0 && selected.every((c) => c.transitionIn?.kind === selected[0].transitionIn?.kind)
    ? selected[0].transitionIn?.kind ?? null
    : null

  // the last picked kind is also the one "Apply to all cuts" uses
  const [allKind, setAllKind] = useState<TransitionKind>('crossfade')
  const onApply = useCallback((kind: TransitionKind): void => {
    setAllKind(kind)
    const st = useEditor.getState()
    const ids = selectedTransitionable(st.comp, st.selection.clipIds).map((c) => c.id)
    if (ids.length > 0) st.apply(applyToClips, ids, kind, durationMs)
  }, [durationMs])

  const applyAll = (): void => {
    const st = useEditor.getState()
    const ids = cutClipIds(st.comp)
    if (ids.length === 0) { toast('info', t('transitions.noCuts')); return }
    if (st.apply(applyToClips, ids, allKind, durationMs)) toast('success', t('transitions.appliedAll', { count: ids.length, name: t(`transitions.kinds.${allKind}`) }))
  }

  return (
    <div>
      <Helper>{t('transitions.helper')}</Helper>
      <div className={p.toolbar}>
        <span className={p.toolbarLabel}>{t('transitions.duration')}</span>
        <SegmentedControl
          aria-label={t('transitions.duration')} value={durationMs}
          options={DURATIONS.map((d) => ({ value: d, label: t('transitions.seconds', { value: d / 1000 }) }))}
          onChange={(d) => { lastDuration = d; setDurationMs(d) }}
        />
        <Button
          block variant="secondary" size="sm" icon={<WandSparkles size={15} strokeWidth={1.75} />} disabled={cuts === 0}
          title={t('transitions.applyAllHint', { name: t(`transitions.kinds.${allKind}`) })} onClick={applyAll}
        >
          {t('transitions.applyAll', { name: t(`transitions.kinds.${allKind}`) })}
        </Button>
      </div>
      {selected.length === 0 && <Hint>{t('transitions.selectFirst')}</Hint>}
      <div className={p.grid}>
        {TRANSITION_KINDS.map((k) => (
          <TransitionCard
            key={k} kind={k} name={t(`transitions.kinds.${k}`)} durationMs={durationMs} onApply={onApply}
            on={selected.length > 0 ? activeKind === k : allKind === k}
          />
        ))}
      </div>
    </div>
  )
}
