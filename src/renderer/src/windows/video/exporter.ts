// Export loop: main starts the encoder and one decoder per video clip (comp:exportBegin); the renderer composes every
// frame with the same compositor as the preview and pushes RGBA frames back (comp:exportFrame, awaited for
// back-pressure). Decoder streams deliver raw RGBA frames (already cropped and scaled) back to back; a stream that
// ends early repeats its last frame.
import { evaluate, type ImageLayer, type VideoLayer } from '@shared/comp/evaluate'
import { exportFrameTime, exportRange } from '@shared/comp/export-args'
import type { CompExportOptions, ExportDecoder } from '@shared/comp/io'
import type { Composition } from '@shared/comp/types'
import { invoke } from '../../lib/api'
import { drawFrame, type DrawableSource, type FrameSources } from './compositor'
import { mediaUrl } from './media'

export interface ExportHooks {
  /** the job id, as soon as main started the export */
  onStart?: (jobId: string, frames: number) => void
  /** after each pushed frame */
  onProgress?: (done: number, total: number) => void
  /** polled before each frame; true stops the export (it is cancelled in main) */
  shouldStop: () => boolean
}

/** Raised when the export was stopped through `shouldStop`. */
export class ExportCancelled extends Error {
  constructor() { super('cancelled') }
}

/** Reads exactly width*height*4 bytes per frame from a decoder stream, across arbitrary chunk boundaries. */
class DecoderStream {
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private chunk: Uint8Array | null = null
  private chunkOff = 0
  private ended = false
  private hasFrame = false
  private readonly image: ImageData
  private readonly canvas: OffscreenCanvas
  private readonly ctx: OffscreenCanvasRenderingContext2D | null
  private readonly size: number

  constructor(private readonly dec: ExportDecoder, private readonly fitSize: { width: number; height: number }) {
    this.size = dec.width * dec.height * 4
    this.image = new ImageData(dec.width, dec.height)
    this.canvas = new OffscreenCanvas(dec.width, dec.height)
    this.ctx = this.canvas.getContext('2d')
  }

  /** Read the next frame (keeps the last one once the stream ended). Throws on stream errors. */
  async next(): Promise<void> {
    if (this.ended) return
    if (!this.reader) {
      const res = await fetch(this.dec.url)
      if (!res.ok || !res.body) throw new Error(`decoder ${this.dec.clipId}: HTTP ${res.status}`)
      this.reader = res.body.getReader()
    }
    const buf = this.image.data
    let filled = 0
    while (filled < this.size) {
      if (!this.chunk || this.chunkOff >= this.chunk.length) {
        const r = await this.reader.read()
        if (r.done) { this.ended = true; break }
        this.chunk = r.value
        this.chunkOff = 0
        continue
      }
      const n = Math.min(this.size - filled, this.chunk.length - this.chunkOff)
      buf.set(this.chunk.subarray(this.chunkOff, this.chunkOff + n), filled)
      filled += n
      this.chunkOff += n
    }
    if (filled === this.size && this.ctx) {
      this.ctx.putImageData(this.image, 0, 0)
      this.hasFrame = true
    }
  }

  source(): DrawableSource | null {
    if (!this.hasFrame) return null
    return { source: this.canvas, width: this.dec.width, height: this.dec.height, precropped: this.fitSize }
  }

  close(): void {
    this.ended = true
    this.reader?.cancel().catch(() => undefined)
    this.reader = null
  }
}

async function loadBitmap(path: string): Promise<ImageBitmap | null> {
  try {
    const res = await fetch(mediaUrl(path))
    if (!res.ok) return null
    return await createImageBitmap(await res.blob())
  } catch {
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.src = mediaUrl(path)
      await img.decode()
      return await createImageBitmap(img)
    } catch {
      return null
    }
  }
}

