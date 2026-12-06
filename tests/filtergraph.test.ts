import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  atempoChain, buildExportArgs, outputDurationMs, outputToSourceTime, pixelRect, sourceToOutputTime
} from '../src/shared/video/filtergraph'
import type { ExportOptions, VideoProject } from '../src/shared/video/project'

function project(over: Partial<VideoProject> = {}): VideoProject {
  return {
    version: 1, sourcePath: 'in.mp4', durationMs: 10000, width: 1280, height: 720, fps: 30, hasAudio: true,
    segments: [{ id: 's1', start: 0, end: 10000, speed: 1 }],
    blurs: [], zooms: [], texts: [], fadeInMs: 0, fadeOutMs: 0, muted: false, ...over
  }
}
const opts = (over: Partial<ExportOptions> = {}): ExportOptions => ({ format: 'mp4', height: null, fps: 30, quality: 23, outputPath: 'out.mp4', ...over })
const graphOf = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]

describe('duration and time mapping', () => {
  const p = project({
    segments: [
      { id: 'a', start: 1000, end: 3000, speed: 1 }, // out 0..2000
      { id: 'b', start: 5000, end: 9000, speed: 2 }, // out 2000..4000
      { id: 'c', start: 0, end: 500, speed: 0.5 } // out 4000..5000
    ]
  })
  it('sums segment durations divided by speed', () => {
    expect(outputDurationMs(p)).toBe(5000)
    expect(outputDurationMs(project())).toBe(10000)
  })
  it('ignores empty segments and clamps speed', () => {
    expect(outputDurationMs(project({ segments: [{ id: 'x', start: 100, end: 100, speed: 1 }, { id: 'y', start: 0, end: 4000, speed: 8 }] }))).toBe(1000)
  })
  it('maps source to output time', () => {
    expect(sourceToOutputTime(p, 1000)).toBe(0)
    expect(sourceToOutputTime(p, 2000)).toBe(1000)
    expect(sourceToOutputTime(p, 5000)).toBe(2000)
    expect(sourceToOutputTime(p, 7000)).toBe(3000)
    expect(sourceToOutputTime(p, 250)).toBe(4500)
  })
  it('returns null for cut-out source time', () => {
    expect(sourceToOutputTime(p, 4000)).toBeNull()
    expect(sourceToOutputTime(p, 9500)).toBeNull()
  })
  it('maps output to source time', () => {
    expect(outputToSourceTime(p, 0)).toBe(1000)
    expect(outputToSourceTime(p, 1500)).toBe(2500)
    expect(outputToSourceTime(p, 2000)).toBe(5000)
    expect(outputToSourceTime(p, 3000)).toBe(7000)
    expect(outputToSourceTime(p, 4500)).toBe(250)
  })
  it('clamps output time outside the range', () => {
    expect(outputToSourceTime(p, -10)).toBe(1000)
    expect(outputToSourceTime(p, 99999)).toBe(500)
    expect(outputToSourceTime(project({ segments: [] }), 100)).toBe(0)
  })
  it('round-trips inside segments', () => {
    for (const ms of [1200, 2999, 5400, 8800, 100]) {
      const o = sourceToOutputTime(p, ms)
      expect(o).not.toBeNull()
      expect(outputToSourceTime(p, o as number)).toBeCloseTo(ms, 6)
    }
  })
})

describe('atempoChain', () => {
  it('is empty at 1x', () => expect(atempoChain(1)).toEqual([]))
  it('handles values inside 0.5..2', () => {
    expect(atempoChain(0.5)).toEqual(['atempo=0.5'])
    expect(atempoChain(1.5)).toEqual(['atempo=1.5'])
    expect(atempoChain(2)).toEqual(['atempo=2.0'])
  })
  it('chains for 0.25, 3 and 4', () => {
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5'])
    expect(atempoChain(3)).toEqual(['atempo=2.0', 'atempo=1.5'])
    expect(atempoChain(4)).toEqual(['atempo=2.0', 'atempo=2.0'])
  })
  it('clamps out-of-range speeds', () => {
    expect(atempoChain(10)).toEqual(['atempo=2.0', 'atempo=2.0'])
    expect(atempoChain(0.01)).toEqual(['atempo=0.5', 'atempo=0.5'])
  })
  it('every filter value is within 0.5..2', () => {
    for (let s = 0.25; s <= 4; s += 0.05) {
      let product = 1
      for (const f of atempoChain(s)) {
        const v = Number(f.split('=')[1])
        expect(v).toBeGreaterThanOrEqual(0.5)
        expect(v).toBeLessThanOrEqual(2)
        product *= v
      }
      expect(product).toBeCloseTo(s, 3)
    }
  })
})

