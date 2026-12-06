// Export dialog: format, resolution, fps, quality and range; then the render loop with progress, speed, ETA and
// cancel; finally "Show in folder" / "Open".
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, FolderOpen, Play } from 'lucide-react'
import { clipEnd, compositionDuration, findClip } from '@shared/comp/timing'
import type { CompExportFormat, CompExportOptions } from '@shared/comp/io'
import type { Composition, Ms } from '@shared/comp/types'
import { Button, Modal, ProgressBar, SegmentedControl, Select, Slider, toast } from '@renderer/ui'
import { invoke, on } from '../../lib/api'
import { errorMessage } from './document'
import { ExportCancelled, runExport } from './exporter'
import { formatDuration, stem } from './format'
import { NumberField } from './NumberField'
import { preview } from './preview'
import { useEditor } from './store'
import s from './editor.module.css'

type Preset = 'source' | 2160 | 1440 | 1080 | 720 | 480
type RangeMode = 'all' | 'selection' | 'markers' | 'custom'
type Phase = 'settings' | 'running' | 'done'

const PRESETS: readonly Preset[] = [2160, 1440, 1080, 720, 480, 'source']
const FPS_CHOICES = [24, 25, 30, 50, 60] as const
const FORMATS: readonly { value: CompExportFormat; label: string }[] = [
  { value: 'mp4', label: 'MP4' }, { value: 'webm', label: 'WebM' }, { value: 'mov', label: 'MOV' }, { value: 'gif', label: 'GIF' }
]
const MAX_SIDE = 8192

const even = (v: number): number => Math.min(MAX_SIDE, Math.max(2, Math.round(v / 2) * 2))

/** Output size for a preset: the short side becomes the preset, keeping the composition aspect. */
export function outputSize(comp: Pick<Composition, 'width' | 'height'>, preset: Preset): { width: number; height: number } {
  if (preset === 'source') return { width: even(comp.width), height: even(comp.height) }
  const k = preset / Math.max(1, Math.min(comp.width, comp.height))
  return { width: even(comp.width * k), height: even(comp.height * k) }
}

function selectionRange(comp: Composition, ids: readonly string[]): { start: Ms; end: Ms } | null {
  let start = Infinity
  let end = -Infinity
  for (const id of ids) {
    const f = findClip(comp, id)
    if (f) { start = Math.min(start, f.clip.start); end = Math.max(end, clipEnd(f.clip)) }
  }
  return Number.isFinite(start) && end > start ? { start, end } : null
}

function markerRange(comp: Composition): { start: Ms; end: Ms } | null {
  if (comp.markers.length < 2) return null
  const start = comp.markers[0].t
  const end = comp.markers[comp.markers.length - 1].t
  return end > start ? { start, end } : null
}

const nearestFps = (fps: number): number => FPS_CHOICES.reduce((a, b) => (Math.abs(b - fps) < Math.abs(a - fps) ? b : a), 30)

interface Progress { done: number; total: number; fps: number; etaMs: number | null }

