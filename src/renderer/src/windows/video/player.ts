// Playback engine. Playback follows the OUTPUT timeline: cut parts are skipped and each segment plays at its speed
// through video.playbackRate. Seeks are throttled (a new seek only starts after the previous one finished).
import { create } from 'zustand'
import { clamp, frameMs, segmentIndexAtOutput, segmentLayout } from '@shared/video/timeline'
import { outputDurationMs, outputToSourceTime, sourceToOutputTime } from '@shared/video/filtergraph'
import { useEditor } from './store'

interface PlayerState { outMs: number; playing: boolean; loop: boolean; ready: boolean }

export const usePlayer = create<PlayerState>(() => ({ outMs: 0, playing: false, loop: false, ready: false }))

type DrawFn = () => void

class Player {
  video: HTMLVideoElement | null = null
  /** Source time of the paused playhead (ms). */
  srcMs = 0
  private segIdx = 0
  private seeking = false
  private pending: number | null = null
  private raf = 0
  private drawRaf = 0
  private draws = new Set<DrawFn>()
  private unsub: (() => void) | null = null

  attach(video: HTMLVideoElement): () => void {
    this.video = video
    const onSeeked = (): void => {
      this.seeking = false
      if (this.pending !== null) {
        const p = this.pending
        this.pending = null
        this.startSeek(p)
      } else {
        this.requestDraw()
      }
    }
    const onLoaded = (): void => {
      usePlayer.setState({ ready: true })
      this.seekOut(usePlayer.getState().outMs)
    }
    const onEnded = (): void => { if (usePlayer.getState().playing) this.tick() }
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('loadeddata', onLoaded)
    video.addEventListener('ended', onEnded)
    video.addEventListener('canplay', this.requestDrawBound)
    this.unsub = useEditor.subscribe((s, prev) => {
      if (s.project !== prev.project) this.onProjectChanged()
    })
    if (video.readyState >= 2) onLoaded()
    return () => {
      this.pause()
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('loadeddata', onLoaded)
      video.removeEventListener('ended', onEnded)
      video.removeEventListener('canplay', this.requestDrawBound)
      this.unsub?.()
      this.video = null
      cancelAnimationFrame(this.drawRaf)
      this.drawRaf = 0
      usePlayer.setState({ ready: false, playing: false })
    }
  }

  private requestDrawBound = (): void => this.requestDraw()

  /** Register a paint function; it runs on every requested draw and on every frame while playing. */
  onDraw(fn: DrawFn): () => void {
    this.draws.add(fn)
    return () => { this.draws.delete(fn) }
  }

  requestDraw(): void {
    if (this.drawRaf) return
    this.drawRaf = requestAnimationFrame(() => {
      this.drawRaf = 0
      this.paint()
    })
  }

  private paint(): void {
    for (const fn of this.draws) fn()
  }

  private project() { return useEditor.getState().project }

  total(): number {
    const p = this.project()
    return p ? outputDurationMs(p) : 0
  }

