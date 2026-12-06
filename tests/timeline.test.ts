import { describe, expect, it } from 'vitest'
import { buildExportArgs, outputDurationMs, outputToSourceTime, sourceToOutputTime } from '@shared/video/filtergraph'
import type { ExportOptions, Segment, VideoProject, ZoomRegion } from '@shared/video/project'
import {
  blurParams, clampClipRange, clipOutputSpan, defaultClipRange, deleteSegment, fadeAlpha, fitPxPerSec, formatRulerLabel,
  formatTime, moveClip, moveRect, msToPx, pxToMs, remapOutputTime, resizeRect, rulerStep, rulerTicks, segmentLayout,
  setSegmentSpeed, snapSpan, snapTime, snapToFrame, splitSegmentAt, stepFrame, trimClip, trimSegment, zoomAround,
  zoomTransformAt
} from '@shared/video/timeline'

const seg = (id: string, start: number, end: number, speed = 1): Segment => ({ id, start, end, speed })
function project(segments: Segment[], extra: Partial<VideoProject> = {}): VideoProject {
  return {
    version: 1, sourcePath: '/tmp/in.mp4', durationMs: 10000, width: 1920, height: 1080, fps: 30, hasAudio: true,
    segments, blurs: [], zooms: [], texts: [], fadeInMs: 0, fadeOutMs: 0, muted: false, ...extra
  }
}

describe('px <-> ms', () => {
  it('maps at several zoom levels and round-trips', () => {
    for (const pps of [10, 100, 480, 1600]) {
      expect(msToPx(1000, pps)).toBeCloseTo(pps)
      expect(pxToMs(msToPx(1234, pps), pps)).toBeCloseTo(1234)
    }
    expect(msToPx(2500, 100)).toBe(250)
    expect(pxToMs(250, 50)).toBe(5000)
  })
  it('fits a duration into a viewport and clamps', () => {
    expect(fitPxPerSec(1000, 10000)).toBe(100)
    expect(fitPxPerSec(1000, 1)).toBe(1600)
    expect(fitPxPerSec(1, 1e9)).toBe(4)
  })
  it('keeps the anchor time fixed when zooming', () => {
    const r = zoomAround(100, 200, 300, 150)
    expect(pxToMs(r.scrollLeft + 150, r.pxPerSec)).toBeCloseTo(pxToMs(300 + 150, 100))
    expect(zoomAround(100, 1e6, 0, 0).pxPerSec).toBe(1600)
  })
})

describe('snapping', () => {
  it('snaps within the threshold to the closest target', () => {
    expect(snapTime(1004, [1000, 1010], 20)).toEqual({ ms: 1000, target: 1000 })
    expect(snapTime(1008, [1000, 1010], 20)).toEqual({ ms: 1010, target: 1010 })
    expect(snapTime(1100, [1000], 20)).toEqual({ ms: 1100, target: null })
  })
  it('snaps either edge of a moving span, preserving its length', () => {
    expect(snapSpan(990, 1990, [1000], 20)).toEqual({ start: 1000, end: 2000, target: 1000 })
    expect(snapSpan(0, 1990, [2000], 20)).toEqual({ start: 10, end: 2000, target: 2000 })
    expect(snapSpan(500, 900, [2000], 20).target).toBeNull()
  })
  it('snaps to the frame grid', () => {
    expect(snapToFrame(40, 30)).toBeCloseTo(1000 / 30, 6)
    expect(snapToFrame(1000, 30)).toBeCloseTo(1000, 6)
    expect(snapToFrame(1010, 30)).toBeCloseTo(1000, 6)
  })
})

