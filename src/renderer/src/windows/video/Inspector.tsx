import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { MAX_SPEED, MIN_SPEED, outputDurationMs, outputToSourceTime } from '@shared/video/filtergraph'
import type { VideoProject } from '@shared/video/project'
import { MIN_SEGMENT_MS, clamp, clipOutputSpan, formatTime, segmentLayout, setSegmentSpeed, trimClip, trimSegment } from '@shared/video/timeline'
import { Button, ColorSwatch, SegmentedControl, Slider, Toggle } from '@renderer/ui'
import { deleteSelected } from './actions'
import { useEditor } from './store'
import s from './video.module.css'

const SPEED_PRESETS = [0.5, 1, 1.5, 2, 4]

/** Seconds field that edits a draft and commits on blur / Enter. */
function NumField({ label, value, min, max, step = 0.1, disabled, onCommit }: {
  label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onCommit: (v: number) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(String(Number(value.toFixed(3))))
  useEffect(() => { setDraft(String(Number(value.toFixed(3)))) }, [value])
  const commit = (): void => {
    const v = Number(draft.replace(',', '.'))
    if (!Number.isFinite(v)) { setDraft(String(Number(value.toFixed(3)))); return }
    onCommit(clamp(v, min, max))
  }
  return (
    <label className={s.field}>
      <span className={s.fieldLabel}>{label}</span>
      <input
        className={`ui-input ui-input--sm ${s.numInput}`} type="number" inputMode="decimal" step={step} min={min} max={max}
        value={draft} disabled={disabled}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLElement).blur() } else if (e.key === 'Escape') setDraft(String(Number(value.toFixed(3)))) }}
      />
    </label>
  )
}

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }): React.JSX.Element {
  return (
    <section className={s.section}>
      <div className={s.sectionHead}><h3>{title}</h3>{action}</div>
      {children}
    </section>
  )
}

/** Start/end of an effect clip in OUTPUT seconds (inputs are disabled while the clip is in a cut-out part). */
function ClipTimes({ project, id, start, end, kind }: { project: VideoProject; id: string; start: number; end: number; kind: 'blur' | 'zoom' | 'text' }): React.JSX.Element {
  const { t } = useTranslation('video')
  const span = clipOutputSpan(project, start, end)
  const total = outputDurationMs(project)
  const upd = useEditor.getState().update
  const apply = (range: { start: number; end: number }): void => {
    const key = `time:${id}`
    if (kind === 'blur') upd((p) => ({ ...p, blurs: p.blurs.map((c) => (c.id === id ? { ...c, ...range } : c)) }), key)
    else if (kind === 'zoom') upd((p) => ({ ...p, zooms: p.zooms.map((c) => (c.id === id ? { ...c, ...range } : c)) }), key)
    else upd((p) => ({ ...p, texts: p.texts.map((c) => (c.id === id ? { ...c, ...range } : c)) }), key)
  }
  return (
    <>
      <div className={s.row2}>
        <NumField
          label={t('inspector.start')} value={(span?.start ?? 0) / 1000} min={0} max={total / 1000} disabled={!span}
          onCommit={(v) => apply(trimClip({ start, end }, 'start', outputToSourceTime(project, v * 1000), project.durationMs))}
        />
        <NumField
          label={t('inspector.end')} value={(span?.end ?? 0) / 1000} min={0} max={total / 1000} disabled={!span}
          onCommit={(v) => apply(trimClip({ start, end }, 'end', outputToSourceTime(project, v * 1000), project.durationMs))}
        />
      </div>
      {!span && <p className={s.hint}>{t('inspector.inCut')}</p>}
      <p className={s.hint}>{t('inspector.timesHint')}</p>
    </>
  )
}

