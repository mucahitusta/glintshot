import { describe, expect, it } from 'vitest'
import {
  addAsset, addClip, applyCursorAutoZoom, applyTemplate, audioPlan, clipEnd, compositionDuration, constant, copyClips,
  createAudioClip, createComposition, createShapeClip, createTextClip, createVideoClip, cuesFromComposition, cuesFromWords,
  deleteClips, duckGainAt, duckingEnvelope, ease, evaluate, findClip, fromV1, moveClip, newClipIds, parseComposition,
  parseSrt, parseVtt, pasteClips, rippleDelete, serializeComposition, setClipSpeed, setKeyframe, setTransformKeyframe,
  setTransition, snapTime, sourceTimeAt, splitClip, subtitleClipsFromCues, TEXT_TEMPLATES, toSrt, toVtt, trimClipEnd,
  trimClipStart, updateTrack, valueAt
} from '../src/shared/comp'
import type { Clip, Composition, MediaAsset, Track } from '../src/shared/comp'
import type { VideoProject } from '../src/shared/video/project'

const video = (id: string, durationMs = 10_000): MediaAsset => ({
  id, kind: 'video', path: `C:/v/${id}.mp4`, name: `${id}.mp4`, durationMs, width: 1920, height: 1080, fps: 30, hasAudio: true
})
const music: MediaAsset = { id: 'm', kind: 'audio', path: 'C:/v/m.mp3', name: 'm.mp3', durationMs: 60_000, width: 0, height: 0, fps: 0, hasAudio: true }

const track = (c: Composition, kind: Track['kind']): Track => c.tracks.find((t) => t.kind === kind)!
const clips = (c: Composition, kind: Track['kind']): Clip[] => [...track(c, kind).clips].sort((a, b) => a.start - b.start)

function base(): Composition {
  let c = createComposition({ now: 0 })
  c = addAsset(c, video('a'))
  c = addAsset(c, video('b', 6000))
  const vt = track(c, 'video').id
  c = addClip(c, createVideoClip(c.assets.a, 0, vt))
  c = addClip(c, createVideoClip(c.assets.b, 10_000, vt))
  return c
}

describe('animate', () => {
  it('eases between keyframes and holds outside', () => {
    let a = constant(0)
    a = setKeyframe(a, 0, 0, 'linear')
    a = setKeyframe(a, 1000, 100, 'linear')
    expect(valueAt(a, -50)).toBe(0)
    expect(valueAt(a, 500)).toBeCloseTo(50)
    expect(valueAt(a, 5000)).toBe(100)
    a = setKeyframe(a, 0, 0, 'hold')
    expect(valueAt(a, 999)).toBe(0)
  })
  it('every easing starts at 0 and ends at 1', () => {
    for (const e of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'back', 'elastic', 'bounce'] as const) {
      expect(ease(e, 0)).toBeCloseTo(0)
      expect(ease(e, 1)).toBeCloseTo(1)
    }
  })
  it('replaces a keyframe at the same time instead of duplicating it', () => {
    const a = setKeyframe(setKeyframe(constant(1), 200, 1), 200, 2)
    expect(a.keyframes).toHaveLength(1)
    expect(a.keyframes[0].value).toBe(2)
  })
})

