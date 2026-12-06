import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  addAsset, addClip, buildDecoderArgs, buildEncoderArgs, createAudioClip, createComposition, createVideoClip,
  decoderClips, exportFrameCount, exportFrameTime, exportRange, setClipSpeed, trimClipEnd, updateClip, updateTrack, volumeExpression,
  constant, setKeyframe
} from '../src/shared/comp'
import type { CompExportOptions, Composition, MediaAsset, VideoClip } from '../src/shared/comp'

const ffmpeg = ffmpegStatic as unknown as string
const ffprobe = ffprobeStatic.path
let dir = ''
let clipPath = ''
let musicPath = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'glint-exp-'))
  clipPath = join(dir, 'clip.mp4')
  musicPath = join(dir, 'music.wav')
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clipPath])
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=10', musicPath])
})
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

function comp(): Composition {
  const v: MediaAsset = { id: 'v', kind: 'video', path: clipPath, name: 'clip.mp4', durationMs: 4000, width: 640, height: 360, fps: 30, hasAudio: true }
  const m: MediaAsset = { id: 'm', kind: 'audio', path: musicPath, name: 'music.wav', durationMs: 10_000, width: 0, height: 0, fps: 0, hasAudio: true }
  let c = createComposition({ width: 640, height: 360, fps: 30, now: 0 })
  c = addAsset(addAsset(c, v), m)
  const vt = c.tracks.find((t) => t.kind === 'video')!.id
  const at = c.tracks.find((t) => t.kind === 'audio')!.id
  c = addClip(c, createVideoClip(c.assets.v, 0, vt))
  c = addClip(c, createVideoClip(c.assets.v, 4000, vt))
  const second = c.tracks.find((t) => t.id === vt)!.clips.find((x) => x.start === 4000)!
  c = setClipSpeed(c, second.id, 2)
  c = addClip(c, createAudioClip(c.assets.m, 0, at))
  const music = c.tracks.find((t) => t.id === at)!.clips[0]
  return trimClipEnd(c, music.id, 6000)
}

const opts = (format: CompExportOptions['format'], outputPath: string): CompExportOptions =>
  ({ format, width: 320, height: 180, fps: 30, quality: 60, range: null, outputPath })

function probe(path: string): { streams: { codec_type: string; nb_frames?: string; nb_read_frames?: string; duration?: string }[]; format: { duration: string } } {
  return JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', path]).toString())
}

function encode(c: Composition, o: CompExportOptions): void {
  const n = exportFrameCount(c, o)
  const frame = Buffer.alloc(o.width * o.height * 4, 0x80)
  execFileSync(ffmpeg, buildEncoderArgs(c, o), { input: Buffer.concat(Array.from({ length: n }, () => frame)), maxBuffer: 1 << 30 })
}

describe('export frame math', () => {
  it('counts frames and maps them to composition time', () => {
    const c = comp()
    expect(exportFrameCount(c, opts('mp4', 'x'))).toBe(180) // 4 s + 2 s (2x) at 30 fps
    const r = exportRange(c, { fps: 30, range: { start: 1000, end: 2000 } })
    expect(exportFrameCount(c, { fps: 30, range: { start: 1000, end: 2000 } })).toBe(30)
    expect(exportFrameTime(r, 0)).toBeCloseTo(1000)
  })
  it('volume expression follows keyframes', () => {
    let a = constant(1)
    a = setKeyframe(a, 0, 0, 'linear')
    a = setKeyframe(a, 1000, 2, 'linear')
    const e = volumeExpression(a, 0)
    expect(e).toMatch(/t/)
    expect(volumeExpression(constant(0.5), 0)).toMatch(/0\.5/)
  })
})

describe('export with ffmpeg', () => {
  it('mp4: exact frame count, video + mixed audio of the same duration', () => {
    const c = comp()
    const out = join(dir, 'out.mp4')
    encode(c, opts('mp4', out))
    const p = probe(out)
    const v = p.streams.find((s) => s.codec_type === 'video')!
    const a = p.streams.find((s) => s.codec_type === 'audio')!
    expect(Number(v.nb_read_frames)).toBe(180)
    expect(Number(a.duration)).toBeCloseTo(6, 1)
  }, 60_000)
  it('webm, mov and gif encode', () => {
    const c = comp()
    for (const f of ['webm', 'mov', 'gif'] as const) {
      const out = join(dir, `out.${f}`)
      encode(c, opts(f, out))
      const v = probe(out).streams.find((s) => s.codec_type === 'video')!
      expect(Number(v.nb_read_frames)).toBe(180)
    }
  }, 120_000)
  it('muted tracks produce no audio stream', () => {
    let c = comp()
    for (const t of c.tracks) c = updateTrack(c, t.id, { muted: true })
    const out = join(dir, 'silent.mp4')
    encode(c, opts('mp4', out))
    expect(probe(out).streams.some((s) => s.codec_type === 'audio')).toBe(false)
  }, 60_000)
  it('decoders deliver exactly the planned RGBA frames, speed applied', () => {
    let c = comp()
    const vclips = decoderClips(c)
    expect(vclips).toHaveLength(2)
    const sped = vclips.find((d) => d.clip.speed === 2)!.clip as VideoClip
    c = updateClip(c, sped.id, { crop: { x: 0.5, y: 0, width: 0.5, height: 1 } })
    const o = opts('mp4', 'x')
    for (const { clip, asset } of decoderClips(c)) {
      const plan = buildDecoderArgs(clip, asset, c, o)!
      const buf = execFileSync(ffmpeg, plan.args, { maxBuffer: 1 << 30 })
      expect(plan.frames).toBe(clip.speed === 2 ? 60 : 120)
      expect(buf.length).toBe(plan.width * plan.height * 4 * plan.frames)
      if (clip.speed === 2) expect(plan.width / plan.height).toBeCloseTo(0.89, 1)
    }
  }, 60_000)
})
