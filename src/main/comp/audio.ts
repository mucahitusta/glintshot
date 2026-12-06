// Audio helpers for the editor: waveform peaks and PCM extraction (both decoded with ffmpeg through a pipe).
import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { ffmpegPath } from '../ffmpeg'
import { pathKey } from './access'

const WAVE_RATE = 8000
/** Samples per intermediate block (10 ms at 8 kHz); blocks are re-bucketed at the end. */
const BLOCK = 80
const MAX_BUCKETS = 20000
const CACHE_MAX = 64

const cache = new Map<string, number[]>()
const inflight = new Map<string, Promise<number[]>>()

/** Decode to 8 kHz mono s16le and return the max |sample| of each 10 ms block (0..1). Empty when there is no audio. */
function blockPeaks(path: string): Promise<number[]> {
  return new Promise((resolve) => {
    const child = spawn(ffmpegPath(), [
      '-hide_banner', '-nostats', '-nostdin', '-loglevel', 'error', '-i', path,
      '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(WAVE_RATE), '-f', 's16le', 'pipe:1'
    ], { windowsHide: true })
    const peaks: number[] = []
    let cur = 0
    let n = 0
    let carry: Buffer | null = null
    child.stdout.on('data', (d: Buffer) => {
      const buf = carry ? Buffer.concat([carry, d]) : d
      const usable = buf.length - (buf.length % 2)
      for (let i = 0; i < usable; i += 2) {
        const v = Math.abs(buf.readInt16LE(i))
        if (v > cur) cur = v
        if (++n === BLOCK) { peaks.push(cur / 32768); cur = 0; n = 0 }
      }
      carry = usable < buf.length ? buf.subarray(usable) : null
    })
    child.stderr.on('data', () => { /* drained; no audio stream is reported here */ })
    child.on('error', () => resolve([]))
    child.on('close', () => {
      if (n > 0) peaks.push(cur / 32768)
      resolve(peaks)
    })
  })
}

function rebucket(blocks: number[], buckets: number): number[] {
  const out = new Array<number>(buckets).fill(0)
  if (blocks.length === 0) return out
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor((b * blocks.length) / buckets)
    const to = Math.max(from + 1, Math.floor(((b + 1) * blocks.length) / buckets))
    let m = 0
    for (let i = from; i < to && i < blocks.length; i++) if (blocks[i] > m) m = blocks[i]
    out[b] = Math.min(1, m)
  }
  return out
}

/** Peak levels (0..1, absolute: 1 = full scale) of a file's first audio stream in `buckets` equal slices. Cached. */
export async function waveform(path: string, buckets: number): Promise<number[]> {
  const n = Math.max(1, Math.min(MAX_BUCKETS, Math.round(Number.isFinite(buckets) ? buckets : 1)))
  let mtime: number
  try { mtime = statSync(path).mtimeMs } catch { return new Array<number>(n).fill(0) }
  const fileKey = `${pathKey(path)}|${mtime}`
  const key = `${fileKey}|${n}`
  const hit = cache.get(key)
  if (hit) return hit
  let blocks = inflight.get(fileKey)
  if (!blocks) {
    blocks = blockPeaks(path).finally(() => inflight.delete(fileKey))
    inflight.set(fileKey, blocks)
  }
  const result = rebucket(await blocks, n)
  cache.set(key, result)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
  return result
}

/** 16 kHz mono float32 PCM of [startMs, startMs + durationMs) of a file's audio. Empty when there is no audio. */
export function extractAudio(path: string, startMs: number, durationMs: number): Promise<ArrayBuffer> {
  const start = Math.max(0, Number.isFinite(startMs) ? startMs : 0) / 1000
  const dur = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0) / 1000
  return new Promise((resolve, reject) => {
    if (dur <= 0) return resolve(new ArrayBuffer(0))
    const child = spawn(ffmpegPath(), [
      '-hide_banner', '-nostats', '-nostdin', '-loglevel', 'error', '-ss', start.toFixed(3), '-t', dur.toFixed(3), '-i', path,
      '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'
    ], { windowsHide: true })
    const chunks: Buffer[] = []
    let err = ''
    child.stdout.on('data', (d: Buffer) => chunks.push(d))
    child.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000) })
    child.on('error', reject)
    child.on('close', (code) => {
      const buf = Buffer.concat(chunks)
      if (code !== 0 && buf.length === 0) {
        // no audio stream -> empty PCM; anything else is a real error
        if (/matches no streams|does not contain any stream/i.test(err)) return resolve(new ArrayBuffer(0))
        return reject(new Error(err.trim().split('\n').pop() || `ffmpeg exited ${code}`))
      }
      const len = buf.length - (buf.length % 4)
      resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + len) as ArrayBuffer)
    })
  })
}
