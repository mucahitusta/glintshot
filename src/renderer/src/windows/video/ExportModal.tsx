import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, FolderOpen, Play } from 'lucide-react'
import type { ExportOptions, VideoProject } from '@shared/video/project'
import type { ExportProgress } from '@shared/types'
import { outputDurationMs } from '@shared/video/filtergraph'
import { Button, Modal, ProgressBar, SegmentedControl, Select, Slider, toast } from '@renderer/ui'
import { invoke, on } from '../../lib/api'
import { renderTextPng } from './render'
import s from './video.module.css'

type Format = ExportOptions['format']
type Phase = 'settings' | 'running' | 'done'

const RESOLUTIONS = [1080, 720, 480] as const
const FPS_CHOICES = [60, 30, 24, 15] as const
const DEFAULT_CRF: Record<Format, number> = { mp4: 23, webm: 31, gif: 23 }

const baseName = (path: string): string => {
  const file = path.split(/[\\/]/).pop() ?? 'video'
  const dot = file.lastIndexOf('.')
  return dot > 0 ? file.slice(0, dot) : file
}

function formatEta(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(total / 60)
  const sec = total % 60
  return `${m}:${String(sec).padStart(2, '0')}`
}

export function ExportModal({ open, project, onClose }: { open: boolean; project: VideoProject; onClose: () => void }): React.JSX.Element | null {
  const { t } = useTranslation('video')
  const [format, setFormat] = useState<Format>('mp4')
  const [height, setHeight] = useState<number | null>(null)
  const [fps, setFps] = useState<number>(0) // 0 = source
  const [crf, setCrf] = useState(DEFAULT_CRF.mp4)
  const [phase, setPhase] = useState<Phase>('settings')
  const [preparing, setPreparing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [eta, setEta] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [outputPath, setOutputPath] = useState<string | null>(null)
  const jobRef = useRef<string | null>(null)
  const startRef = useRef(0)

  useEffect(() => {
    if (!open) return
    setPhase('settings'); setError(null); setProgress(0); setEta(null); setPreparing(false); setOutputPath(null)
  }, [open])

  const srcFps = Math.round(project.fps * 100) / 100
  const pickFormat = (f: Format): void => {
    setFormat(f)
    setCrf(DEFAULT_CRF[f])
    if (f === 'gif') {
      setFps(15)
      setHeight(project.height > 720 ? 720 : null)
    } else if (fps === 15 && format === 'gif') {
      setFps(0)
      setHeight(null)
    }
  }

  const start = async (): Promise<void> => {
    setError(null)
    setPreparing(true)
    let job: string | null = null
    const buffer: ExportProgress[] = []
    let off: (() => void) | null = null
    try {
      const out = await invoke('video:pickOutput', `${baseName(project.sourcePath)}-edited.${format}`, format)
      if (!out) { setPreparing(false); return }
      const texts = project.texts.filter((x) => x.end > x.start && x.text.trim().length > 0)
      const images: { id: string; pngDataUrl: string }[] = []
      for (const x of texts) images.push({ id: x.id, pngDataUrl: await renderTextPng(x, Math.round(project.width), Math.round(project.height)) })
      const opts: ExportOptions = { format, height, fps: fps > 0 ? fps : srcFps, quality: crf, outputPath: out }
      setOutputPath(out)
      setProgress(0); setEta(null)
      setPhase('running')
      startRef.current = Date.now()

      const handle = (p: ExportProgress): void => {
        if (!p.done) {
          setProgress(p.progress)
          const elapsed = Date.now() - startRef.current
          setEta(p.progress > 0.03 ? (elapsed * (1 - p.progress)) / p.progress : null)
          return
        }
        off?.()
        jobRef.current = null
        if (p.error) {
          if (p.error === 'cancelled') setPhase('settings')
          else { setError(p.error); setPhase('settings') }
        } else {
          setProgress(1)
          setOutputPath(p.outputPath ?? out)
          setPhase('done')
        }
      }
      off = on('video:exportProgress', (p) => {
        if (job === null) buffer.push(p)
        else if (p.jobId === job) handle(p)
      })
      job = await invoke('video:export', project, opts, images)
      jobRef.current = job
      for (const p of buffer) if (p.jobId === job) handle(p)
    } catch (e) {
      off?.()
      setPhase('settings')
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPreparing(false)
    }
  }

  const cancel = async (): Promise<void> => {
    const id = jobRef.current
    if (id) await invoke('video:cancelExport', id).catch(() => undefined)
  }

  const findItem = async (): Promise<string | null> => {
    if (!outputPath) return null
    const norm = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
    const items = await invoke('library:list')
    return items.find((i) => norm(i.path) === norm(outputPath))?.id ?? null
  }
  const reveal = async (): Promise<void> => {
    try {
      const id = await findItem()
      if (id) await invoke('library:reveal', id)
      else toast('error', t('export.notInLibrary'))
    } catch { toast('error', t('export.openFailed')) }
  }
  const openFile = async (): Promise<void> => {
    try {
      const id = await findItem()
      if (id) await invoke('library:open', id)
      else toast('error', t('export.notInLibrary'))
    } catch { toast('error', t('export.openFailed')) }
  }

  const running = phase === 'running'
  const duration = outputDurationMs(project)
  const fmtOptions = [{ value: 'mp4', label: 'MP4' }, { value: 'gif', label: 'GIF' }, { value: 'webm', label: 'WebM' }] as const

  const footer = phase === 'settings'
    ? (
      <>
        <Button variant="secondary" onClick={onClose}>{t('export.close')}</Button>
        <Button loading={preparing} onClick={() => void start()}>{t('export.start')}</Button>
      </>
    )
    : running
      ? <Button variant="secondary" onClick={() => void cancel()}>{t('export.cancel')}</Button>
      : (
        <>
          <Button variant="secondary" icon={<FolderOpen size={16} strokeWidth={1.75} />} onClick={() => void reveal()}>{t('export.reveal')}</Button>
          <Button variant="secondary" icon={<Play size={16} strokeWidth={1.75} />} onClick={() => void openFile()}>{t('export.openFile')}</Button>
          <Button onClick={onClose}>{t('export.done')}</Button>
        </>
      )

  return (
    <Modal open={open} onClose={onClose} title={t('export.title')} dismissible={!running && !preparing} footer={footer}>
      {phase === 'settings' && (
        <div className={s.exportForm}>
          <div className={s.field}>
            <span className={s.fieldLabel}>{t('export.format')}</span>
            <SegmentedControl<Format> value={format} options={fmtOptions.map((o) => ({ ...o }))} onChange={pickFormat} aria-label={t('export.format')} />
          </div>
          <div className={s.exportRow}>
            <Select<number>
              label={t('export.resolution')} value={height ?? 0} onChange={(v) => setHeight(v === 0 ? null : v)}
              options={[
                { value: 0, label: t('export.source', { value: `${project.width}×${project.height}` }) },
                ...RESOLUTIONS.map((h) => ({ value: h, label: `${h}p`, disabled: h > project.height }))
              ]}
            />
            <Select<number>
              label={t('export.fps')} value={fps} onChange={setFps}
              options={[
                { value: 0, label: t('export.source', { value: `${srcFps}` }) },
                ...FPS_CHOICES.map((f) => ({ value: f, label: `${f}`, disabled: f > project.fps + 0.5 }))
              ]}
            />
          </div>
          {format !== 'gif' && (
            <div className={s.field}>
              <span className={s.fieldLabel}>{t('export.quality')}</span>
              <Slider value={crf} min={16} max={36} format={null} onChange={setCrf} aria-label={t('export.quality')} />
              <div className={s.qualityEnds}><span>{t('export.qualityHigh')}</span><span>{t('export.qualitySmall')}</span></div>
            </div>
          )}
          <p className={s.hint}>{t('export.summary', { seconds: Math.round(duration / 100) / 10 })}</p>
          {error && <p className={s.errorText} role="alert">{t('export.failed', { message: error })}</p>}
        </div>
      )}
      {running && (
        <div className={s.exportForm}>
          <ProgressBar value={progress} label={t('export.progress')} />
          <div className={s.exportMeta}>
            <span>{Math.round(progress * 100)}%</span>
            <span>{eta !== null ? t('export.eta', { time: formatEta(eta) }) : t('export.preparing')}</span>
          </div>
        </div>
      )}
      {phase === 'done' && (
        <div className={s.exportDone}>
          <CheckCircle2 size={36} strokeWidth={1.75} />
          <strong>{t('export.complete')}</strong>
          {outputPath && <span className={s.hint}>{outputPath}</span>}
        </div>
      )}
    </Modal>
  )
}