describe('ops', () => {
  it('lays clips on the timeline and computes duration', () => {
    const c = base()
    expect(clips(c, 'video').map((x) => [x.start, x.duration])).toEqual([[0, 10_000], [10_000, 6000]])
    expect(compositionDuration(c)).toBe(16_000)
  })
  it('never mutates its input', () => {
    const c = base()
    const snap = JSON.stringify(c)
    splitClip(c, clips(c, 'video')[0].id, 4000)
    rippleDelete(c, clips(c, 'video')[0].id)
    expect(JSON.stringify(c)).toBe(snap)
  })
  it('splits a clip into two that keep the source mapping', () => {
    const c = base()
    const a = clips(c, 'video')[0]
    const s = splitClip(c, a.id, 4000)
    const [l, r] = clips(s, 'video')
    expect([l.start, l.duration, r.start, r.duration]).toEqual([0, 4000, 4000, 6000])
    expect(l.id).not.toBe(r.id)
    expect(sourceTimeAt(r, 4000)).toBe(4000)
  })
  it('ripple delete closes the gap', () => {
    const c = base()
    const r = rippleDelete(c, clips(c, 'video')[0].id)
    expect(clips(r, 'video').map((x) => x.start)).toEqual([0])
    expect(compositionDuration(r)).toBe(6000)
  })
  it('trims within source bounds and moves the source in point', () => {
    const c = base()
    const a = clips(c, 'video')[0]
    const t = trimClipStart(c, a.id, 2000)
    const a2 = findClip(t, a.id)!.clip
    expect([a2.start, a2.duration]).toEqual([2000, 8000])
    expect(sourceTimeAt(a2, 2000)).toBe(2000)
    const e = trimClipEnd(c, clips(c, 'video')[1].id, 99_000)
    expect(clipEnd(findClip(e, clips(c, 'video')[1].id)!.clip)).toBeLessThanOrEqual(16_000)
  })
  it('speed keeps the source span and shifts later clips', () => {
    const c = base()
    const s = setClipSpeed(c, clips(c, 'video')[0].id, 2)
    const [a, b] = clips(s, 'video')
    expect(a.duration).toBe(5000)
    expect(sourceTimeAt(a, 2500)).toBe(5000)
    expect(b.start).toBe(5000)
  })
  it('a cross transition overlaps the clips by its duration', () => {
    const c = base()
    const b = clips(c, 'video')[1]
    const s = setTransition(c, b.id, 'in', { kind: 'crossfade', durationMs: 1000 })
    const [a2, b2] = clips(s, 'video')
    expect(clipEnd(a2) - b2.start).toBe(1000)
    const f = evaluate(s, b2.start + 500)
    expect(f.layers.filter((l) => l.group === 'video')).toHaveLength(2)
    expect(f.layers.find((l) => l.clipId === b.id)!.transition!.progress).toBeCloseTo(0.5)
  })
  it('moving onto an occupied spot snaps to free space; locked tracks are not edited', () => {
    const c = base()
    const [a, b] = clips(c, 'video')
    const m = moveClip(c, b.id, 3000)
    const b2 = findClip(m, b.id)!.clip
    expect(b2.start >= clipEnd(findClip(m, a.id)!.clip) || clipEnd(b2) <= a.start).toBe(true)
    const locked = updateTrack(c, track(c, 'video').id, { locked: true })
    expect(moveClip(locked, b.id, 20_000)).toBe(locked)
  })
  it('copy/paste and delete', () => {
    const c = base()
    const a = clips(c, 'video')[0]
    const p = pasteClips(c, copyClips(c, [a.id]), 20_000)
    const ids = newClipIds(c, p)
    expect(ids).toHaveLength(1)
    expect(findClip(p, ids[0])!.clip.start).toBe(20_000)
    expect(findClip(deleteClips(p, ids), ids[0])).toBeNull()
  })
  it('snaps to clip edges and the playhead', () => {
    const c = base()
    expect(snapTime(c, 10_040, 100).t).toBe(10_000)
    expect(snapTime(c, 7_030, 100, { playhead: 7000 }).t).toBe(7000)
    expect(snapTime(c, 7_500, 100).target).toBeNull()
  })
})

describe('evaluate', () => {
  it('resolves keyframed transforms and stacks layers bottom to top', () => {
    let c = base()
    const ot = track(c, 'overlay').id
    c = addClip(c, createTextClip('Hello', 0, ot))
    c = addClip(c, createShapeClip('rect', 0, ot))
    const a = clips(c, 'video')[0]
    c = setTransformKeyframe(c, a.id, 'x', 0, 0.2)
    c = setTransformKeyframe(c, a.id, 'x', 2000, 0.8)
    const f = evaluate(c, 1000)
    const v = f.layers.find((l) => l.clipId === a.id)!
    expect(v.x).toBeGreaterThan(0.2)
    expect(v.x).toBeLessThan(0.8)
    expect(f.layers[0].clipId).toBe(a.id)
    expect(f.layers.map((l) => l.kind)).toEqual(expect.arrayContaining(['video', 'text', 'shape']))
    if (v.kind === 'video') expect(v.sourceTime).toBe(1000)
  })
  it('hidden tracks render nothing; text fades in', () => {
    let c = base()
    const ot = track(c, 'overlay').id
    const text = createTextClip('Hi', 0, ot)
    c = addClip(c, { ...text, animIn: { kind: 'fade', durationMs: 1000 } })
    const early = evaluate(c, 100).layers.find((l) => l.kind === 'text')!
    const late = evaluate(c, 1500).layers.find((l) => l.kind === 'text')!
    expect(early.opacity).toBeLessThan(late.opacity)
    const h = updateTrack(c, ot, { hidden: true })
    expect(evaluate(h, 1500).layers.some((l) => l.kind === 'text')).toBe(false)
  })
})

describe('audio', () => {
  it('plans voice and music parts with gains and ducks the music', () => {
    let c = base()
    const at = track(c, 'audio').id
    c = addAsset(c, music)
    c = addClip(c, createAudioClip(c.assets.m, 0, at))
    c = { ...c, audio: { ...c.audio, ducking: { ...c.audio.ducking, enabled: true, amountDb: -12, musicTrackIds: [at] } } }
    const plan = audioPlan(c)
    expect(plan.map((p) => p.assetId).sort()).toEqual(['a', 'b', 'm'])
    expect(plan.find((p) => p.assetId === 'm')!.role).toBe('music')
    const env = duckingEnvelope(c)
    expect(duckGainAt(env, 5000)).toBeCloseTo(10 ** (-12 / 20), 2)
    const muted = updateTrack(c, track(c, 'video').id, { muted: true })
    expect(audioPlan(muted).map((p) => p.assetId)).toEqual(['m'])
  })
})