/** Every image file the composition draws (image clips and the background image). */
function imagePaths(comp: Composition): Set<string> {
  const out = new Set<string>()
  for (const tr of comp.tracks) {
    if (tr.hidden) continue
    for (const c of tr.clips) if (c.type === 'image') { const a = comp.assets[c.assetId]; if (a) out.add(a.path) }
  }
  if (comp.background.kind === 'image' && comp.background.imagePath) out.add(comp.background.imagePath)
  return out
}

/**
 * Render and encode `comp`. Resolves with the output path; rejects with ExportCancelled when stopped, or with the
 * error of a failed stream / encoder.
 */
export async function runExport(comp: Composition, opts: CompExportOptions, hooks: ExportHooks): Promise<string> {
  await document.fonts.ready
  const bitmaps = new Map<string, ImageBitmap>()
  await Promise.all([...imagePaths(comp)].map(async (p) => { const b = await loadBitmap(p); if (b) bitmaps.set(p, b) }))

  const session = await invoke('comp:exportBegin', comp, opts)
  const jobId = session.jobId
  hooks.onStart?.(jobId, session.frames)
  const range = exportRange(comp, opts)
  const W = session.width
  const H = session.height
  const decoders = new Map(session.decoders.map((d) => [d.clipId, d]))
  const streams = new Map<string, DecoderStream>()

  const streamFor = (l: VideoLayer): DecoderStream | null => {
    let s = streams.get(l.clipId)
    if (s) return s
    const dec = decoders.get(l.clipId)
    if (!dec) return null
    const asset = comp.assets[l.assetId]
    const fit = asset && asset.width > 0 && asset.height > 0
      ? { width: asset.width * l.crop.width, height: asset.height * l.crop.height }
      : { width: dec.width, height: dec.height }
    s = new DecoderStream(dec, fit)
    streams.set(l.clipId, s)
    return s
  }

  const sources: FrameSources = {
    layer: (l: VideoLayer | ImageLayer): DrawableSource | null => {
      if (l.kind === 'video') return streams.get(l.clipId)?.source() ?? null
      const asset = comp.assets[l.assetId]
      const b = asset ? bitmaps.get(asset.path) : undefined
      return b ? { source: b, width: b.width, height: b.height } : null
    },
    backgroundImage: (path: string): DrawableSource | null => {
      const b = bitmaps.get(path)
      return b ? { source: b, width: b.width, height: b.height } : null
    }
  }

  const canvas = new OffscreenCanvas(W, H)
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false })
  if (!ctx) throw new Error('2d context unavailable')
  // fit the composition into the output, letterboxed when the aspect differs
  const k = Math.min(W / Math.max(1, comp.width), H / Math.max(1, comp.height))
  const ox = (W - comp.width * k) / 2
  const oy = (H - comp.height * k) / 2

  let inflight: Promise<void> | null = null
  let finished = false
  try {
    for (let i = 0; i < session.frames; i++) {
      if (hooks.shouldStop()) throw new ExportCancelled()
      const frame = evaluate(comp, exportFrameTime(range, i))
      for (const l of frame.layers) {
        if (l.kind !== 'video') continue
        const s = streamFor(l)
        if (s) await s.next()
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, W, H)
      ctx.translate(ox, oy)
      drawFrame(ctx, frame, sources, { scale: k })
      const rgba = ctx.getImageData(0, 0, W, H).data.buffer as ArrayBuffer
      if (inflight) await inflight
      inflight = invoke('comp:exportFrame', jobId, rgba)
      hooks.onProgress?.(i + 1, session.frames)
    }
    if (inflight) await inflight
    inflight = null
    if (hooks.shouldStop()) throw new ExportCancelled()
    const path = await invoke('comp:exportEnd', jobId)
    finished = true
    return path
  } finally {
    for (const s of streams.values()) s.close()
    for (const b of bitmaps.values()) b.close()
    if (!finished) {
      if (inflight) await inflight.catch(() => undefined)
      await invoke('comp:exportCancel', jobId).catch(() => undefined)
    }
  }
}