function SegmentInspector({ project, id }: { project: VideoProject; id: string }): React.JSX.Element | null {
  const { t } = useTranslation('video')
  const seg = project.segments.find((x) => x.id === id)
  const lay = segmentLayout(project).find((x) => x.id === id)
  if (!seg || !lay) return null
  const upd = useEditor.getState().update
  const setSpeed = (v: number, key?: string): void => upd((p) => ({ ...p, segments: setSegmentSpeed(p.segments, id, v) }), key)
  const edge = (e: 'start' | 'end', sec: number): void =>
    upd((p) => ({ ...p, segments: trimSegment(p.segments, id, e, sec * 1000, p.durationMs, MIN_SEGMENT_MS) }), `seg:${id}`)
  return (
    <>
      <Section title={t('inspector.segment')} action={
        <Button size="sm" variant="ghost" icon={<Trash2 size={14} strokeWidth={1.75} />} onClick={deleteSelected}>{t('tools.delete')}</Button>
      }>
        <div className={s.field}>
          <span className={s.fieldLabel}>{t('inspector.speed')}</span>
          <Slider
            value={seg.speed} min={MIN_SPEED} max={MAX_SPEED} step={0.05} format={(v) => `${Number(v.toFixed(2))}×`}
            onChange={(v) => setSpeed(v, `speed:${id}`)} aria-label={t('inspector.speed')}
          />
          <div className={s.presets}>
            {SPEED_PRESETS.map((v) => (
              <button key={v} type="button" className={`${s.preset} ${seg.speed === v ? s.presetOn : ''}`} onClick={() => setSpeed(v)}>{v}×</button>
            ))}
          </div>
        </div>
        <div className={s.row2}>
          <NumField label={t('inspector.sourceIn')} value={seg.start / 1000} min={0} max={project.durationMs / 1000} onCommit={(v) => edge('start', v)} />
          <NumField label={t('inspector.sourceOut')} value={seg.end / 1000} min={0} max={project.durationMs / 1000} onCommit={(v) => edge('end', v)} />
        </div>
        <p className={s.hint}>{t('inspector.segmentLength', { time: formatTime(lay.outEnd - lay.outStart) })}</p>
      </Section>
    </>
  )
}

function BlurInspector({ project, id }: { project: VideoProject; id: string }): React.JSX.Element | null {
  const { t } = useTranslation('video')
  const b = project.blurs.find((x) => x.id === id)
  if (!b) return null
  const set = (patch: Partial<typeof b>, key?: string): void =>
    useEditor.getState().update((p) => ({ ...p, blurs: p.blurs.map((x) => (x.id === id ? { ...x, ...patch } : x)) }), key)
  return (
    <Section title={b.kind === 'blur' ? t('inspector.blur') : t('inspector.pixelate')} action={
      <Button size="sm" variant="ghost" icon={<Trash2 size={14} strokeWidth={1.75} />} onClick={deleteSelected}>{t('tools.delete')}</Button>
    }>
      <div className={s.field}>
        <span className={s.fieldLabel}>{t('inspector.kind')}</span>
        <SegmentedControl
          value={b.kind} aria-label={t('inspector.kind')}
          options={[{ value: 'blur', label: t('inspector.kindBlur') }, { value: 'pixelate', label: t('inspector.kindPixelate') }]}
          onChange={(v) => set({ kind: v })}
        />
      </div>
      <div className={s.field}>
        <span className={s.fieldLabel}>{t('inspector.strength')}</span>
        <Slider value={b.strength} min={1} max={100} format={(v) => `${v}`} onChange={(v) => set({ strength: v }, `strength:${id}`)} aria-label={t('inspector.strength')} />
      </div>
      <ClipTimes project={project} id={id} start={b.start} end={b.end} kind="blur" />
    </Section>
  )
}

function ZoomInspector({ project, id }: { project: VideoProject; id: string }): React.JSX.Element | null {
  const { t } = useTranslation('video')
  const z = project.zooms.find((x) => x.id === id)
  if (!z) return null
  const level = clamp(1 / Math.max(z.rect.width, z.rect.height, 0.05), 1, 8)
  return (
    <Section title={t('inspector.zoom')} action={
      <Button size="sm" variant="ghost" icon={<Trash2 size={14} strokeWidth={1.75} />} onClick={deleteSelected}>{t('tools.delete')}</Button>
    }>
      <p className={s.hint}>{t('inspector.zoomLevel', { level: Number(level.toFixed(2)) })}</p>
      <div className={s.field}>
        <span className={s.fieldLabel}>{t('inspector.ease')}</span>
        <Slider
          value={z.easeMs} min={0} max={2000} step={50} format={(v) => `${v} ms`} aria-label={t('inspector.ease')}
          onChange={(v) => useEditor.getState().update((p) => ({ ...p, zooms: p.zooms.map((x) => (x.id === id ? { ...x, easeMs: v } : x)) }), `ease:${id}`)}
        />
      </div>
      <ClipTimes project={project} id={id} start={z.start} end={z.end} kind="zoom" />
    </Section>
  )
}

