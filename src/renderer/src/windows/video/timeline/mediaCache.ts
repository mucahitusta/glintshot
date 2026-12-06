// Waveform peaks (from main, cached per file + bucket count) and filmstrip frames (grabbed by one hidden <video> per
// file, one frame at a time, cached per file + source time) for the timeline clips.
import { invoke } from '../../../lib/api'
import { mediaUrl } from '../media'

type Listener = () => void
const subs = new Map<string, Set<Listener>>()

function notify(path: string): void {
  const set = subs.get(path)
  if (set) for (const fn of set) fn()
}

/** Be told when new peaks or frames of `path` arrive. */
export function onMediaData(path: string, fn: Listener): () => void {
  let set = subs.get(path)
  if (!set) { set = new Set(); subs.set(path, set) }
  set.add(fn)
  return () => { set.delete(fn) }
}

/* ------------------------------------------------------------------ waveform */

const MAX_BUCKETS = 20000
/** one bucket per 40 ms of source */
const BUCKET_MS = 40

export interface Peaks { values: number[]; msPerBucket: number }
const peaks = new Map<string, Peaks | null>()

export const bucketsFor = (durationMs: number): number => Math.max(64, Math.min(MAX_BUCKETS, Math.round(durationMs / BUCKET_MS)))

/** Peaks of a file (null while loading or without audio); the first call starts loading them. */
export function getPeaks(path: string, durationMs: number): Peaks | null {
  const buckets = bucketsFor(durationMs)
  const key = `${path}|${buckets}`
  if (peaks.has(key)) return peaks.get(key) ?? null
  peaks.set(key, null)
  invoke('comp:waveform', path, buckets)
    .then((values) => {
      if (values.length === 0 || values.every((v) => v === 0)) return
      peaks.set(key, { values, msPerBucket: durationMs / values.length })
      notify(path)
    })
    .catch(() => undefined)
  return null
}

/* ------------------------------------------------------------------ filmstrip */

export const FRAME_W = 112
export const FRAME_H = 64
const MAX_FRAMES = 900
const MAX_VIDEOS = 3

const frames = new Map<string, HTMLCanvasElement>()
const timesByPath = new Map<string, number[]>()
const wanted: { path: string; ms: number }[] = []
const wantedKeys = new Set<string>()
const failed = new Set<string>()
let busy = false

interface Grabber { el: HTMLVideoElement; ready: Promise<boolean> }
const grabbers = new Map<string, Grabber>()

function once(el: HTMLMediaElement, event: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      window.clearTimeout(timer)
      el.removeEventListener(event, onOk)
      el.removeEventListener('error', onErr)
      resolve(ok)
    }
    const onOk = (): void => done(true)
    const onErr = (): void => done(false)
    const timer = window.setTimeout(() => done(false), timeoutMs)
    el.addEventListener(event, onOk)
    el.addEventListener('error', onErr)
  })
}

function grabber(path: string): Grabber {
  let g = grabbers.get(path)
  if (g) {
    grabbers.delete(path)
    grabbers.set(path, g)
    return g
  }
  const el = document.createElement('video')
  el.muted = true
  el.preload = 'auto'
  el.crossOrigin = 'anonymous'
  el.src = mediaUrl(path)
  g = { el, ready: once(el, 'loadeddata', 10000) }
  grabbers.set(path, g)
  while (grabbers.size > MAX_VIDEOS) {
    const [oldPath, old] = grabbers.entries().next().value as [string, Grabber]
    grabbers.delete(oldPath)
    old.el.removeAttribute('src')
    old.el.load()
  }
  return g
}

const frameKey = (path: string, ms: number): string => `${path}|${ms}`

function store(path: string, ms: number, canvas: HTMLCanvasElement): void {
  frames.set(frameKey(path, ms), canvas)
  const list = timesByPath.get(path) ?? []
  list.push(ms)
  list.sort((a, b) => a - b)
  timesByPath.set(path, list)
  while (frames.size > MAX_FRAMES) {
    const oldest = frames.keys().next().value as string
    frames.delete(oldest)
    const cut = oldest.lastIndexOf('|')
    const p = oldest.slice(0, cut)
    const t = Number(oldest.slice(cut + 1))
    const l = timesByPath.get(p)
    if (l) timesByPath.set(p, l.filter((x) => x !== t))
  }
}

async function grabOne(path: string, ms: number): Promise<void> {
  const g = grabber(path)
  if (!(await g.ready)) { failed.add(path); return }
  const v = g.el
  const target = Math.max(0, ms / 1000)
  if (Math.abs(v.currentTime - target) > 0.001) {
    v.currentTime = target
    if (!(await once(v, 'seeked', 4000))) return
  }
  if (v.videoWidth === 0) return
  const c = document.createElement('canvas')
  c.width = FRAME_W
  c.height = FRAME_H
  const ctx = c.getContext('2d')
  if (!ctx) return
  const k = Math.max(FRAME_W / v.videoWidth, FRAME_H / v.videoHeight)
  const w = v.videoWidth * k
  const h = v.videoHeight * k
  ctx.drawImage(v, (FRAME_W - w) / 2, (FRAME_H - h) / 2, w, h)
  store(path, ms, c)
  notify(path)
}

async function pump(): Promise<void> {
  if (busy) return
  busy = true
  try {
    while (wanted.length) {
      // newest requests first: they belong to what is on screen now
      const job = wanted.pop()
      if (!job) break
      wantedKeys.delete(frameKey(job.path, job.ms))
      if (failed.has(job.path) || frames.has(frameKey(job.path, job.ms))) continue
      try { await grabOne(job.path, job.ms) } catch { failed.add(job.path) }
    }
  } finally {
    busy = false
  }
}

/** Queue a frame of `path` at source time `ms` (a quantized value; see frameLevel). */
export function requestFrame(path: string, ms: number): void {
  const key = frameKey(path, ms)
  if (frames.has(key) || wantedKeys.has(key) || failed.has(path)) return
  wantedKeys.add(key)
  wanted.push({ path, ms })
  if (wanted.length > 240) {
    const dropped = wanted.splice(0, wanted.length - 240)
    for (const d of dropped) wantedKeys.delete(frameKey(d.path, d.ms))
  }
  void pump()
}

/** The exact frame when cached, else the cached frame of the same file closest in time (or null). */
export function nearestFrame(path: string, ms: number): { canvas: HTMLCanvasElement; exact: boolean } | null {
  const exact = frames.get(frameKey(path, ms))
  if (exact) return { canvas: exact, exact: true }
  const list = timesByPath.get(path)
  if (!list || list.length === 0) return null
  let best = list[0]
  for (const t of list) if (Math.abs(t - ms) < Math.abs(best - ms)) best = t
  const c = frames.get(frameKey(path, best))
  return c ? { canvas: c, exact: false } : null
}

/** Quantization step (ms of source) for tiles covering `tileSourceMs` each: 250 ms * 2^n. */
export function frameLevel(tileSourceMs: number): number {
  const n = Math.max(0, Math.ceil(Math.log2(Math.max(1, tileSourceMs / 250))))
  return 250 * 2 ** n
}