describe('segments', () => {
  it('splits at a source time into two segments with the same speed', () => {
    const r = splitSegmentAt([seg('a', 0, 10000, 2)], 4000, 'b')!
    expect(r).toEqual([seg('a', 0, 4000, 2), seg('b', 4000, 10000, 2)])
  })
  it('refuses to split too close to an edge or outside any segment', () => {
    expect(splitSegmentAt([seg('a', 0, 10000)], 50, 'b')).toBeNull()
    expect(splitSegmentAt([seg('a', 0, 10000)], 9950, 'b')).toBeNull()
    expect(splitSegmentAt([seg('a', 0, 1000), seg('c', 5000, 6000)], 3000, 'b')).toBeNull()
    expect(splitSegmentAt([seg('a', 0, 10000)], 100, 'b')).not.toBeNull()
  })
  it('keeps total output duration when splitting', () => {
    const p = project([seg('a', 0, 10000, 2)])
    const q = project(splitSegmentAt(p.segments, 3333, 'b')!)
    expect(outputDurationMs(q)).toBeCloseTo(outputDurationMs(p))
  })
  it('deletes a segment (cut) but never the last one', () => {
    const s = [seg('a', 0, 3000), seg('b', 3000, 6000), seg('c', 6000, 10000)]
    expect(deleteSegment(s, 'b')!.map((x) => x.id)).toEqual(['a', 'c'])
    expect(deleteSegment([seg('a', 0, 1000)], 'a')).toBeNull()
    expect(deleteSegment(s, 'zzz')).toBeNull()
    const p = project(deleteSegment(s, 'b')!)
    expect(outputDurationMs(p)).toBe(7000)
    expect(sourceToOutputTime(p, 4000)).toBeNull()
    expect(sourceToOutputTime(p, 7000)).toBe(4000)
  })
  it('trims edges with a 100 ms minimum and duration bounds', () => {
    const s = [seg('a', 1000, 5000)]
    expect(trimSegment(s, 'a', 'start', 2000, 10000)[0].start).toBe(2000)
    expect(trimSegment(s, 'a', 'start', 4990, 10000)[0].start).toBe(4900)
    expect(trimSegment(s, 'a', 'start', -500, 10000)[0].start).toBe(0)
    expect(trimSegment(s, 'a', 'end', 1010, 10000)[0].end).toBe(1100)
    expect(trimSegment(s, 'a', 'end', 99999, 10000)[0].end).toBe(10000)
  })
  it('does not let trimmed segments overlap their neighbours', () => {
    const s = [seg('a', 0, 3000), seg('b', 3000, 6000), seg('c', 7000, 9000)]
    expect(trimSegment(s, 'b', 'start', 1000, 10000)[1].start).toBe(3000)
    expect(trimSegment(s, 'b', 'end', 8000, 10000)[1].end).toBe(7000)
    expect(trimSegment(s, 'c', 'start', 4000, 10000)[2].start).toBe(6000)
  })
  it('lays segments out on the output timeline with speed applied', () => {
    const l = segmentLayout(project([seg('a', 0, 2000, 2), seg('b', 5000, 6000, 0.5)]))
    expect(l.map((x) => [x.outStart, x.outEnd])).toEqual([[0, 1000], [1000, 3000]])
  })
  it('clamps and rounds speed, and ripples the output duration', () => {
    const s = [seg('a', 0, 4000), seg('b', 4000, 8000)]
    expect(setSegmentSpeed(s, 'a', 10)[0].speed).toBe(4)
    expect(setSegmentSpeed(s, 'a', 0.01)[0].speed).toBe(0.25)
    expect(setSegmentSpeed(s, 'a', 1.234)[0].speed).toBe(1.23)
    const before = project(s)
    const after = project(setSegmentSpeed(s, 'a', 2))
    expect(outputDurationMs(before)).toBe(8000)
    expect(outputDurationMs(after)).toBe(6000)
    expect(sourceToOutputTime(after, 4000)).toBe(2000) // later content moved earlier
  })
  it('keeps the content under the playhead when speed changes', () => {
    const before = project([seg('a', 0, 4000), seg('b', 4000, 8000)])
    const after = project([seg('a', 0, 4000, 2), seg('b', 4000, 8000)])
    expect(remapOutputTime(before, after, 5000)).toBe(3000) // source 5000 -> 2000 + 1000
    expect(remapOutputTime(before, after, 1000)).toBe(500)
    // playhead inside a deleted part falls back to a clamped output time
    const cut = project([seg('b', 4000, 8000)])
    expect(remapOutputTime(before, cut, 1000)).toBe(1000)
    expect(remapOutputTime(before, cut, 7000)).toBe(3000)
  })
})