describe('pixelRect', () => {
  it('produces even, in-frame integers', () => {
    const r = pixelRect({ x: 0.1234, y: 0.3333, width: 0.2517, height: 0.1111 }, 1281, 721)
    for (const v of [r.x, r.y, r.w, r.h]) { expect(Number.isInteger(v)).toBe(true); expect(v % 2).toBe(0) }
    expect(r.x + r.w).toBeLessThanOrEqual(1281)
    expect(r.y + r.h).toBeLessThanOrEqual(721)
  })
  it('clamps rects that overflow the frame', () => {
    const r = pixelRect({ x: 0.9, y: 0.95, width: 0.5, height: 0.5 }, 1000, 600)
    expect(r.x + r.w).toBeLessThanOrEqual(1000)
    expect(r.y + r.h).toBeLessThanOrEqual(600)
    const neg = pixelRect({ x: -1, y: -1, width: 2, height: 2 }, 100, 100)
    expect(neg).toEqual({ x: 0, y: 0, w: 100, h: 100 })
  })
  it('keeps a minimum size of 2', () => {
    const r = pixelRect({ x: 0.5, y: 0.5, width: 0, height: 0 }, 100, 100)
    expect(r.w).toBe(2)
    expect(r.h).toBe(2)
  })
})

describe('buildExportArgs', () => {
  it('throws without segments', () => {
    expect(() => buildExportArgs(project({ segments: [] }), opts())).toThrow()
  })
  it('builds a basic mp4 command', () => {
    const a = buildExportArgs(project(), opts())
    expect(a.slice(0, 2)).toEqual(['-i', 'in.mp4'])
    expect(a).toContain('-filter_complex')
    expect(a).toEqual(expect.arrayContaining(['-map', '[vout]', '-map', '[aout]', 'libx264', 'veryfast', '+faststart', 'aac', '160k']))
    expect(a[a.length - 1]).toBe('out.mp4')
    expect(a[a.indexOf('-crf') + 1]).toBe('23')
    const g = graphOf(a)
    expect(g).toContain('trim=start=0.000:end=10.000')
    expect(g).toContain('concat=n=1:v=1:a=1')
  })
  it('uses vp9 + opus for webm', () => {
    const a = buildExportArgs(project(), opts({ format: 'webm', outputPath: 'o.webm', quality: 32 }))
    expect(a).toEqual(expect.arrayContaining(['libvpx-vp9', '-b:v', '0', 'libopus']))
    expect(a[a.indexOf('-crf') + 1]).toBe('32')
  })
  it('adds a segment per cut with speed and atempo chains', () => {
    const p = project({
      segments: [{ id: 'a', start: 0, end: 2000, speed: 1 }, { id: 'b', start: 4000, end: 7000, speed: 3 }]
    })
    const g = graphOf(buildExportArgs(p, opts()))
    expect(g).toContain('split=2[sv0][sv1]')
    expect(g).toContain('asplit=2[sa0][sa1]')
    expect(g).toContain('trim=start=4.000:end=7.000,setpts=(PTS-STARTPTS)/3[cv1]')
    expect(g).toContain('atrim=start=4.000:end=7.000,asetpts=PTS-STARTPTS,atempo=2.0,atempo=1.5')
    expect(g).toContain('concat=n=2:v=1:a=1')
  })
  it('drops audio when muted', () => {
    const a = buildExportArgs(project({ muted: true }), opts())
    expect(a).toContain('-an')
    expect(a).not.toContain('[aout]')
    expect(graphOf(a)).toContain('concat=n=1:v=1:a=0[cvo];')
    expect(graphOf(a)).not.toContain('atrim')
    expect(a).not.toContain('aac')
  })
  it('drops audio when the source has none', () => {
    const a = buildExportArgs(project({ hasAudio: false }), opts())
    expect(a).toContain('-an')
    expect(graphOf(a)).not.toContain('[0:a]')
  })
  it('generates a blur region', () => {
    const p = project({ blurs: [{ id: 'b', start: 1000, end: 2500, rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.25 }, strength: 50, kind: 'blur' }] })
    const g = graphOf(buildExportArgs(p, opts()))
    expect(g).toMatch(/crop=384:180:128:144,boxblur=luma_radius=\d+:luma_power=2/)
    expect(g).toContain("overlay=128:144:enable='between(t,1.000,2.500)'")
  })
  it('keeps the boxblur radius legal for tiny regions', () => {
    const p = project({ blurs: [{ id: 'b', start: 0, end: 1000, rect: { x: 0, y: 0, width: 0.01, height: 0.01 }, strength: 100, kind: 'blur' }] })
    const g = graphOf(buildExportArgs(p, opts()))
    const radius = Number(/luma_radius=(\d+)/.exec(g)?.[1])
    expect(radius).toBeGreaterThanOrEqual(1)
    expect(radius).toBeLessThanOrEqual(1)
  })
  it('generates a pixelate region', () => {
    const p = project({ blurs: [{ id: 'p', start: 0, end: 1000, rect: { x: 0.5, y: 0.5, width: 0.2, height: 0.2 }, strength: 40, kind: 'pixelate' }] })
    const g = graphOf(buildExportArgs(p, opts()))
    expect(g).toContain('flags=neighbor')
    expect(g).not.toContain('boxblur')
  })
  it('generates one combined animated zoom', () => {
    const p = project({
      zooms: [
        { id: 'z1', start: 1000, end: 3000, rect: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, easeMs: 300 },
        { id: 'z2', start: 5000, end: 6000, rect: { x: 0, y: 0, width: 0.25, height: 0.25 }, easeMs: 200 }
      ]
    })
    const g = graphOf(buildExportArgs(p, opts()))
    expect(g.match(/eval=frame/g)).toHaveLength(1)
    expect(g).toContain('clip(min((t-1.000)/0.3,(3.000-t)/0.3),0,1)')
    expect(g).toContain('clip(min((t-5.000)/0.2,(6.000-t)/0.2),0,1)')
    expect(g).toContain('crop=1280:720:x=')
  })
  it('does not add zoom filters without zoom regions', () => {
    expect(graphOf(buildExportArgs(project(), opts()))).not.toContain('eval=frame')
  })
  it('overlays text inputs by id with enable windows', () => {
    const p = project({
      texts: [
        { id: 't1', start: 500, end: 1500, text: 'a', x: 0, y: 0, fontSize: 40, color: '#fff', background: null },
        { id: 't2', start: 2000, end: 3000, text: 'b', x: 0, y: 0, fontSize: 40, color: '#fff', background: null },
        { id: 'missing', start: 0, end: 1000, text: 'c', x: 0, y: 0, fontSize: 40, color: '#fff', background: null }
      ]
    })
    const a = buildExportArgs(p, opts(), [{ id: 't2', path: 'two.png' }, { id: 't1', path: 'one.png' }])
    expect(a.slice(0, 6)).toEqual(['-i', 'in.mp4', '-i', 'two.png', '-i', 'one.png'])
    const g = graphOf(a)
    expect(g).toContain("[1:v]overlay=0:0:enable='between(t,2.000,3.000)'")
    expect(g).toContain("[2:v]overlay=0:0:enable='between(t,0.500,1.500)'")
    expect(g.match(/overlay=0:0/g)).toHaveLength(2)
  })
  it('applies fades on the output timeline (video and audio)', () => {
    const p = project({ segments: [{ id: 'a', start: 0, end: 4000, speed: 2 }], fadeInMs: 300, fadeOutMs: 500 })
    const g = graphOf(buildExportArgs(p, opts()))
    expect(g).toContain('fade=t=in:st=0:d=0.300')
    expect(g).toContain('fade=t=out:st=1.500:d=0.500')
    expect(g).toContain('afade=t=in:st=0:d=0.300')
    expect(g).toContain('afade=t=out:st=1.500:d=0.500')
  })
  it('applies fps and height', () => {
    const g = graphOf(buildExportArgs(project(), opts({ fps: 24, height: 481 })))
    expect(g).toContain('fps=24')
    expect(g).toContain('scale=-2:480:flags=lanczos')
  })
  it('keeps odd source dimensions encodable', () => {
    const g = graphOf(buildExportArgs(project({ width: 1281, height: 721 }), opts()))
    expect(g).toContain('scale=trunc(iw/2)*2:trunc(ih/2)*2')
  })
  it('builds the gif palette chain without audio', () => {
    const a = buildExportArgs(project(), opts({ format: 'gif', height: 360, fps: 15, outputPath: 'o.gif' }))
    const g = graphOf(a)
    expect(g).toContain('fps=15,scale=-2:360:flags=lanczos,split[ga][gb]')
    expect(g).toContain('palettegen=stats_mode=diff')
    expect(g).toContain('paletteuse=dither=bayer:bayer_scale=4')
    expect(a).toContain('-an')
    expect(g).not.toContain('atrim')
  })
})