function TextInspector({ project, id }: { project: VideoProject; id: string }): React.JSX.Element | null {
  const { t } = useTranslation('video')
  const x = project.texts.find((v) => v.id === id)
  if (!x) return null
  const set = (patch: Partial<typeof x>, key?: string): void =>
    useEditor.getState().update((p) => ({ ...p, texts: p.texts.map((v) => (v.id === id ? { ...v, ...patch } : v)) }), key)
  return (
    <Section title={t('inspector.text')} action={
      <Button size="sm" variant="ghost" icon={<Trash2 size={14} strokeWidth={1.75} />} onClick={deleteSelected}>{t('tools.delete')}</Button>
    }>
      <label className={s.field}>
        <span className={s.fieldLabel}>{t('inspector.content')}</span>
        <textarea className={`ui-input ${s.textarea}`} rows={3} value={x.text} onChange={(e) => set({ text: e.target.value }, `text:${id}`)} />
      </label>
      <div className={s.field}>
        <span className={s.fieldLabel}>{t('inspector.fontSize')}</span>
        <Slider value={x.fontSize} min={12} max={240} format={(v) => `${v}`} onChange={(v) => set({ fontSize: v }, `fs:${id}`)} aria-label={t('inspector.fontSize')} />
      </div>
      <div className={s.field}>
        <span className={s.fieldLabel}>{t('inspector.color')}</span>
        <ColorSwatch value={x.color} onChange={(c) => set({ color: c })} aria-label={t('inspector.color')} />
      </div>
      <div className={s.toggleRow}>
        <span className={s.fieldLabel}>{t('inspector.background')}</span>
        <Toggle checked={x.background !== null} aria-label={t('inspector.background')} onChange={(on) => set({ background: on ? '#111827' : null })} />
      </div>
      {x.background !== null && (
        <div className={s.field}>
          <ColorSwatch value={x.background} onChange={(c) => set({ background: c })} aria-label={t('inspector.backgroundColor')} />
        </div>
      )}
      <ClipTimes project={project} id={id} start={x.start} end={x.end} kind="text" />
    </Section>
  )
}

export function Inspector(): React.JSX.Element {
  const { t } = useTranslation('video')
  const project = useEditor((st) => st.project)!
  const selection = useEditor((st) => st.selection)
  const total = outputDurationMs(project)
  const maxFade = Math.min(3000, total)
  const upd = useEditor.getState().update
  return (
    <aside className={s.inspector} aria-label={t('inspector.title')}>
      {selection?.kind === 'segment' && <SegmentInspector project={project} id={selection.id} />}
      {selection?.kind === 'blur' && <BlurInspector project={project} id={selection.id} />}
      {selection?.kind === 'zoom' && <ZoomInspector project={project} id={selection.id} />}
      {selection?.kind === 'text' && <TextInspector project={project} id={selection.id} />}
      {!selection && (
        <Section title={t('inspector.title')}>
          <p className={s.hint}>{t('inspector.nothingSelected')}</p>
        </Section>
      )}
      <Section title={t('inspector.project')}>
        <div className={s.field}>
          <span className={s.fieldLabel}>{t('inspector.fadeIn')}</span>
          <Slider
            value={Math.min(project.fadeInMs, maxFade)} min={0} max={Math.max(100, maxFade)} step={100}
            format={(v) => `${(v / 1000).toFixed(1)} s`} aria-label={t('inspector.fadeIn')}
            onChange={(v) => upd((p) => ({ ...p, fadeInMs: v }), 'fadeIn')}
          />
        </div>
        <div className={s.field}>
          <span className={s.fieldLabel}>{t('inspector.fadeOut')}</span>
          <Slider
            value={Math.min(project.fadeOutMs, maxFade)} min={0} max={Math.max(100, maxFade)} step={100}
            format={(v) => `${(v / 1000).toFixed(1)} s`} aria-label={t('inspector.fadeOut')}
            onChange={(v) => upd((p) => ({ ...p, fadeOutMs: v }), 'fadeOut')}
          />
        </div>
        <div className={s.toggleRow}>
          <span className={s.fieldLabel}>{t('inspector.muteAudio')}</span>
          <Toggle checked={project.muted} disabled={!project.hasAudio} aria-label={t('inspector.muteAudio')} onChange={(v) => upd((p) => ({ ...p, muted: v }))} />
        </div>
        <p className={s.hint}>{t('inspector.info', { w: project.width, h: project.height, fps: Number(project.fps.toFixed(2)) })}</p>
      </Section>
    </aside>
  )
}
