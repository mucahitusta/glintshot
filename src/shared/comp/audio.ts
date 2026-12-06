// Audio mix plan: every audible piece of the composition with its gain envelope, plus music ducking ranges.
import { mapValues, shiftKeyframes } from './animate'
import { clipEnd, crossNext, overlappedPrev } from './timing'
import type { Animated, Clip, Composition, Ms, Track } from './types'

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export interface AudioPart {
  clipId: string
  trackId: string
  assetId: string
  path: string
  timelineStart: Ms
  /** timeline duration */
  duration: Ms
  sourceIn: Ms
  /** source ms consumed (duration * speed) */
  sourceDuration: Ms
  speed: number
  /** linear gain = clip volume x track volume x master; keyframe t is TIMELINE ms */
  gain: Animated
  /** includes transition overlaps (cross transitions crossfade the audio, solo transitions fade it) */
  fadeInMs: Ms
  fadeOutMs: Ms
  /** music = on a track listed in audio.ducking.musicTrackIds */
  role: 'music' | 'voice'
}

function fadesFor(track: Track, c: Clip, fadeIn: Ms, fadeOut: Ms): { fadeInMs: Ms; fadeOutMs: Ms } {
  let fi = fadeIn
  let fo = fadeOut
  if (c.transitionIn) {
    const prev = overlappedPrev(track, c)
    fi = Math.max(fi, prev ? clipEnd(prev) - c.start : c.transitionIn.durationMs)
  }
  const next = crossNext(track, c)
  if (next) fo = Math.max(fo, clipEnd(c) - next.start)
  else if (c.transitionOut) fo = Math.max(fo, c.transitionOut.durationMs)
  return { fadeInMs: clamp(fi, 0, c.duration), fadeOutMs: clamp(fo, 0, c.duration) }
}

const isSilent = (a: Animated): boolean => a.keyframes.length === 0 ? a.value <= 0 : a.keyframes.every((k) => k.value <= 0)

/** Every audible piece (video clips with audio, audio clips) honoring mute/solo/volume and the master volume. */
export function audioPlan(comp: Composition): AudioPart[] {
  const audible = comp.tracks.filter((t) => t.kind !== 'subtitle')
  const anySolo = audible.some((t) => t.solo)
  const music = new Set(comp.audio.ducking.musicTrackIds)
  const out: AudioPart[] = []
  for (const track of audible) {
    if (track.muted || (anySolo && !track.solo)) continue
    const k = clamp(track.volume, 0, 2) * clamp(comp.audio.masterVolume, 0, 2)
    for (const c of track.clips) {
      if (c.type !== 'video' && c.type !== 'audio') continue
      const asset = comp.assets[c.assetId]
      if (!asset || c.muted || (c.type === 'video' && !asset.hasAudio)) continue
      const gain = mapValues(shiftKeyframes(c.volume, c.start), (v) => clamp(v, 0, 2) * k)
      if (isSilent(gain)) continue
      out.push({
        clipId: c.id, trackId: track.id, assetId: c.assetId, path: asset.path, timelineStart: c.start, duration: c.duration,
        sourceIn: c.in, sourceDuration: c.duration * c.speed, speed: c.speed, gain,
        ...fadesFor(track, c, c.fadeInMs, c.fadeOutMs), role: music.has(track.id) ? 'music' : 'voice'
      })
    }
  }
  return out
}

export interface DuckingEnvelope {
  enabled: boolean
  /** linear music gain at full ducking (10^(amountDb/20)) */
  duckGain: number
  attackMs: Ms
  releaseMs: Ms
  /** merged time ranges where voice plays; music ramps down over attackMs before and back up over releaseMs after */
  ranges: { start: Ms; end: Ms }[]
}

/** Ranges where voice parts play, merged when the gap is shorter than attack + release. */
export function duckingEnvelope(comp: Composition): DuckingEnvelope {
  const d = comp.audio.ducking
  const env: DuckingEnvelope = {
    enabled: d.enabled && d.musicTrackIds.length > 0, duckGain: 10 ** (Math.min(0, d.amountDb) / 20),
    attackMs: Math.max(0, d.attackMs), releaseMs: Math.max(0, d.releaseMs), ranges: []
  }
  if (!env.enabled) return env
  const voice = audioPlan(comp)
    .filter((p) => p.role === 'voice')
    .map((p) => ({ start: p.timelineStart, end: p.timelineStart + p.duration }))
    .sort((a, b) => a.start - b.start)
  const ranges: { start: Ms; end: Ms }[] = []
  for (const r of voice) {
    const last = ranges[ranges.length - 1]
    if (last && r.start - last.end < env.attackMs + env.releaseMs) last.end = Math.max(last.end, r.end)
    else ranges.push({ ...r })
  }
  return { ...env, ranges }
}

/** Linear music gain factor of the ducking envelope at timeline time `t` (1 = not ducked). */
export function duckGainAt(env: DuckingEnvelope, t: Ms): number {
  if (!env.enabled) return 1
  let depth = 0
  for (const r of env.ranges) {
    if (t >= r.start && t <= r.end) return env.duckGain
    if (t < r.start && env.attackMs > 0 && t >= r.start - env.attackMs) depth = Math.max(depth, 1 - (r.start - t) / env.attackMs)
    if (t > r.end && env.releaseMs > 0 && t <= r.end + env.releaseMs) depth = Math.max(depth, 1 - (t - r.end) / env.releaseMs)
  }
  return 1 + (env.duckGain - 1) * depth
}
