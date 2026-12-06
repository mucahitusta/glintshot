// Filmstrip and waveform canvases of a clip. Only the part of the clip inside the viewport is drawn (the canvas is
// positioned over that slice), redrawn on scroll, zoom and when frames / peaks arrive.
import { memo, useEffect, useRef } from 'react'
import { valueAt } from '@shared/comp/animate'
import type { AudioClip, MediaAsset, VideoClip } from '@shared/comp/types'
import { HEAD_W, msToPx, pxToMs } from './geometry'
import { FRAME_H, FRAME_W, frameLevel, getPeaks, nearestFrame, onMediaData, requestFrame } from './mediaCache'
import { onView, view } from './view'

const MARGIN = 200
const MAX_CANVAS = 8192

interface Props {
  clip: VideoClip | AudioClip
  asset: MediaAsset
  zoom: number
  kind: 'film' | 'wave'
  className: string
}

function drawFilm(ctx: CanvasRenderingContext2D, p: Props, x0: number, x1: number, h: number): void {
  const { clip, asset, zoom } = p
  const aspect = asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9
  const tileW = Math.max(16, Math.round(h * aspect))
  const tileSrc = pxToMs(tileW, zoom) * clip.speed
  const level = frameLevel(tileSrc)
  const maxSrc = asset.durationMs > 0 ? asset.durationMs - 1 : Infinity
  ctx.imageSmoothingQuality = 'medium'
  for (let k = Math.floor(x0 / tileW); k * tileW < x1; k++) {
    const x = k * tileW
    const src = Math.min(maxSrc, clip.in + pxToMs(x + tileW / 2, zoom) * clip.speed)
    const q = Math.min(Math.round(src / level) * level, Number.isFinite(maxSrc) ? Math.floor(maxSrc / level) * level : Infinity)
    const f = nearestFrame(asset.path, q)
    if (!f || !f.exact) requestFrame(asset.path, q)
    if (f) {
      const k2 = Math.max(tileW / FRAME_W, h / FRAME_H)
      const sw = tileW / k2
      const sh = h / k2
      ctx.drawImage(f.canvas, (FRAME_W - sw) / 2, (FRAME_H - sh) / 2, sw, sh, x, 0, tileW, h)
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
    ctx.fillRect(x + tileW - 1, 0, 1, h)
  }
}

function drawWave(ctx: CanvasRenderingContext2D, p: Props, x0: number, x1: number, h: number): void {
  const { clip, asset, zoom } = p
  const pk = getPeaks(asset.path, asset.durationMs)
  const mid = h / 2
  ctx.fillStyle = clip.muted ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.62)'
  if (!pk) {
    ctx.fillRect(x0, mid - 0.5, x1 - x0, 1)
    return
  }
  const dur = clip.duration
  const msPerPx = pxToMs(1, zoom)
  const animated = clip.volume.keyframes.length > 0
  const constVol = clip.volume.value
  for (let x = Math.floor(x0); x < x1; x++) {
    const rel = pxToMs(x, zoom)
    if (rel >= dur) break
    const s0 = clip.in + rel * clip.speed
    const s1 = s0 + msPerPx * clip.speed
    const b0 = Math.floor(s0 / pk.msPerBucket)
    const b1 = Math.max(b0 + 1, Math.ceil(s1 / pk.msPerBucket))
    let m = 0
    for (let b = b0; b < b1 && b < pk.values.length; b++) if (pk.values[b] > m) m = pk.values[b]
    let g = animated ? valueAt(clip.volume, rel) : constVol
    if (clip.fadeInMs > 0 && rel < clip.fadeInMs) g *= rel / clip.fadeInMs
    if (clip.fadeOutMs > 0 && dur - rel < clip.fadeOutMs) g *= (dur - rel) / clip.fadeOutMs
    const a = Math.min(1, m * g) * (mid - 1)
    ctx.fillRect(x, mid - a - 0.5, 1, a * 2 + 1)
  }
}

export const MediaCanvas = memo(function MediaCanvas(props: Props): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const propsRef = useRef(props)
  useEffect(() => { propsRef.current = props })

  const { clip, asset, zoom, kind } = props
  useEffect(() => {
    let raf = 0
    const paint = (): void => {
      raf = 0
      const c = ref.current
      if (!c) return
      const p = propsRef.current
      const left = msToPx(p.clip.start, p.zoom)
      const width = msToPx(p.clip.duration, p.zoom)
      const visL = view.scrollLeft - MARGIN
      const visR = view.scrollLeft + Math.max(0, view.width - HEAD_W) + MARGIN
      const x0 = Math.max(0, Math.floor(visL - left))
      const x1 = Math.min(width, Math.ceil(visR - left), x0 + MAX_CANVAS)
      if (x1 - x0 < 1) { c.style.display = 'none'; return }
      const h = c.clientHeight || c.parentElement?.clientHeight || 0
      c.style.display = ''
      c.style.left = `${x0}px`
      c.style.width = `${x1 - x0}px`
      if (h <= 0) return
      const dpr = window.devicePixelRatio || 1
      const bw = Math.max(1, Math.round((x1 - x0) * dpr))
      const bh = Math.max(1, Math.round(h * dpr))
      if (c.width !== bw) c.width = bw
      if (c.height !== bh) c.height = bh
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, bw, bh)
      ctx.setTransform(dpr, 0, 0, dpr, -x0 * dpr, 0)
      if (p.kind === 'film') drawFilm(ctx, p, x0, x1, h)
      else drawWave(ctx, p, x0, x1, h)
    }
    const schedule = (): void => { if (!raf) raf = requestAnimationFrame(paint) }
    schedule()
    const offView = onView(schedule)
    const offData = onMediaData(asset.path, schedule)
    return () => { cancelAnimationFrame(raf); offView(); offData() }
  }, [clip, asset, zoom, kind])

  return <canvas ref={ref} className={props.className} aria-hidden="true" />
})
