// Preview playback engine. While playing, a requestAnimationFrame loop advances a master clock (the AudioContext
// clock when it runs, else performance.now()), evaluates the composition, keeps one media element per visible/audible
// clip in sync (seeking when it drifts by more than a frame), sets live gains and draws the frame. While paused it
// redraws on every state change and whenever an element finished seeking, so scrubbing shows exact frames.
import { valueAt } from '@shared/comp/animate'
import { audioPlan, duckGainAt, duckingEnvelope, type AudioPart, type DuckingEnvelope } from '@shared/comp/audio'
import { evaluate, type ImageLayer, type VideoLayer } from '@shared/comp/evaluate'
import { clipEnd, compositionDuration, frameMs, isMediaClip, quantize } from '@shared/comp/timing'
import type { Clip, Composition, MediaAsset, Ms } from '@shared/comp/types'
import { drawFrame, type DrawableSource, type FrameSources } from './compositor'
import { media } from './media'
import { useEditor } from './store'

const PRELOAD_MS = 1000
/** media elements of clips farther than this from the playhead are released */
const KEEP_BEHIND_MS = 5000
const KEEP_AHEAD_MS = 10000
/** after starting/seeking an element while playing, give it this long before correcting drift */
const DRIFT_GRACE_MS = 300
const MIN_RATE = 0.0625
const MAX_RATE = 16

interface CompIndex {
  clips: Map<string, Clip>
  mediaClips: Clip[]
  parts: Map<string, AudioPart>
  env: DuckingEnvelope
  imagePaths: Set<string>
  duration: Ms
}

const indexCache = new WeakMap<Composition, CompIndex>()

function indexFor(comp: Composition): CompIndex {
  let ix = indexCache.get(comp)
  if (ix) return ix
  const clips = new Map<string, Clip>()
  const mediaClips: Clip[] = []
  const imagePaths = new Set<string>()
  for (const tr of comp.tracks) {
    for (const c of tr.clips) {
      clips.set(c.id, c)
      if (isMediaClip(c)) mediaClips.push(c)
      if (c.type === 'image') { const a = comp.assets[c.assetId]; if (a) imagePaths.add(a.path) }
    }
  }
  if (comp.background.kind === 'image' && comp.background.imagePath) imagePaths.add(comp.background.imagePath)
  const parts = new Map<string, AudioPart>()
  for (const p of audioPlan(comp)) parts.set(p.clipId, p)
  ix = { clips, mediaClips, parts, env: duckingEnvelope(comp), imagePaths, duration: compositionDuration(comp) }
  indexCache.set(comp, ix)
  return ix
}

function gainAt(part: AudioPart, env: DuckingEnvelope, t: Ms): number {
  let g = valueAt(part.gain, t)
  const rel = t - part.timelineStart
  const rem = part.timelineStart + part.duration - t
  if (part.fadeInMs > 0 && rel < part.fadeInMs) g *= Math.max(0, rel / part.fadeInMs)
  if (part.fadeOutMs > 0 && rem < part.fadeOutMs) g *= Math.max(0, rem / part.fadeOutMs)
  if (part.role === 'music') g *= duckGainAt(env, t)
  return Math.max(0, g)
}

class PreviewEngine {
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private scale = 1
  private raf = 0
  private drawRaf = 0
  private clockT0 = 0
  private clockPerf = 0
  private clockAudio = -1
  /** last playhead value written by the engine (to tell external seeks apart) */
  private lastWritten = -1
  private started = new Map<string, number>()
  private active = new Set<string>()
  private lastRetain = 0
  private comp: Composition = useEditor.getState().comp

  private readonly sources: FrameSources = {
    layer: (l: VideoLayer | ImageLayer): DrawableSource | null => {
      if (l.kind === 'video') {
        const el = media.peekVideo(l.clipId)
        if (!el || el.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || el.videoWidth === 0) return null
        return { source: el, width: el.videoWidth, height: el.videoHeight }
      }
      const asset = this.comp.assets[l.assetId]
      const img = asset ? media.image(asset.path) : null
      return img ? { source: img, width: img.naturalWidth, height: img.naturalHeight } : null
    },
    backgroundImage: (path: string): DrawableSource | null => {
      const img = media.image(path)
      return img ? { source: img, width: img.naturalWidth, height: img.naturalHeight } : null
    }
  }

