// Automatic subtitles: mix the voice audio of the timeline into one 16 kHz buffer, run Whisper in a worker and turn
// the timed words into subtitle cues. State lives in a small store so a running job survives panel switches.
import { create } from 'zustand'
import { audioPlan } from '@shared/comp/audio'
import { cuesFromWords, subtitleClipsFromCues, type Cue, type Word } from '@shared/comp/subtitles'
import type { Composition, Ms } from '@shared/comp/types'
import { invoke } from '../../../lib/api'
import { useEditor } from '../store'
import { WHISPER_SAMPLE_RATE, type TimedText, type WhisperTask, type WorkerErrorCode, type WorkerMessage } from './protocol'

/** Longest timeline span sent to the model. */
export const MAX_TRANSCRIBE_MS = 2 * 60 * 60 * 1000
const PER_MS = WHISPER_SAMPLE_RATE / 1000

export type TranscribePhase = 'idle' | 'extracting' | 'loading' | 'transcribing' | 'done' | 'error'
export type TranscribeErrorCode = WorkerErrorCode | 'noAudio' | 'extract' | 'empty' | 'locked'

interface TranscribeState {
  phase: TranscribePhase
  /** model download bytes (null until the first progress event) */
  download: { loaded: number; total: number } | null
  /** extraction (parts) or transcription (windows) progress */
  progress: { done: number; total: number } | null
  device: 'webgpu' | 'wasm' | null
  error: { code: TranscribeErrorCode; message: string } | null
  /** number of cues created by the last successful run */
  created: number
}

export const useTranscribe = create<TranscribeState>(() => ({
  phase: 'idle', download: null, progress: null, device: null, error: null, created: 0
}))

const setState = useTranscribe.setState
const busy = (p: TranscribePhase): boolean => p === 'extracting' || p === 'loading' || p === 'transcribing'

let worker: Worker | null = null
let runId = 0

function getWorker(): Worker {
  worker ??= new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' })
  return worker
}

/** Stop the running job (the worker is terminated; the cached model is reused next time). */
export function cancelTranscription(): void {
  runId++
  worker?.terminate()
  worker = null
  setState({ phase: 'idle', progress: null, download: null })
}

/* ------------------------------------------------------------------ audio */

function toFloat32(buf: ArrayBuffer | ArrayBufferView): Float32Array {
  if (buf instanceof ArrayBuffer) return new Float32Array(buf)
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength - (buf.byteLength % 4))
  return new Float32Array(bytes.slice().buffer)
}

/** Timeline-length 16 kHz mono mix of every audible voice part (music tracks excluded), capped at 2 hours. */
async function mixVoice(comp: Composition, id: number): Promise<Float32Array | null> {
  const parts = audioPlan(comp).filter((p) => p.role === 'voice' && p.timelineStart < MAX_TRANSCRIBE_MS)
  if (parts.length === 0) return null
  const endMs = Math.min(MAX_TRANSCRIBE_MS, Math.max(...parts.map((p) => p.timelineStart + p.duration)))
  const out = new Float32Array(Math.ceil(endMs * PER_MS))
  let done = 0
  setState({ progress: { done, total: parts.length } })
  for (const p of parts) {
    const span = Math.min(p.duration, endMs - p.timelineStart)
    const raw = await invoke('comp:extractAudio', p.path, p.sourceIn, span * p.speed)
    if (id !== runId) return null
    const src = toFloat32(raw as ArrayBuffer | ArrayBufferView)
    const offset = Math.round(p.timelineStart * PER_MS)
    const n = Math.min(Math.round(span * PER_MS), out.length - offset)
    if (p.speed === 1) {
      for (let i = 0; i < n && i < src.length; i++) out[offset + i] += src[i]
    } else {
      // linear resampling: timeline sample i plays source sample i * speed
      for (let i = 0; i < n; i++) {
        const pos = i * p.speed
        const i0 = Math.floor(pos)
        if (i0 >= src.length) break
        const a = src[i0]
        const b = i0 + 1 < src.length ? src[i0 + 1] : a
        out[offset + i] += a + (b - a) * (pos - i0)
      }
    }
    setState({ progress: { done: ++done, total: parts.length } })
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]))
  return out
}

