import { spawn, type ChildProcess } from 'node:child_process'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'
import type { VideoProbe } from '../shared/types'

/** Inside an asar package the binaries are unpacked next to app.asar. */
const unpacked = (p: string): string => p.replace('app.asar', 'app.asar.unpacked')

export const ffmpegPath = (): string => unpacked(ffmpegStatic as unknown as string)
export const ffprobePath = (): string => unpacked(ffprobeStatic.path)

export interface FfmpegRun {
  child: ChildProcess
  done: Promise<void>
}

/**
 * Run ffmpeg. `onProgress` receives output time in ms (parsed from `-progress pipe:1`).
 * Rejects with the last stderr lines on non-zero exit.
 */
export function runFfmpeg(args: string[], onProgress?: (outTimeMs: number) => void): FfmpegRun {
  const child = spawn(ffmpegPath(), ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats', ...args], { windowsHide: true })
  let stderr = ''
  child.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-8000) })
  child.stdout?.on('data', (d: Buffer) => {
    const m = /out_time_us=(\d+)/g
    let last: RegExpExecArray | null = null
    let r: RegExpExecArray | null
    const s = d.toString()
    while ((r = m.exec(s))) last = r
    if (last && onProgress) onProgress(Number(last[1]) / 1000)
  })
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(signal ? `ffmpeg killed (${signal})` : `ffmpeg exited ${code}: ${stderr.split('\n').slice(-6).join('\n')}`))
    })
  })
  return { child, done }
}

export function probeVideo(path: string): Promise<VideoProbe> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath(), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path], { windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', (d: Buffer) => { out += d.toString() })
    child.stderr.on('data', (d: Buffer) => { err += d.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(err || `ffprobe exited ${code}`))
      try {
        const j = JSON.parse(out) as { streams: Array<Record<string, string | number>>; format: { duration?: string } }
        const v = j.streams.find((s) => s.codec_type === 'video')
        if (!v) return reject(new Error('No video stream'))
        const [n, dnm] = String(v.avg_frame_rate || v.r_frame_rate || '30/1').split('/').map(Number)
        const fps = dnm ? n / dnm : n
        const duration = Number(j.format.duration ?? v.duration ?? 0)
        resolve({
          durationMs: Math.round(duration * 1000),
          width: Number(v.width),
          height: Number(v.height),
          fps: Number.isFinite(fps) && fps > 0 ? Math.round(fps * 100) / 100 : 30,
          hasAudio: j.streams.some((s) => s.codec_type === 'audio')
        })
      } catch (e) {
        reject(e as Error)
      }
    })
  })
}

/**
 * Measure the real duration (ms) by decoding the whole file to a null muxer and reading the last `time=`
 * from stderr. Needed for MediaRecorder WebM files and GIFs, which carry no duration metadata.
 */
export function measureDurationMs(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-i', path, '-map', '0:v:0', '-f', 'null', '-'], { windowsHide: true })
    let err = ''
    child.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-16000) })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}: ${err.split('\n').slice(-4).join('\n')}`))
      const all = [...err.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)]
      const last = all[all.length - 1]
      if (!last) return resolve(0)
      resolve(Math.round((Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])) * 1000))
    })
  })
}

/** `probeVideo` that also repairs a missing/zero duration (see `measureDurationMs`). */
export async function ensureProbe(path: string): Promise<VideoProbe> {
  const probe = await probeVideo(path)
  if (Number.isFinite(probe.durationMs) && probe.durationMs > 0) return probe
  let durationMs = 0
  try { durationMs = await measureDurationMs(path) } catch { /* leave 0; caller decides */ }
  return { ...probe, durationMs }
}