  private startSeek(srcMs: number): void {
    const v = this.video
    const p = this.project()
    if (!v || !p) return
    this.seeking = true
    // aim at the middle of the frame so the frame that starts at srcMs is the one displayed
    const target = srcMs + frameMs(p.fps) * 0.5
    const max = Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.001) : Infinity
    v.currentTime = clamp(target / 1000, 0, max)
  }

  private seekSrc(srcMs: number): void {
    this.srcMs = srcMs
    if (this.seeking) { this.pending = srcMs; return }
    this.startSeek(srcMs)
  }

  /** Move the playhead to an output time (works while playing and while paused). */
  seekOut(outMs: number): void {
    const p = this.project()
    if (!p) return
    const total = outputDurationMs(p)
    const out = clamp(outMs, 0, total)
    const layout = segmentLayout(p)
    this.segIdx = Math.max(0, segmentIndexAtOutput(layout, out))
    usePlayer.setState({ outMs: out })
    const src = outputToSourceTime(p, out)
    this.seekSrc(src)
    if (usePlayer.getState().playing && this.video) this.video.playbackRate = layout[this.segIdx]?.speed ?? 1
    this.requestDraw()
  }

  private applyAudio(): void {
    const p = this.project()
    if (this.video && p) this.video.muted = p.muted || !p.hasAudio
  }

  private onProjectChanged(): void {
    const p = this.project()
    const v = this.video
    if (!p || !v) return
    this.applyAudio()
    const st = usePlayer.getState()
    const src = st.playing ? v.currentTime * 1000 : this.srcMs
    const total = outputDurationMs(p)
    const mapped = sourceToOutputTime(p, src)
    const out = mapped ?? clamp(st.outMs, 0, total)
    const layout = segmentLayout(p)
    this.segIdx = Math.max(0, segmentIndexAtOutput(layout, out))
    usePlayer.setState({ outMs: out })
    if (mapped === null) this.seekSrc(outputToSourceTime(p, out))
    else this.srcMs = src
    if (st.playing) v.playbackRate = layout[this.segIdx]?.speed ?? 1
    this.requestDraw()
  }

  play(): void {
    const v = this.video
    const p = this.project()
    if (!v || !p || usePlayer.getState().playing) return
    const total = outputDurationMs(p)
    let out = usePlayer.getState().outMs
    if (out >= total - 1) out = 0
    this.applyAudio()
    const layout = segmentLayout(p)
    this.segIdx = Math.max(0, segmentIndexAtOutput(layout, out))
    usePlayer.setState({ playing: true, outMs: out })
    this.seekSrc(outputToSourceTime(p, out))
    v.playbackRate = layout[this.segIdx]?.speed ?? 1
    v.play().catch(() => { this.pause() })
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(() => this.tick())
  }

  pause(): void {
    const v = this.video
    cancelAnimationFrame(this.raf)
    this.raf = 0
    if (v && !v.paused) v.pause()
    if (usePlayer.getState().playing) {
      if (v) this.srcMs = v.currentTime * 1000
      usePlayer.setState({ playing: false })
    }
    this.requestDraw()
  }

  toggle(): void {
    if (usePlayer.getState().playing) this.pause()
    else this.play()
  }

  setLoop(loop: boolean): void { usePlayer.setState({ loop }) }

  private tick = (): void => {
    const v = this.video
    const p = this.project()
    const st = usePlayer.getState()
    if (!v || !p || !st.playing) return
    const layout = segmentLayout(p)
    let seg = layout[this.segIdx]
    if (!seg) { this.pause(); return }
    // while a seek is in flight currentTime is the target, not the displayed frame; keep the segment logic anyway
    let src = v.currentTime * 1000
    if (src >= seg.end - 8 * seg.speed || v.ended) {
      const next = layout[this.segIdx + 1]
      if (next) {
        this.segIdx++
        if (Math.abs(next.start - seg.end) > 60 || src < next.start - 60) this.seekSrc(next.start)
        v.playbackRate = next.speed
        seg = next
        src = Math.max(src, next.start)
      } else if (st.loop) {
        this.seekOut(0)
        if (v.paused) v.play().catch(() => { this.pause() })
        this.raf = requestAnimationFrame(this.tick)
        return
      } else {
        const total = outputDurationMs(p)
        this.pause()
        usePlayer.setState({ outMs: total })
        this.srcMs = seg.end
        return
      }
    }
    const out = clamp(seg.outStart + (src - seg.start) / seg.speed, seg.outStart, seg.outEnd)
    this.srcMs = src
    usePlayer.setState({ outMs: out })
    this.paint()
    this.raf = requestAnimationFrame(this.tick)
  }

  /** Source time currently shown (live while playing). */
  currentSrc(): number {
    const v = this.video
    return usePlayer.getState().playing && v ? v.currentTime * 1000 : this.srcMs
  }
}

export const player = new Player()
