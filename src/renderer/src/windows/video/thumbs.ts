// Poster thumbnails for video assets: one frame grabbed by an offscreen <video>, generated one at a time and cached
// per file for the window's lifetime.
import { mediaUrl } from './media'

export const THUMB_W = 192
export const THUMB_H = 108

const cache = new Map<string, Promise<HTMLCanvasElement | null>>()
let queue: Promise<unknown> = Promise.resolve()

function waitFor(el: HTMLMediaElement, event: string, timeoutMs: number): Promise<boolean> {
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

async function grab(path: string, durationMs: number): Promise<HTMLCanvasElement | null> {
  const v = document.createElement('video')
  v.muted = true
  v.preload = 'auto'
  v.crossOrigin = 'anonymous'
  v.src = mediaUrl(path)
  try {
    if (!(await waitFor(v, 'loadeddata', 8000))) return null
    const at = Math.min(1, (durationMs / 1000) * 0.1)
    v.currentTime = at
    if (at > 0 && !(await waitFor(v, 'seeked', 5000))) return null
    const c = document.createElement('canvas')
    c.width = THUMB_W
    c.height = THUMB_H
    const ctx = c.getContext('2d')
    if (!ctx || v.videoWidth === 0) return null
    const k = Math.max(THUMB_W / v.videoWidth, THUMB_H / v.videoHeight)
    const w = v.videoWidth * k
    const h = v.videoHeight * k
    ctx.drawImage(v, (THUMB_W - w) / 2, (THUMB_H - h) / 2, w, h)
    return c
  } finally {
    v.removeAttribute('src')
    v.load()
  }
}

/** A cover-scaled THUMB_W x THUMB_H frame of a video file (null when it cannot be decoded). */
export function videoThumb(path: string, durationMs: number): Promise<HTMLCanvasElement | null> {
  let p = cache.get(path)
  if (!p) {
    p = queue.then(() => grab(path, durationMs), () => grab(path, durationMs))
    queue = p.catch(() => null)
    cache.set(path, p)
  }
  return p
}
