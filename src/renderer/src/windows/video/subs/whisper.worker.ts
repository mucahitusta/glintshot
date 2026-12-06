// Whisper speech recognition, fully local (transformers.js + ONNX Runtime Web). The model is downloaded once from the
// Hugging Face Hub and cached (Cache API, or IndexedDB when the Cache API is unusable, e.g. on file:// pages); the ONNX
// Runtime .wasm is bundled with the app. WebGPU is used when available, WASM otherwise.
import { BaseStreamer, env, pipeline } from '@huggingface/transformers'
import ortWasmUrl from '@ort-dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import {
  CHUNK_S, STRIDE_S, WHISPER_MODEL, WHISPER_SAMPLE_RATE, chunkCount,
  type TimedText, type TranscribeRequest, type WorkerErrorCode, type WorkerMessage
} from './protocol'

interface WorkerScope {
  onmessage: ((e: MessageEvent<TranscribeRequest>) => void) | null
  postMessage: (msg: WorkerMessage) => void
}
const scope = self as unknown as WorkerScope
const post = (msg: WorkerMessage): void => scope.postMessage(msg)

type Device = 'webgpu' | 'wasm'
interface AsrChunk { text: string; timestamp: [number, number | null] }
interface AsrOutput { text: string; chunks?: AsrChunk[] }
type Asr = ((audio: Float32Array, opts: Record<string, unknown>) => Promise<AsrOutput | AsrOutput[]>) & { dispose?: () => Promise<void> }

env.allowLocalModels = false
env.useBrowserCache = true
const onnx = env.backends.onnx
if (onnx.wasm) onnx.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href }

/* ------------------------------------------------------------------ IndexedDB model cache (fallback) */

const DB_NAME = 'glint-whisper-cache'
const STORE = 'files'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbRequest<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

const idbCache = {
  async match(key: string): Promise<Response | undefined> {
    const db = await openDb()
    try {
      const blob = await idbRequest<Blob | undefined>(db, 'readonly', (s) => s.get(key) as IDBRequest<Blob | undefined>)
      return blob ? new Response(blob) : undefined
    } finally { db.close() }
  },
  async put(key: string, response: Response): Promise<void> {
    const blob = await response.blob()
    const db = await openDb()
    try { await idbRequest(db, 'readwrite', (s) => s.put(blob, key)) } finally { db.close() }
  }
}

let cacheReady: Promise<void> | null = null
/** Keep the Cache API when it works; otherwise cache the model in IndexedDB so it is still downloaded only once. */
function setupCache(): Promise<void> {
  cacheReady ??= (async () => {
    try {
      if (typeof caches === 'undefined') throw new Error('no Cache API')
      await caches.open(env.cacheKey)
    } catch {
      env.useBrowserCache = false
      env.useCustomCache = true
      env.customCache = idbCache
    }
  })()
  return cacheReady
}

/* ------------------------------------------------------------------ pipeline */

let asr: { device: Device; run: Asr } | null = null

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu
  if (!gpu) return false
  try { return (await gpu.requestAdapter()) !== null } catch { return false }
}

function onProgress(info: { status: string; loaded?: number; total?: number }): void {
  if (info.status === 'progress_total' && typeof info.loaded === 'number' && typeof info.total === 'number') {
    post({ type: 'download', loaded: info.loaded, total: info.total })
  }
}

async function load(device: Device): Promise<Asr> {
  post({ type: 'loading', device })
  const dtype = device === 'webgpu'
    ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } as const
    : 'q8' as const
  const p = await pipeline('automatic-speech-recognition', WHISPER_MODEL, { device, dtype, progress_callback: onProgress })
  return p as unknown as Asr
}

async function getAsr(preferWasm: boolean): Promise<{ device: Device; run: Asr }> {
  if (asr && !(preferWasm && asr.device === 'webgpu')) return asr
  await setupCache()
  if (asr) { await asr.run.dispose?.().catch(() => undefined); asr = null }
  if (!preferWasm && await hasWebGpu()) {
    try {
      asr = { device: 'webgpu', run: await load('webgpu') }
      return asr
    } catch (e) {
      if (classify(e) !== 'unknown') throw e
    }
  }
  asr = { device: 'wasm', run: await load('wasm') }
  return asr
}

/* ------------------------------------------------------------------ run */

/** Counts finished windows: generate() calls end() once per window. */
class ProgressStreamer extends BaseStreamer {
  private done = 0
  constructor(private readonly total: number) { super() }
  put(): void { /* tokens are not streamed */ }
  end(): void {
    this.done = Math.min(this.total, this.done + 1)
    post({ type: 'progress', done: this.done, total: this.total })
  }
}

function classify(e: unknown): WorkerErrorCode {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e)
  if (/out of memory|bad_alloc|allocation failed|could not allocate|out-of-memory|Array buffer allocation/i.test(msg)) return 'memory'
  if (!navigator.onLine || /failed to fetch|networkerror|network error|ERR_INTERNET|ERR_NAME|ERR_CONNECTION/i.test(msg)) return 'offline'
  return 'unknown'
}

async function transcribe(req: TranscribeRequest, words: boolean, preferWasm: boolean): Promise<AsrOutput> {
  const { run } = await getAsr(preferWasm)
  const total = chunkCount(req.audio.length)
  post({ type: 'progress', done: 0, total })
  const out = await run(req.audio, {
    return_timestamps: words ? 'word' : true,
    chunk_length_s: CHUNK_S,
    stride_length_s: STRIDE_S,
    ...(req.language ? { language: req.language } : {}),
    task: req.task,
    streamer: new ProgressStreamer(total)
  })
  return Array.isArray(out) ? out[0] : out
}

async function handle(req: TranscribeRequest): Promise<void> {
  let preferWasm = false
  let words = true
  for (let attempt = 0; ; attempt++) {
    try {
      const out = await transcribe(req, words, preferWasm)
      const items: TimedText[] = (out.chunks ?? []).map((c) => ({ text: c.text, start: c.timestamp[0], end: c.timestamp[1] }))
      if (items.length === 0 && out.text.trim()) items.push({ text: out.text, start: 0, end: req.audio.length / WHISPER_SAMPLE_RATE })
      post({ type: 'result', items, words })
      return
    } catch (e) {
      const code = classify(e)
      if (code !== 'unknown' || attempt >= 2) {
        post({ type: 'error', code, message: e instanceof Error ? e.message : String(e) })
        return
      }
      // word timing needs cross-attention outputs; fall back to segment timestamps, then to the WASM backend
      if (words) words = false
      else if (asr?.device === 'webgpu') preferWasm = true
      else {
        post({ type: 'error', code, message: e instanceof Error ? e.message : String(e) })
        return
      }
    }
  }
}

scope.onmessage = (e) => {
  if (e.data.type === 'run') void handle(e.data)
}