describe('effect clips', () => {
  it('clamps clip ranges into the source with a minimum length', () => {
    expect(clampClipRange(9500, 11500, 10000)).toEqual({ start: 8000, end: 10000 })
    expect(clampClipRange(-100, 500, 10000)).toEqual({ start: 0, end: 600 })
    expect(clampClipRange(1000, 1010, 10000)).toEqual({ start: 1000, end: 1100 })
  })
  it('moves clips keeping their length inside the source', () => {
    expect(moveClip({ start: 1000, end: 3000 }, 500, 10000)).toEqual({ start: 1500, end: 3500 })
    expect(moveClip({ start: 1000, end: 3000 }, -5000, 10000)).toEqual({ start: 0, end: 2000 })
    expect(moveClip({ start: 1000, end: 3000 }, 99999, 10000)).toEqual({ start: 8000, end: 10000 })
  })
  it('trims clip edges with the 100 ms minimum', () => {
    const c = { start: 1000, end: 3000 }
    expect(trimClip(c, 'start', 2950, 10000)).toEqual({ start: 2900, end: 3000 })
    expect(trimClip(c, 'start', -10, 10000)).toEqual({ start: 0, end: 3000 })
    expect(trimClip(c, 'end', 1050, 10000)).toEqual({ start: 1000, end: 1100 })
    expect(trimClip(c, 'end', 50000, 10000)).toEqual({ start: 1000, end: 10000 })
  })
  it('projects clips onto the output timeline and hides them inside cuts', () => {
    const p = project([seg('a', 0, 2000), seg('b', 6000, 10000, 2)])
    expect(clipOutputSpan(p, 500, 1500)).toEqual({ start: 500, end: 1500 })
    expect(clipOutputSpan(p, 3000, 5000)).toBeNull()
    expect(clipOutputSpan(p, 1000, 7000)).toEqual({ start: 1000, end: 2500 }) // 2000 + (7000-6000)/2 = 2500
    expect(clipOutputSpan(p, 8000, 9000)).toEqual({ start: 3000, end: 3500 })
  })
  it('creates default clips at the playhead, clamped to the source', () => {
    const p = project([seg('a', 0, 10000)])
    expect(defaultClipRange(p, 1000)).toEqual({ start: 1000, end: 3000 })
    expect(defaultClipRange(p, 9500)).toEqual({ start: 8000, end: 10000 })
    const fast = project([seg('a', 0, 10000, 2)])
    expect(defaultClipRange(fast, 1000)).toEqual({ start: 2000, end: 6000 }) // 2 s of OUTPUT time = 4 s of source
  })
})

describe('rect manipulation', () => {
  const r = { x: 0.2, y: 0.2, width: 0.3, height: 0.3 }
  it('moves inside the frame', () => {
    expect(moveRect(r, -1, -1)).toEqual({ ...r, x: 0, y: 0 })
    const m = moveRect(r, 1, 1)
    expect(m.x + m.width).toBeCloseTo(1)
    expect(m.y + m.height).toBeCloseTo(1)
  })
  it('resizes from handles with a minimum size', () => {
    const e = resizeRect(r, 'e', 0.1, 0.5)
    expect(e.width).toBeCloseTo(0.4)
    expect(e.height).toBeCloseTo(0.3)
    const nw = resizeRect(r, 'nw', 0.5, 0.5, 0.05)
    expect(nw.width).toBeCloseTo(0.05)
    expect(nw.x + nw.width).toBeCloseTo(0.5)
    const s = resizeRect(r, 's', 0, 5)
    expect(s.y + s.height).toBeCloseTo(1)
  })
})

/** Tiny evaluator for the ffmpeg expressions the zoom chain emits. */
function evalExpr(expr: string, t: number): number {
  const fn = new Function('t', 'min', 'max', 'clip', 'trunc', `return ${expr}`) as (...a: unknown[]) => number
  return fn(t, Math.min, Math.max, (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)), Math.trunc)
}

