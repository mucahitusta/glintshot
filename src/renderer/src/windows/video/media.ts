// Loaded media for the preview: one <video>/<audio> element per CLIP (so two clips of the same file can show
// different moments at once), one <img> per image asset, and a WebAudio graph per audible element
// (MediaElementSource -> clip GainNode -> master GainNode -> destination) so gains above 1, mute/solo, ducking and
// volume keyframes apply live.
//
// Elements are first loaded with crossOrigin="anonymous" (needed for WebAudio and untainted canvases). When the
// media server does not answer with CORS headers the load fails, and the element is reloaded without it: it then
// plays through its own `volume` (0..1) instead of the gain graph.

export const mediaUrl = (absPath: string): string => `glint-media://file/${encodeURIComponent(absPath)}`

type Listener = () => void

export interface MediaEntry<E extends HTMLMediaElement> {
  el: E
  clipId: string
  path: string
  /** WebAudio gain of this element; null when the element plays without the graph (tainted or not audible) */
  gain: GainNode | null
  /** true when the element had to be loaded without CORS (no WebAudio, canvas tainted) */
  tainted: boolean
  /** last gain set through setGain */
  lastGain: number
}

class MediaRegistry {
  private videos = new Map<string, MediaEntry<HTMLVideoElement>>()
  private audios = new Map<string, MediaEntry<HTMLAudioElement>>()
  private images = new Map<string, HTMLImageElement>()
  private listeners = new Set<Listener>()
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private masterLevel = 1