  /** Attach the viewer canvas. Returns the detach function. */
  attach(canvas: HTMLCanvasElement): () => void {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false })
    const offMedia = media.onChange(() => { if (!this.isPlaying()) this.requestDraw() })
    const st = useEditor.getState()
    media.setMasterVolume(st.previewMuted ? 0 : st.previewVolume)
    const offStore = useEditor.subscribe((s, prev) => {
      if (s.previewVolume !== prev.previewVolume || s.previewMuted !== prev.previewMuted) media.setMasterVolume(s.previewMuted ? 0 : s.previewVolume)
      if (s.playhead !== prev.playhead && s.playhead !== this.lastWritten) this.seek(s.playhead)
      else if (s.comp !== prev.comp) {
        if (this.isPlaying()) this.clampToDuration()
        else this.requestDraw()
      }
    })
    this.requestDraw()
    return () => {
      this.pause()
      offMedia()
      offStore()
      cancelAnimationFrame(this.drawRaf)
      this.drawRaf = 0
      this.canvas = null
      this.ctx = null
    }
  }

  /** Size the canvas backing store (device px); the composition is drawn to fill it. */
  setCanvasSize(width: number, height: number): void {
    const c = this.canvas
    if (!c) return
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
    this.scale = w / Math.max(1, useEditor.getState().comp.width)
    this.render(useEditor.getState().playhead)
  }

  isPlaying(): boolean { return useEditor.getState().playing }

  /** Current composition time. */
  time(): Ms {
    if (!this.isPlaying()) return useEditor.getState().playhead
    const ctx = media.audioContext()
    if (this.clockAudio >= 0 && ctx.state === 'running') return this.clockT0 + (ctx.currentTime - this.clockAudio) * 1000
    return this.clockT0 + (performance.now() - this.clockPerf)
  }

  private startClock(t: Ms): void {
    const ctx = media.audioContext()
    this.clockT0 = t
    this.clockPerf = performance.now()
    this.clockAudio = ctx.state === 'running' ? ctx.currentTime : -1
    this.started.clear()
  }

  async play(): Promise<void> {
    if (this.isPlaying()) return
    const st = useEditor.getState()
    const dur = indexFor(st.comp).duration
    if (dur <= 0) return
    await media.resume()
    if (this.isPlaying()) return
    let t = useEditor.getState().playhead
    if (t >= dur - frameMs(st.comp.fps) / 2) t = 0
    this.startClock(t)
    this.write(t)
    useEditor.getState().setPlaying(true)
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.tick)
  }

  pause(): void {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    if (!this.isPlaying()) return
    const t = this.time()
    useEditor.getState().setPlaying(false)
    media.pauseAllExcept(new Set())
    this.write(quantize(this.comp.fps, Math.min(t, indexFor(this.comp).duration)))
    this.requestDraw()
  }

  toggle(): void {
    if (this.isPlaying()) this.pause()
    else void this.play()
  }

  /** Move the playhead (keeps playing when playing). */
  seek(t: Ms): void {
    const dur = indexFor(useEditor.getState().comp).duration
    const target = Math.min(Math.max(0, t), dur)
    this.write(target)
    if (this.isPlaying()) {
      this.startClock(target)
      this.render(target)
    } else {
      this.requestDraw()
    }
  }

  /** Pause and move by whole frames. */
  step(frames: number): void {
    this.pause()
    const comp = useEditor.getState().comp
    this.seek(quantize(comp.fps, useEditor.getState().playhead) + frames * frameMs(comp.fps))
  }

  /** Redraw at the playhead on the next animation frame (paused state). */
  requestDraw(): void {
    if (this.drawRaf || this.isPlaying()) return
    this.drawRaf = requestAnimationFrame(() => {
      this.drawRaf = 0
      this.render(useEditor.getState().playhead)
    })
  }

  private write(t: Ms): void {
    this.lastWritten = t
    useEditor.getState().setPlayhead(t)
  }

  private clampToDuration(): void {
    const dur = indexFor(useEditor.getState().comp).duration
    if (this.time() > dur) this.seek(dur)
  }

  private tick = (): void => {
    this.raf = 0
    const st = useEditor.getState()
    if (!st.playing) return
    const dur = indexFor(st.comp).duration
    let t = this.time()
    if (t >= dur) {
      if (st.loop && dur > 0) {
        t = 0
        this.startClock(0)
      } else {
        useEditor.getState().setPlaying(false)
        media.pauseAllExcept(new Set())
        this.write(dur)
        this.render(dur)
        return
      }
    }
    this.write(t)
    this.render(t)
    this.raf = requestAnimationFrame(this.tick)
  }

  /* ---------------------------------------------------------------- per frame */

  private render(t: Ms): void {
    const comp = useEditor.getState().comp
    this.comp = comp
    const frame = evaluate(comp, t, { soloAware: true })
    this.syncMedia(comp, frame.layers, t)
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return
    this.scale = canvas.width / Math.max(1, comp.width)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    drawFrame(ctx, frame, this.sources, { scale: this.scale })
  }

  private syncMedia(comp: Composition, layers: readonly { kind: string; clipId: string }[], t: Ms): void {
    const ix = indexFor(comp)
    const playing = this.isPlaying()
    const active = this.active
    active.clear()
    for (const l of layers) {
      if (l.kind !== 'video') continue
      const clip = ix.clips.get(l.clipId)
      if (!clip || clip.type !== 'video') continue
      const asset = comp.assets[clip.assetId]
      if (!asset) continue
      const entry = media.video(clip.id, asset.path)
      this.syncElement(entry.el, clip, asset, t, playing)
      active.add(clip.id)
    }
    for (const part of ix.parts.values()) {
      if (t < part.timelineStart || t >= part.timelineStart + part.duration) continue
      const clip = ix.clips.get(part.clipId)
      if (!clip || !isMediaClip(clip)) continue
      const asset = comp.assets[clip.assetId]
      if (!asset) continue
      if (!active.has(clip.id)) {
        const entry = clip.type === 'video' ? media.video(clip.id, asset.path) : media.audio(clip.id, asset.path)
        this.syncElement(entry.el, clip, asset, t, playing)
        active.add(clip.id)
      }
      media.setGain(clip.id, gainAt(part, ix.env, t))
    }
    for (const id of active) if (!ix.parts.has(id)) media.setGain(id, 0)
    // warm up clips starting within the next second so they can start without a stall
    for (const c of ix.mediaClips) {
      if (!isMediaClip(c) || active.has(c.id) || c.start <= t || c.start > t + PRELOAD_MS) continue
      const asset = comp.assets[c.assetId]
      if (!asset) continue
      const visual = c.type === 'video'
      const entry = visual ? media.video(c.id, asset.path) : media.audio(c.id, asset.path)
      if (!entry.el.seeking && Math.abs(entry.el.currentTime * 1000 - c.in) > frameMs(asset.fps || comp.fps)) entry.el.currentTime = c.in / 1000
    }
    media.pauseAllExcept(active)
    const now = performance.now()
    if (!playing || now - this.lastRetain > 500) {
      this.lastRetain = now
      const keep = new Set<string>()
      for (const c of ix.mediaClips) if (clipEnd(c) >= t - KEEP_BEHIND_MS && c.start <= t + KEEP_AHEAD_MS) keep.add(c.id)
      media.retain(keep, ix.imagePaths)
    }
  }

  private syncElement(el: HTMLMediaElement, clip: Clip, asset: MediaAsset, t: Ms, playing: boolean): void {
    if (!isMediaClip(clip)) return
    const srcMs = Math.max(0, Math.min(clip.in + (t - clip.start) * clip.speed, asset.durationMs > 0 ? asset.durationMs : Infinity))
    const rate = Math.min(MAX_RATE, Math.max(MIN_RATE, clip.speed))
    if (el.playbackRate !== rate) { el.defaultPlaybackRate = rate; el.playbackRate = rate }
    const now = performance.now()
    if (playing) {
      if (el.paused) {
        el.currentTime = srcMs / 1000
        el.play().catch(() => undefined)
        this.started.set(clip.id, now)
        return
      }
      const since = now - (this.started.get(clip.id) ?? 0)
      if (el.seeking || since < DRIFT_GRACE_MS) return
      const drift = Math.abs(el.currentTime * 1000 - srcMs)
      if (drift > frameMs(this.comp.fps) * Math.max(1, clip.speed)) {
        el.currentTime = srcMs / 1000
        this.started.set(clip.id, now)
      }
      return
    }
    if (!el.paused) el.pause()
    if (el.seeking) return
    // aim at the middle of the source frame so the frame starting at srcMs is the one shown
    const half = frameMs(asset.fps > 0 ? asset.fps : this.comp.fps) / 2
    const maxS = Number.isFinite(el.duration) && el.duration > 0 ? el.duration - 0.001 : Infinity
    const target = Math.min((srcMs + half) / 1000, maxS)
    if (Math.abs(el.currentTime - target) > 0.0005) el.currentTime = target
  }
}

/** The preview engine of this editor window. */
export const preview = new PreviewEngine()
