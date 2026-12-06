// Time math over clips and tracks: ends, source mapping, transition neighbours, snapping and frames.
import type { Clip, Composition, Ms, Track } from './types'

/** Two times closer than this are treated as equal (adjacent clips). */
export const TIME_EPS = 0.5

/** Timeline end of a clip. */
export const clipEnd = (c: Clip): Ms => c.start + c.duration

/** True for clips that read from a time-based source (video/audio). */
export const isMediaClip = (c: Clip): c is Extract<Clip, { type: 'video' | 'audio' }> => c.type === 'video' || c.type === 'audio'

/** Source time played at timeline time `t` (in + (t - start) * speed); `t` itself for non-media clips. */
export function sourceTimeAt(clip: Clip, t: Ms): Ms {
  return isMediaClip(clip) ? clip.in + (t - clip.start) * clip.speed : t - clip.start
}

/** Length of the source range a clip consumes (duration * speed for media, duration otherwise). */
export function sourceSpan(clip: Clip): Ms {
  return isMediaClip(clip) ? clip.duration * clip.speed : clip.duration
}

/** End of the last clip on any track (0 when empty). */
export function compositionDuration(comp: Composition): Ms {
  let end = 0
  for (const tr of comp.tracks) for (const c of tr.clips) end = Math.max(end, clipEnd(c))
  return end
}

/** Clips of a track active at `t` (start <= t < end), in start order. */
export function clipsAt(track: Track, t: Ms): Clip[] {
  return track.clips.filter((c) => t >= c.start && t < clipEnd(c))
}

/** Find a clip and its track. */
export function findClip(comp: Composition, clipId: string): { clip: Clip; track: Track } | null {
  for (const track of comp.tracks) {
    const clip = track.clips.find((c) => c.id === clipId)
    if (clip) return { clip, track }
  }
  return null
}

/** The earlier clip on the same track that `clip` overlaps (a cross transition partner), if any. */
export function overlappedPrev(track: Track, clip: Clip): Clip | null {
  let best: Clip | null = null
  for (const o of track.clips) {
    if (o.id === clip.id || o.start >= clip.start - TIME_EPS) continue
    if (clipEnd(o) > clip.start + TIME_EPS && (!best || clipEnd(o) > clipEnd(best))) best = o
  }
  return best
}

/** The earlier clip on the same track that ends at or after `clip.start` (adjacent or overlapping). */
export function prevNeighbour(track: Track, clip: Clip): Clip | null {
  let best: Clip | null = null
  for (const o of track.clips) {
    if (o.id === clip.id || o.start >= clip.start - TIME_EPS) continue
    if (clipEnd(o) >= clip.start - TIME_EPS && (!best || clipEnd(o) > clipEnd(best))) best = o
  }
  return best
}

/** The later clip on the same track that starts inside `clip` and carries a transitionIn (cross transition). */
export function crossNext(track: Track, clip: Clip): Clip | null {
  for (const o of track.clips) {
    if (o.id === clip.id || !o.transitionIn) continue
    if (o.start > clip.start + TIME_EPS && o.start < clipEnd(clip) - TIME_EPS) return o
  }
  return null
}

/** Nearest snap target to `t` within `thresholdMs` among clip edges, markers, 0 and the playhead. */
export function snapTime(
  comp: Composition, t: Ms, thresholdMs: number, opts: { exclude?: readonly string[]; playhead?: Ms } = {}
): { t: Ms; target: Ms | null } {
  const exclude = new Set(opts.exclude ?? [])
  const targets: Ms[] = [0]
  if (opts.playhead !== undefined) targets.push(opts.playhead)
  for (const m of comp.markers) targets.push(m.t)
  for (const tr of comp.tracks) for (const c of tr.clips) if (!exclude.has(c.id)) targets.push(c.start, clipEnd(c))
  let best: Ms | null = null
  let bestD = thresholdMs
  for (const x of targets) {
    const d = Math.abs(x - t)
    if (d <= bestD) { best = x; bestD = d }
  }
  return best === null ? { t, target: null } : { t: best, target: best }
}

/** Duration of one frame in ms. */
export const frameMs = (fps: number): Ms => 1000 / (Number.isFinite(fps) && fps > 0 ? fps : 30)

/** Composition time of frame `frameIndex`. */
export const frameTime = (fps: number, frameIndex: number): Ms => frameIndex * frameMs(fps)

/** Round `t` to the nearest frame boundary. */
export const quantize = (fps: number, t: Ms): Ms => Math.round(t / frameMs(fps)) * frameMs(fps)