  /** Called when any element got new data to show (loaded, seeked, image decoded). */
  onChange(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private emit = (): void => { for (const fn of this.listeners) fn() }

  /* ---------------------------------------------------------------- audio graph */

  /** The shared AudioContext (created lazily). */
  audioContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.master = this.ctx.createGain()
      this.master.connect(this.ctx.destination)
    }
    return this.ctx
  }

  /** Resume the context (must follow a user gesture the first time). */
  async resume(): Promise<void> {
    const ctx = this.audioContext()
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
  }

  /** Preview output volume (0..1, mute = 0). */
  setMasterVolume(v: number): void {
    this.audioContext()
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02)
    this.masterLevel = v
    for (const e of this.videos.values()) if (e.tainted) e.el.volume = Math.min(1, e.lastGain * v)
    for (const e of this.audios.values()) if (e.tainted) e.el.volume = Math.min(1, e.lastGain * v)
  }

  private connect(entry: MediaEntry<HTMLMediaElement>): void {
    if (entry.gain || entry.tainted) return
    const ctx = this.audioContext()
    try {
      const src = ctx.createMediaElementSource(entry.el)
      const g = ctx.createGain()
      g.gain.value = 0
      src.connect(g)
      if (this.master) g.connect(this.master)
      entry.gain = g
    } catch {
      entry.tainted = true
    }
  }

  /** Set the live gain (linear, may exceed 1) of the element playing `clipId`. */
  setGain(clipId: string, gain: number): void {
    const e: MediaEntry<HTMLMediaElement> | undefined = this.videos.get(clipId) ?? this.audios.get(clipId)
    if (!e || Math.abs(e.lastGain - gain) < 1e-4) return
    if (e.tainted) {
      e.lastGain = gain
      e.el.volume = Math.max(0, Math.min(1, gain * this.masterLevel))
      return
    }
    // only route through WebAudio once the CORS load is known to have worked (a tainted source would be silent)
    if (!e.gain) {
      if (e.el.readyState < HTMLMediaElement.HAVE_METADATA) { e.el.volume = 0; return }
      e.el.volume = 1
      this.connect(e)
    }
    e.lastGain = gain
    if (e.gain && this.ctx) e.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.012)
  }

  /* ---------------------------------------------------------------- elements */

  private load<E extends HTMLMediaElement>(el: E, path: string, entry: MediaEntry<E>): void {
    el.preload = 'auto'
    el.crossOrigin = 'anonymous'
    const onError = (): void => {
      if (entry.tainted || !el.crossOrigin) return
      // the server does not allow CORS: play the element directly
      entry.tainted = true
      el.removeAttribute('crossorigin')
      el.src = mediaUrl(path)
      el.load()
    }
    el.addEventListener('error', onError, { once: true })
    el.addEventListener('loadeddata', this.emit)
    el.addEventListener('seeked', this.emit)
    el.addEventListener('canplay', this.emit)
    el.src = mediaUrl(path)
  }

  /** The <video> playing `clipId` (created on first use). */
  video(clipId: string, path: string): MediaEntry<HTMLVideoElement> {
    const cur = this.videos.get(clipId)
    if (cur && cur.path === path) return cur
    if (cur) this.dispose(cur)
    const el = document.createElement('video')
    el.muted = false
    el.playsInline = true
    el.disablePictureInPicture = true
    const entry: MediaEntry<HTMLVideoElement> = { el, clipId, path, gain: null, tainted: false, lastGain: -1 }
    this.load(el, path, entry)
    this.videos.set(clipId, entry)
    return entry
  }

  /** The <audio> playing `clipId` (created on first use). */
  audio(clipId: string, path: string): MediaEntry<HTMLAudioElement> {
    const cur = this.audios.get(clipId)
    if (cur && cur.path === path) return cur
    if (cur) this.dispose(cur)
    const el = document.createElement('audio')
    const entry: MediaEntry<HTMLAudioElement> = { el, clipId, path, gain: null, tainted: false, lastGain: -1 }
    this.load(el, path, entry)
    this.audios.set(clipId, entry)
    return entry
  }

  /** The element of `clipId` if it exists (video or audio). */
  peek(clipId: string): MediaEntry<HTMLMediaElement> | undefined {
    return this.videos.get(clipId) ?? this.audios.get(clipId)
  }

  peekVideo(clipId: string): HTMLVideoElement | null {
    return this.videos.get(clipId)?.el ?? null
  }

  /** The decoded <img> of an image file (shared by every clip using it). Null until it is ready. */
  image(path: string): HTMLImageElement | null {
    let img = this.images.get(path)
    if (!img) {
      img = new Image()
      img.decoding = 'async'
      const el = img
      el.addEventListener('load', this.emit, { once: true })
      el.addEventListener('error', () => {
        if (el.crossOrigin === null) return
        el.removeAttribute('crossorigin')
        el.src = mediaUrl(path)
      }, { once: true })
      el.crossOrigin = 'anonymous'
      el.src = mediaUrl(path)
      this.images.set(path, el)
    }
    return img.complete && img.naturalWidth > 0 ? img : null
  }

  /** Every clip id that currently owns an element. */
  clipIds(): string[] {
    return [...this.videos.keys(), ...this.audios.keys()]
  }

  /** Pause every element except those in `keep`. */
  pauseAllExcept(keep: ReadonlySet<string>): void {
    for (const [id, e] of this.videos) if (!keep.has(id) && !e.el.paused) e.el.pause()
    for (const [id, e] of this.audios) if (!keep.has(id) && !e.el.paused) e.el.pause()
  }

  /** Release elements of clips that no longer exist and images no longer used. */
  retain(clipIds: ReadonlySet<string>, imagePaths: ReadonlySet<string>): void {
    for (const [id, e] of this.videos) if (!clipIds.has(id)) { this.dispose(e); this.videos.delete(id) }
    for (const [id, e] of this.audios) if (!clipIds.has(id)) { this.dispose(e); this.audios.delete(id) }
    for (const [p, img] of this.images) if (!imagePaths.has(p)) { img.src = ''; this.images.delete(p) }
  }

  private dispose(e: MediaEntry<HTMLMediaElement>): void {
    e.el.pause()
    e.el.removeEventListener('loadeddata', this.emit)
    e.el.removeEventListener('seeked', this.emit)
    e.el.removeEventListener('canplay', this.emit)
    e.gain?.disconnect()
    e.el.removeAttribute('src')
    e.el.load()
  }

  /** Drop everything (window unload). */
  clear(): void {
    this.retain(new Set(), new Set())
  }
}

/** The preview's media registry (one per editor window). */
export const media = new MediaRegistry()