describe('subtitles', () => {
  const srt = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\nworld\r\n\r\n2\r\n00:00:03.000 --> 00:00:04,000\r\nSecond\r\n'
  it('parses SRT tolerantly and round-trips', () => {
    const cues = parseSrt(srt)
    expect(cues).toEqual([{ start: 1000, end: 2500, text: 'Hello\nworld' }, { start: 3000, end: 4000, text: 'Second' }])
    expect(parseSrt(toSrt(cues))).toEqual(cues)
    expect(parseVtt(toVtt(cues))).toEqual(cues)
  })
  it('puts cues on the subtitle track and reads them back', () => {
    const c = subtitleClipsFromCues(base(), parseSrt(srt))
    expect(cuesFromComposition(c)).toEqual(parseSrt(srt))
    expect(evaluate(c, 1200).subtitles[0].text).toBe('Hello\nworld')
  })
  it('groups transcription words into readable cues', () => {
    const words = 'the quick brown fox jumps over the lazy dog and keeps running far away from here today'.split(' ')
      .map((w, i) => ({ text: w, start: i * 300, end: i * 300 + 250 }))
    const cues = cuesFromWords(words, { maxChars: 42 })
    expect(cues.length).toBeGreaterThan(1)
    for (const q of cues) expect(q.text.length).toBeLessThanOrEqual(42)
  })
})

describe('templates, auto zoom, files', () => {
  it('has at least 12 templates that all build clips', () => {
    expect(TEXT_TEMPLATES.length).toBeGreaterThanOrEqual(12)
    const c = base()
    for (const t of TEXT_TEMPLATES) {
      const r = applyTemplate(c, t.id, 1000, track(c, 'overlay').id)
      expect(newClipIds(c, r).length).toBeGreaterThan(0)
    }
  })
  it('auto zoom zooms in while the cursor dwells', () => {
    const samples = [
      ...Array.from({ length: 60 }, (_, i) => ({ t: i * 50, x: 0.2 + (i % 2) * 0.002, y: 0.3 })),
      ...Array.from({ length: 10 }, (_, i) => ({ t: 3000 + i * 30, x: 0.2 + i * 0.07, y: 0.3 + i * 0.05 })),
      ...Array.from({ length: 60 }, (_, i) => ({ t: 3300 + i * 50, x: 0.85, y: 0.75 }))
    ]
    const c = applyCursorAutoZoom(base(), samples, { zoom: 1.8, minHoldMs: 800, maxSpeed: 1.5 })
    expect(c.camera.scale.keyframes.length).toBeGreaterThan(1)
    expect(Math.max(...c.camera.scale.keyframes.map((k) => k.value))).toBeCloseTo(1.8)
    const ts = c.camera.scale.keyframes.map((k) => k.t)
    for (let i = 1; i < ts.length; i++) expect(ts[i] - ts[i - 1]).toBeGreaterThanOrEqual(300)
    expect(evaluate(c, 6000).camera.x).toBeGreaterThan(0.5)
  })
  it('serializes and parses a composition losslessly, rejects junk', () => {
    const c = applyTemplate(base(), TEXT_TEMPLATES[0].id, 0, track(base(), 'overlay').id)
    expect(parseComposition(JSON.parse(serializeComposition(c)))).toEqual(c)
    expect(() => parseComposition({ version: 1 })).toThrow()
    expect(() => parseComposition('nope')).toThrow()
  })
  it('migrates a v1 project', () => {
    const v1: VideoProject = {
      version: 1, sourcePath: 'C:/v/rec.mp4', durationMs: 10_000, width: 1920, height: 1080, fps: 30, hasAudio: true,
      segments: [{ id: 's1', start: 0, end: 4000, speed: 1 }, { id: 's2', start: 6000, end: 10_000, speed: 2 }],
      blurs: [{ id: 'b', start: 1000, end: 2000, rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, strength: 10, kind: 'blur' }],
      zooms: [{ id: 'z', start: 500, end: 3000, rect: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, easeMs: 300 }],
      texts: [{ id: 't', start: 7000, end: 9000, text: 'Hi', x: 0.1, y: 0.1, fontSize: 48, color: '#fff', background: null }],
      fadeInMs: 500, fadeOutMs: 0, muted: false
    }
    const c = fromV1(v1)
    const v = clips(c, 'video')
    expect(v.map((x) => [x.start, x.duration])).toEqual([[0, 4000], [4000, 2000]])
    expect(compositionDuration(c)).toBe(6000)
    expect(c.camera.scale.keyframes.length).toBeGreaterThan(0)
    const all = c.tracks.flatMap((t) => t.clips)
    expect(all.some((x) => x.type === 'region')).toBe(true)
    const text = all.find((x) => x.type === 'text')!
    expect(text.start).toBe(4500)
    expect(v[0].transitionIn?.kind).toBe('dipBlack')
  })
})