/* ------------------------------------------------------------------ results -> cues */

/** Words with timeline ms; segments (no word timing) are split into words with times spread by character count. */
function toWords(items: readonly TimedText[], wordLevel: boolean, totalMs: Ms): Word[] {
  const out: Word[] = []
  items.forEach((it, i) => {
    const start = Math.max(0, it.start * 1000)
    const nextStart = i + 1 < items.length ? items[i + 1].start * 1000 : totalMs
    const end = Math.max(start, it.end !== null && Number.isFinite(it.end) ? it.end * 1000 : Math.min(nextStart, start + 5000))
    if (wordLevel) { out.push({ text: it.text, start, end }); return }
    const parts = it.text.trim().split(/\s+/).filter(Boolean)
    const chars = parts.reduce((n, w) => n + w.length + 1, 0) || 1
    let at = start
    for (const w of parts) {
      const d = ((end - start) * (w.length + 1)) / chars
      out.push({ text: w, start: at, end: at + d })
      at += d
    }
  })
  return out
}

/** The subtitle track edited by the panels (the first one), if any. */
export function primarySubtitleTrack(comp: Composition): Composition['tracks'][number] | undefined {
  return comp.tracks.find((t) => t.kind === 'subtitle')
}

/** Cues currently on the primary subtitle track (hidden or not). */
export function trackCues(comp: Composition): Cue[] {
  const tr = primarySubtitleTrack(comp)
  if (!tr) return []
  return tr.clips.flatMap((c) => (c.type === 'subtitle' ? [{ start: c.start, end: c.start + c.duration, text: c.text }] : []))
}

/** Put `cues` on the primary subtitle track, replacing its cues or merged with them. Returns false when locked. */
export function applyCues(cues: readonly Cue[], mode: 'replace' | 'append'): boolean {
  const st = useEditor.getState()
  const all = mode === 'append' ? [...trackCues(st.comp), ...cues] : cues
  const next = subtitleClipsFromCues(st.comp, all, primarySubtitleTrack(st.comp)?.id)
  if (next === st.comp) return false
  st.commit(next)
  return true
}

/* ------------------------------------------------------------------ run */

export interface TranscribeOptions { language: string | null; task: WhisperTask; mode: 'replace' | 'append' }

export async function startTranscription(opts: TranscribeOptions): Promise<void> {
  if (busy(useTranscribe.getState().phase)) return
  const id = ++runId
  const comp = useEditor.getState().comp
  setState({ phase: 'extracting', download: null, progress: null, device: null, error: null, created: 0 })
  const fail = (code: TranscribeErrorCode, message = ''): void => {
    if (id === runId) setState({ phase: 'error', error: { code, message }, progress: null })
  }

  let audio: Float32Array | null
  try {
    audio = await mixVoice(comp, id)
  } catch (e) {
    fail('extract', e instanceof Error ? e.message : String(e))
    return
  }
  if (id !== runId) return
  if (!audio) { fail('noAudio'); return }
  const totalMs = audio.length / PER_MS

  const w = getWorker()
  setState({ phase: 'loading', progress: null })
  w.onerror = (e) => { fail('unknown', e.message) }
  w.onmessage = (e: MessageEvent<WorkerMessage>) => {
    if (id !== runId) return
    const m = e.data
    if (m.type === 'download') setState({ download: { loaded: m.loaded, total: m.total } })
    else if (m.type === 'loading') setState({ phase: 'loading', device: m.device })
    else if (m.type === 'progress') setState({ phase: 'transcribing', progress: { done: m.done, total: m.total } })
    else if (m.type === 'error') fail(m.code, m.message)
    else {
      const cues = cuesFromWords(toWords(m.items, m.words, totalMs))
      if (cues.length === 0) { fail('empty'); return }
      if (!applyCues(cues, opts.mode)) { fail('locked'); return }
      setState({ phase: 'done', progress: null, created: cues.length })
    }
  }
  w.postMessage({ type: 'run', audio, language: opts.language, task: opts.task }, [audio.buffer])
}