export function ExportModal(): React.JSX.Element | null {
  const { t } = useTranslation('video')
  const open = useEditor((st) => st.exportOpen)
  const comp = useEditor((st) => st.comp)
  const selIds = useEditor((st) => st.selection.clipIds)
  const [format, setFormat] = useState<CompExportFormat>('mp4')
  const [preset, setPreset] = useState<Preset>(1080)
  const [fps, setFps] = useState(() => nearestFps(comp.fps))
  const [quality, setQuality] = useState(75)
  const [rangeMode, setRangeMode] = useState<RangeMode>('all')
  const [custom, setCustom] = useState<{ start: number; end: number }>({ start: 0, end: 0 })
  const [phase, setPhase] = useState<Phase>('settings')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Progress>({ done: 0, total: 0, fps: 0, etaMs: null })
  const [error, setError] = useState<string | null>(null)
  const [outputPath, setOutputPath] = useState<string | null>(null)
  const stopRef = useRef(false)
  const jobRef = useRef<string | null>(null)
  const mainError = useRef<string | null>(null)

  const duration = compositionDuration(comp)
  const selRange = useMemo(() => selectionRange(comp, selIds), [comp, selIds])
  const mkRange = useMemo(() => markerRange(comp), [comp])

  useEffect(() => {
    if (!open) return
    setPhase('settings'); setError(null); setBusy(false); setOutputPath(null)
    setCustom({ start: 0, end: compositionDuration(useEditor.getState().comp) })
    setFps(nearestFps(useEditor.getState().comp.fps))
  }, [open])

  useEffect(() => on('comp:exportProgress', (p) => {
    if (p.jobId !== jobRef.current) return
    if (p.phase === 'error') { mainError.current = p.error ?? 'error'; stopRef.current = true }
  }), [])

  const range = ((): { start: Ms; end: Ms } | null => {
    if (rangeMode === 'selection') return selRange
    if (rangeMode === 'markers') return mkRange
    if (rangeMode === 'custom') return custom.end > custom.start ? { start: custom.start, end: Math.min(custom.end, duration) } : null
    return null
  })()
  const size = outputSize(comp, preset)
  const rangeLength = range ? range.end - range.start : duration
  const valid = rangeLength > 0 && (rangeMode === 'all' || range !== null)

  const close = (): void => { useEditor.getState().setExportOpen(false) }

  const start = async (): Promise<void> => {
    setError(null)
    setBusy(true)
    preview.pause()
    try {
      const out = await invoke('comp:pickOutput', `${stem(comp.name) || 'video'}.${format}`, format)
      if (!out) return
      const opts: CompExportOptions = {
        format, width: size.width, height: size.height, fps: format === 'gif' ? Math.min(fps, 30) : fps, quality, range, outputPath: out
      }
      stopRef.current = false
      mainError.current = null
      setOutputPath(out)
      setProgress({ done: 0, total: 0, fps: 0, etaMs: null })
      setPhase('running')
      const t0 = performance.now()
      let lastUi = 0
      const path = await runExport(useEditor.getState().comp, opts, {
        shouldStop: () => stopRef.current,
        onStart: (jobId, total) => { jobRef.current = jobId; setProgress({ done: 0, total, fps: 0, etaMs: null }) },
        onProgress: (done, total) => {
          const now = performance.now()
          if (now - lastUi < 120 && done < total) return
          lastUi = now
          const rate = done / Math.max(0.001, (now - t0) / 1000)
          setProgress({ done, total, fps: rate, etaMs: done > 3 ? ((total - done) / rate) * 1000 : null })
        }
      })
      setOutputPath(path)
      setPhase('done')
      toast('success', t('export.complete'))
    } catch (e) {
      setPhase('settings')
      if (mainError.current) setError(mainError.current)
      else if (!(e instanceof ExportCancelled)) setError(errorMessage(e))
    } finally {
      jobRef.current = null
      setBusy(false)
    }
  }

  const findItem = async (): Promise<string | null> => {
    if (!outputPath) return null
    const norm = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
    const items = await invoke('library:list')
    return items.find((i) => norm(i.path) === norm(outputPath))?.id ?? null
  }
  const reveal = async (openFile: boolean): Promise<void> => {
    try {
      const id = await findItem()
      if (!id) { toast('error', t('export.notInLibrary')); return }
      await invoke(openFile ? 'library:open' : 'library:reveal', id)
    } catch { toast('error', t('export.openFailed')) }
  }

  const running = phase === 'running'
  const pct = progress.total > 0 ? progress.done / progress.total : 0
  const footer = phase === 'settings'
    ? (
      <>
        <Button variant="secondary" onClick={close}>{t('export.close')}</Button>
        <Button loading={busy} disabled={!valid} onClick={() => void start()}>{t('export.start')}</Button>
      </>
    )
    : running
      ? <Button variant="secondary" onClick={() => { stopRef.current = true }}>{t('export.cancel')}</Button>
      : (
        <>
          <Button variant="secondary" icon={<FolderOpen size={16} strokeWidth={1.75} />} onClick={() => void reveal(false)}>{t('export.reveal')}</Button>
          <Button variant="secondary" icon={<Play size={16} strokeWidth={1.75} />} onClick={() => void reveal(true)}>{t('export.openFile')}</Button>
          <Button onClick={close}>{t('export.done')}</Button>
        </>
      )

  return (
    <Modal open={open} onClose={close} title={t('export.title')} dismissible={!running && !busy} footer={footer}>
      {phase === 'settings' && (
        <div className={s.exportForm}>
          <div className={s.field}>
            <span className={s.label}>{t('export.format')}</span>
            <SegmentedControl<CompExportFormat> value={format} options={FORMATS} onChange={setFormat} aria-label={t('export.format')} />
          </div>
          <div className={s.exportRow}>
            <Select<string>
              label={t('export.resolution')} value={String(preset)}
              onChange={(v) => setPreset(v === 'source' ? 'source' : (Number(v) as Preset))}
              options={PRESETS.map((p) => {
                const sz = outputSize(comp, p)
                return { value: String(p), label: p === 'source' ? t('export.source', { value: `${sz.width}×${sz.height}` }) : `${p}p · ${sz.width}×${sz.height}` }
              })}
            />
            <Select<number> label={t('export.fps')} value={fps} onChange={setFps} options={FPS_CHOICES.map((f) => ({ value: f, label: `${f} fps` }))} />
          </div>
          <div className={s.field}>
            <span className={s.label}>{t('export.quality')}</span>
            <Slider value={quality} min={0} max={100} onChange={setQuality} aria-label={t('export.quality')} />
            <div className={s.qualityEnds}><span>{t('export.qualitySmall')}</span><span>{t('export.qualityHigh')}</span></div>
          </div>
          <div className={s.field}>
            <span className={s.label}>{t('export.range')}</span>
            <SegmentedControl<RangeMode>
              value={rangeMode} onChange={setRangeMode} aria-label={t('export.range')}
              options={[
                { value: 'all', label: t('export.rangeAll') },
                { value: 'selection', label: t('export.rangeSelection'), disabled: !selRange },
                { value: 'markers', label: t('export.rangeMarkers'), disabled: !mkRange },
                { value: 'custom', label: t('export.rangeCustom') }
              ]}
            />
            {rangeMode === 'custom' && (
              <div className={s.customRange}>
                <NumberField label={t('export.rangeStart')} unit="s" step={0.1} min={0} value={custom.start / 1000} onChange={(v) => setCustom((c) => ({ ...c, start: v * 1000 }))} />
                <NumberField label={t('export.rangeEnd')} unit="s" step={0.1} min={0} value={custom.end / 1000} onChange={(v) => setCustom((c) => ({ ...c, end: v * 1000 }))} />
              </div>
            )}
          </div>
          <p className={s.hint}>{t('export.summary', { size: `${size.width}×${size.height}`, duration: formatDuration(rangeLength) })}</p>
          {error && <p className={s.errorText} role="alert">{t('export.failed', { message: error })}</p>}
        </div>
      )}
      {running && (
        <div className={s.exportForm}>
          <ProgressBar value={pct} label={t('export.progress')} />
          <div className={s.meta}>
            <span>{t('export.frames', { done: progress.done, total: progress.total })} · {Math.round(pct * 100)}%</span>
            <span>
              {progress.fps > 0 ? t('export.speed', { fps: progress.fps.toFixed(1) }) : ''}
              {progress.etaMs !== null ? ` · ${t('export.eta', { time: formatDuration(progress.etaMs) })}` : ` · ${t('export.preparing')}`}
            </span>
          </div>
        </div>
      )}
      {phase === 'done' && (
        <div className={s.done}>
          <CheckCircle2 size={36} strokeWidth={1.75} />
          <strong>{t('export.complete')}</strong>
          {outputPath && <span className={s.hint}>{outputPath}</span>}
        </div>
      )}
    </Modal>
  )
}
