// "Automatic subtitles" card: language / task, start, model download and transcription progress, cancel, errors.
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { compositionDuration } from '@shared/comp/timing'
import type { Language } from '@shared/types'
import { Button, ProgressBar, SegmentedControl, Select, type SelectOption } from '@renderer/ui'
import { LANGUAGE_NAMES } from '../../../i18n'
import { useEditor } from '../store'
import type { WhisperTask } from './protocol'
import { ReplaceDialog, type CueMergeMode } from './ReplaceDialog'
import { MAX_TRANSCRIBE_MS, cancelTranscription, startTranscription, trackCues, useTranscribe } from './transcribe'
import s from './panel.module.css'

/** Whisper language codes offered (the app's languages), with the app locale whose native name labels them. */
const LANGS: ReadonlyArray<[code: string, locale: Language]> = [
  ['en', 'en'], ['tr', 'tr'], ['de', 'de'], ['fr', 'fr'], ['es', 'es'], ['pt', 'pt-BR'], ['it', 'it'], ['ru', 'ru'],
  ['zh', 'zh-CN'], ['ja', 'ja'], ['ko', 'ko'], ['ar', 'ar'], ['hi', 'hi'], ['pl', 'pl'], ['nl', 'nl'], ['id', 'id']
]
const AUTO = 'auto'

function Status(): React.JSX.Element | null {
  const { t } = useTranslation('vsubs')
  const { phase, download, progress, device, error, created } = useTranscribe()
  if (phase === 'error' && error) {
    return <p className={s.error} role="alert">{t(`auto.errors.${error.code}`, { message: error.message })}</p>
  }
  if (phase === 'done') return <p className={s.ok} role="status">{t('auto.done', { count: created })}</p>
  if (phase === 'extracting') {
    return (
      <div className={s.group} role="status">
        <span className={s.hint}>{t('auto.extracting', { done: progress?.done ?? 0, total: progress?.total ?? 0 })}</span>
        <ProgressBar value={progress && progress.total ? progress.done / progress.total : undefined} />
      </div>
    )
  }
  if (phase === 'loading') {
    const downloading = download && download.total > 0 && download.loaded < download.total
    const label = downloading
      ? t('auto.downloading', { percent: Math.floor((download.loaded / download.total) * 100) })
      : device ? t('auto.loadingDevice', { device: device === 'webgpu' ? 'WebGPU' : 'WASM' }) : t('auto.loading')
    return (
      <div className={s.group} role="status">
        <span className={s.hint}>{label}</span>
        <ProgressBar value={downloading ? download.loaded / download.total : undefined} />
      </div>
    )
  }
  if (phase === 'transcribing' && progress) {
    return (
      <div className={s.group} role="status">
        <span className={s.hint}>{t('auto.transcribing', { done: progress.done, total: progress.total })}</span>
        <ProgressBar value={progress.total ? progress.done / progress.total : undefined} />
      </div>
    )
  }
  return null
}

export function AutoSubtitles(): React.JSX.Element {
  const { t } = useTranslation('vsubs')
  const phase = useTranscribe((st) => st.phase)
  const long = useEditor((st) => compositionDuration(st.comp) > MAX_TRANSCRIBE_MS)
  const [language, setLanguage] = useState<string>(AUTO)
  const [task, setTask] = useState<WhisperTask>('transcribe')
  const [asking, setAsking] = useState<number | null>(null)
  const running = phase === 'extracting' || phase === 'loading' || phase === 'transcribing'

  const options = useMemo<SelectOption<string>[]>(
    () => [{ value: AUTO, label: t('auto.auto') }, ...LANGS.map(([code, loc]) => ({ value: code, label: LANGUAGE_NAMES[loc] }))],
    [t]
  )

  const run = (mode: CueMergeMode): void => {
    setAsking(null)
    void startTranscription({ language: language === AUTO ? null : language, task, mode })
  }
  const start = (): void => {
    const existing = trackCues(useEditor.getState().comp).length
    if (existing > 0) setAsking(existing)
    else run('replace')
  }

  return (
    <section className={s.card} aria-labelledby="vsubs-auto-title">
      <h3 id="vsubs-auto-title" className={s.cardTitle}><Sparkles size={15} strokeWidth={1.75} />{t('auto.title')}</h3>
      <Select label={t('auto.language')} compact value={language} options={options} onChange={setLanguage} disabled={running} />
      <SegmentedControl<WhisperTask>
        aria-label={t('auto.task')} value={task} onChange={setTask}
        options={[{ value: 'transcribe', label: t('auto.transcribe') }, { value: 'translate', label: t('auto.translate') }]}
      />
      {running
        ? <Button block variant="secondary" onClick={cancelTranscription}>{t('auto.cancel')}</Button>
        : <Button block onClick={start}>{t('auto.start')}</Button>}
      <Status />
      <p className={s.hint}>{t('auto.note')}</p>
      {long && <p className={s.hint}>{t('auto.longNote')}</p>}
      <ReplaceDialog count={asking} onChoose={run} onCancel={() => setAsking(null)} />
    </section>
  )
}