describe('zoom preview transform mirrors the export', () => {
  const zooms: ZoomRegion[] = [
    { id: 'z1', start: 1000, end: 4000, rect: { x: 0.5, y: 0.1, width: 0.4, height: 0.3 }, easeMs: 500 },
    { id: 'z2', start: 3000, end: 6000, rect: { x: 0.1, y: 0.5, width: 0.25, height: 0.4 }, easeMs: 800 }
  ]
  const p = project([seg('a', 0, 10000)], { zooms })
  const opts: ExportOptions = { format: 'mp4', height: null, fps: 30, quality: 23, outputPath: '/tmp/out.mp4' }
  const graph = buildExportArgs(p, opts)[buildExportArgs(p, opts).indexOf('-filter_complex') + 1]
  const scaleW = /scale=w='([^']+)'/.exec(graph)![1]
  const scaleH = /:h='([^']+)':eval=frame/.exec(graph)![1]
  const cropX = /crop=1920:1080:x='([^']+)'/.exec(graph)![1]
  const cropY = /:y='([^']+)',setsar/.exec(graph)![1]

  it('matches the backend expressions at sample times', () => {
    for (const ms of [0, 500, 1000, 1250, 1500, 2500, 3200, 3600, 4000, 4500, 5200, 5900, 6000, 8000]) {
      const t = ms / 1000
      const tr = zoomTransformAt(zooms, ms, 1920, 1080)
      const sw = evalExpr(scaleW, t)
      const sh = evalExpr(scaleH, t)
      if (!tr.active) {
        expect(sw).toBeLessThanOrEqual(1920 + 2)
        continue
      }
      expect(tr.scaledW).toBe(sw)
      expect(tr.scaledH).toBe(sh)
      expect(tr.cropX).toBeCloseTo(evalExpr(cropX, t), 2)
      expect(tr.cropY).toBeCloseTo(evalExpr(cropY, t), 2)
    }
  })
  it('is identity outside zooms and uniform zoom 1/max(w,h) at full ease', () => {
    expect(zoomTransformAt(zooms, 0, 1920, 1080)).toMatchObject({ active: false, sx: 0, sy: 0, sw: 1920, sh: 1080 })
    const single = [zooms[0]]
    const mid = zoomTransformAt(single, 2500, 1920, 1080)
    expect(mid.zoom).toBeCloseTo(1 / 0.4)
    expect(mid.sw / mid.sh).toBeCloseTo(1920 / 1080, 2) // uniform: aspect preserved
    expect(mid.sw).toBeCloseTo(1920 * 0.4, 0)
    // visible window centred on the rect centre (0.7, 0.25), clamped to the frame
    expect(mid.sx + mid.sw / 2).toBeCloseTo(0.7 * 1920, -1)
  })
  it('eases in and out', () => {
    const a = zoomTransformAt([zooms[0]], 1250, 1920, 1080).zoom
    const b = zoomTransformAt([zooms[0]], 1500, 1920, 1080).zoom
    const c = zoomTransformAt([zooms[0]], 2500, 1920, 1080).zoom
    expect(a).toBeGreaterThan(1)
    expect(b).toBeGreaterThan(a)
    expect(c).toBeGreaterThanOrEqual(b)
  })
})

describe('blur params and fades', () => {
  it('mirrors the export rounding', () => {
    const b = blurParams({ id: 'b', start: 0, end: 1, rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, strength: 100, kind: 'blur' }, 1920, 1080)
    expect(b.rect.w % 2).toBe(0)
    expect(b.rect.x % 2).toBe(0)
    expect(b.radius).toBe(Math.floor(Math.min(b.rect.w, b.rect.h) / 4))
    const p = blurParams({ id: 'b', start: 0, end: 1, rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, strength: 1, kind: 'pixelate' }, 1920, 1080)
    expect(p.block).toBeGreaterThanOrEqual(2)
  })
  it('computes fade alpha on the output timeline', () => {
    expect(fadeAlpha(0, 10000, 1000, 1000)).toBe(1)
    expect(fadeAlpha(500, 10000, 1000, 1000)).toBe(0.5)
    expect(fadeAlpha(5000, 10000, 1000, 1000)).toBe(0)
    expect(fadeAlpha(9500, 10000, 1000, 1000)).toBe(0.5)
    expect(fadeAlpha(10000, 10000, 0, 1000)).toBe(1)
    expect(fadeAlpha(100, 10000, 0, 0)).toBe(0)
  })
})

describe('ruler and formatting', () => {
  it('picks adaptive steps', () => {
    expect(rulerStep(1600)).toBe(100)
    expect(rulerStep(100)).toBe(1000)
    expect(rulerStep(10)).toBe(10000)
    expect(rulerStep(4)).toBe(30000)
  })
  it('emits labelled majors and unlabelled minors', () => {
    const ticks = rulerTicks(100, 0, 5000)
    const majors = ticks.filter((t) => t.major)
    expect(majors.map((t) => t.ms)).toEqual([0, 1000, 2000, 3000, 4000, 5000])
    expect(majors[1].label).toBe('0:01')
    expect(ticks.some((t) => !t.major)).toBe(true)
  })
  it('formats times', () => {
    expect(formatTime(0)).toBe('00:00.000')
    expect(formatTime(65432)).toBe('01:05.432')
    expect(formatTime(3600000 + 1000)).toBe('1:00:01.000')
    expect(formatRulerLabel(61500, 100)).toBe('1:01.5')
    expect(formatRulerLabel(61500, 1000)).toBe('1:01')
    expect(formatRulerLabel(1230, 10)).toBe('0:01.23')
  })
  it('steps whole frames through the output timeline', () => {
    const p = project([seg('a', 0, 4000), seg('b', 6000, 10000)])
    const f = 1000 / 30
    expect(stepFrame(p, 0, 1)).toBeCloseTo(f)
    expect(stepFrame(p, 0, -1)).toBe(0)
    expect(stepFrame(p, 1000, -1)).toBeCloseTo(1000 - f, 3)
    expect(outputToSourceTime(p, 4000)).toBe(6000)
  })
})
