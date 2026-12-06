// Messages between the renderer and the Whisper worker (whisper.worker.ts).

/** Speech model; multilingual, ONNX weights from the Hugging Face Hub (cached after the first download). */
export const WHISPER_MODEL = 'onnx-community/whisper-base'
export const WHISPER_SAMPLE_RATE = 16000
/** The pipeline splits the audio into windows of this length... */
export const CHUNK_S = 30
/** ...overlapping by this much on each side. */
export const STRIDE_S = 5

/** Number of windows the pipeline processes for `samples` of 16 kHz audio (progress denominator). */
export function chunkCount(samples: number): number {
  const window = WHISPER_SAMPLE_RATE * CHUNK_S
  const jump = window - 2 * WHISPER_SAMPLE_RATE * STRIDE_S
  return samples <= window ? 1 : 1 + Math.ceil((samples - window) / jump)
}

export type WhisperTask = 'transcribe' | 'translate'

export interface TranscribeRequest {
  type: 'run'
  /** 16 kHz mono PCM (transferred) */
  audio: Float32Array
  /** ISO 639-1 code, or null to auto-detect */
  language: string | null
  task: WhisperTask
}

/** A timed piece of text in SECONDS from the start of the audio (a word, or a segment when word timing failed). */
export interface TimedText { text: string; start: number; end: number | null }

export type WorkerErrorCode = 'offline' | 'memory' | 'unknown'

export type WorkerMessage =
  | { type: 'download'; loaded: number; total: number }
  | { type: 'loading'; device: 'webgpu' | 'wasm' }
  | { type: 'progress'; done: number; total: number }
  | { type: 'result'; items: TimedText[]; words: boolean }
  | { type: 'error'; code: WorkerErrorCode; message: string }