// ---- integration: real ffmpeg ----
const ffmpeg = ffmpegStatic as unknown as string | null
const ffprobe = (ffprobeStatic as { path: string }).path
const haveBinaries = Boolean(ffmpeg && existsSync(ffmpeg) && existsSync(ffprobe))

describe.skipIf(!haveBinaries)('ffmpeg integration', () => {
  let dir = ''
  let source = ''
  const p = (): VideoProject => project({
    sourcePath: source, durationMs: 3000, width: 320, height: 240, fps: 30,
    segments: [{ id: 'a', start: 0, end: 1000, speed: 1 }, { id: 'b', start: 1000, end: 3000, speed: 2 }],
    blurs: [
      { id: 'bl', start: 0, end: 1500, rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 }, strength: 60, kind: 'blur' },
      { id: 'px', start: 500, end: 2500, rect: { x: 0.5, y: 0.5, width: 0.4, height: 0.4 }, strength: 40, kind: 'pixelate' }
    ],
    zooms: [{ id: 'z', start: 1000, end: 2500, rect: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, easeMs: 300 }],
    fadeInMs: 200, fadeOutMs: 200
  })
  const duration = (file: string): number => {
    const d = Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]).toString().trim())
    if (Number.isFinite(d)) return d
    // gif has no container duration: use the end of the last video packet
    const out = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file]).toString()
    return Math.max(...out.trim().split('\n').map((l) => { const [pts, dur] = l.split(',').map(Number); return pts + (Number.isFinite(dur) ? dur : 0) }))
  }
  const run = (format: ExportOptions['format'], extra: Partial<ExportOptions> = {}): string => {
    const out = join(dir, `out.${format}`)
    const args = buildExportArgs(p(), opts({ format, outputPath: out, height: 180, fps: 15, ...extra }))
    execFileSync(ffmpeg as string, ['-hide_banner', '-y', '-loglevel', 'error', ...args], { stdio: 'pipe' })
    return out
  }

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'glint-fg-'))
    source = join(dir, 'src.mp4')
    execFileSync(ffmpeg as string, [
      '-hide_banner', '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=30:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source
    ])
  }, 60000)
  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('exports mp4 with the expected duration', () => {
    const out = run('mp4')
    expect(Math.abs(duration(out) * 1000 - outputDurationMs(p()))).toBeLessThan(200)
  }, 60000)

  it('exports gif with the expected duration', () => {
    const out = run('gif')
    expect(Math.abs(duration(out) * 1000 - outputDurationMs(p()))).toBeLessThan(200)
  }, 60000)

  it('exports webm without audio when muted', () => {
    const out = join(dir, 'm.webm')
    const args = buildExportArgs({ ...p(), muted: true }, opts({ format: 'webm', outputPath: out, height: 120, quality: 45 }))
    execFileSync(ffmpeg as string, ['-hide_banner', '-y', '-loglevel', 'error', ...args], { stdio: 'pipe' })
    expect(Math.abs(duration(out) * 1000 - outputDurationMs(p()))).toBeLessThan(300)
  }, 60000)
})
