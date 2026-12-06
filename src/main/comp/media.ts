// Media probing and import for the multi-track editor: video / image / audio files -> MediaAsset.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { nativeImage } from 'electron'
import {
  createAudioClip, createComposition, createImageClip, createTrack, createVideoClip, newId, constant,
  type AssetKind, type Composition, type MediaAsset
} from '../../shared/comp'
import type { ImportedMedia } from '../../shared/comp/io'
import { sidecarPath } from '../../shared/recording'
import { ffprobePath, measureDurationMs } from '../ffmpeg'
import { listItems } from '../library'
import { allowMedia, pathKey } from './access'

export const VIDEO_EXTS = ['mp4', 'mov', 'webm', 'mkv', 'avi', 'gif', 'm4v']
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'bmp']
export const AUDIO_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus']

export const MEDIA_FILTERS: Electron.FileFilter[] = [
  { name: 'Media', extensions: [...VIDEO_EXTS, ...IMAGE_EXTS, ...AUDIO_EXTS] },
  { name: 'Video', extensions: VIDEO_EXTS },
  { name: 'Images', extensions: IMAGE_EXTS },
  { name: 'Audio', extensions: AUDIO_EXTS }
]

const ext = (p: string): string => extname(p).slice(1).toLowerCase()

export function mediaKind(path: string): AssetKind | null {
  const e = ext(path)
  if (VIDEO_EXTS.includes(e)) return 'video'
  if (IMAGE_EXTS.includes(e)) return 'image'
  if (AUDIO_EXTS.includes(e)) return 'audio'
  return null
}

interface ProbeStream { codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; duration?: string; disposition?: { attached_pic?: number } }
interface ProbeResult { streams: ProbeStream[]; format: { duration?: string } }

function ffprobe(path: string): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath(), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path], { windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', (d: Buffer) => { out += d.toString() })
    child.stderr.on('data', (d: Buffer) => { err += d.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`Cannot read ${basename(path)}: ${err.trim().split('\n').pop() || `ffprobe exited ${code}`}`))
      try {
        const j = JSON.parse(out) as ProbeResult
        resolve({ streams: Array.isArray(j.streams) ? j.streams : [], format: j.format ?? {} })
      } catch (e) {
        reject(e as Error)
      }
    })
  })
}

function parseRate(r: string | undefined): number {
  if (!r) return 0
  const [n, d] = r.split('/').map(Number)
  const v = d ? n / d : n
  return Number.isFinite(v) ? v : 0
}

/** Frame rate as a sane number: 1..120, default 30 (MediaRecorder WebM reports 1000 fps). */
function saneFps(v: ProbeStream): number {
  for (const r of [v.avg_frame_rate, v.r_frame_rate]) {
    const f = parseRate(r)
    if (f >= 1 && f <= 120) return Math.round(f * 1000) / 1000
  }
  return 30
}

/** Probe a file into a MediaAsset (new id). Throws a readable Error. */
export async function probeAsset(path: string): Promise<MediaAsset> {
  if (!existsSync(path)) throw new Error(`File not found: ${path}`)
  const kind = mediaKind(path)
  if (!kind) throw new Error(`Unsupported file type: ${basename(path)}`)
  const base: MediaAsset = { id: newId(), kind, path, name: basename(path), durationMs: 0, width: 0, height: 0, fps: 30, hasAudio: false }
  if (kind === 'image') {
    const size = nativeImage.createFromPath(path).getSize()
    if (size.width > 0 && size.height > 0) return { ...base, width: size.width, height: size.height }
    const p = await ffprobe(path)
    const v = p.streams.find((s) => s.codec_type === 'video')
    if (!v || !v.width || !v.height) throw new Error(`Cannot read image ${basename(path)}`)
    return { ...base, width: Number(v.width), height: Number(v.height) }
  }
  const p = await ffprobe(path)
  const hasAudio = p.streams.some((s) => s.codec_type === 'audio')
  let durationMs = Math.round(Number(p.format.duration ?? 0) * 1000)
  if (kind === 'audio') {
    if (!hasAudio) throw new Error(`No audio in ${basename(path)}`)
    if (!(durationMs > 0)) {
      const a = p.streams.find((s) => s.codec_type === 'audio')
      durationMs = Math.round(Number(a?.duration ?? 0) * 1000)
    }
    if (!(durationMs > 0)) throw new Error(`Cannot read the duration of ${basename(path)}`)
    return { ...base, durationMs, hasAudio: true }
  }
  const v = p.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!v) throw new Error(`No video stream in ${basename(path)}`)
  if (!(durationMs > 0)) durationMs = Math.round(Number(v.duration ?? 0) * 1000)
  if (!(durationMs > 0)) {
    try { durationMs = await measureDurationMs(path) } catch { durationMs = 0 }
  }
  if (!(durationMs > 0)) throw new Error(`Cannot read the duration of ${basename(path)}`)
  return { ...base, durationMs, width: Number(v.width) || 0, height: Number(v.height) || 0, fps: saneFps(v), hasAudio }
}

/** Recording sidecars of a video: from its library entry, else `<name>.cursor.json` / `<name>.webcam.mp4|webm`. */
export function findSidecars(path: string): { cursorPath?: string; webcamPath?: string } {
  const key = pathKey(path)
  const item = listItems().find((i) => pathKey(i.path) === key)
  const cursor = [item?.cursorPath, sidecarPath(path, 'cursor.json')].find((p): p is string => !!p && existsSync(p))
  const webcam = [item?.webcamPath, sidecarPath(path, 'webcam.mp4'), sidecarPath(path, 'webcam.webm')].find((p): p is string => !!p && existsSync(p))
  return { cursorPath: cursor, webcamPath: webcam }
}

/** Probe one file plus its sidecars, and allow everything for glint-media. */
export async function importOne(path: string): Promise<ImportedMedia> {
  const asset = await probeAsset(path)
  const out: ImportedMedia = { asset }
  if (asset.kind === 'video') {
    const side = findSidecars(path)
    if (side.cursorPath) asset.cursorPath = side.cursorPath
    if (side.webcamPath) {
      try { out.webcam = await probeAsset(side.webcamPath) } catch { /* broken webcam file: ignore it */ }
    }
  }
  allowMedia(asset.path)
  allowMedia(asset.cursorPath)
  if (out.webcam) allowMedia(out.webcam.path)
  return out
}

/** Probe several files; files that fail are skipped, unless all fail (then the first error is thrown). */
export async function importMany(paths: readonly string[]): Promise<ImportedMedia[]> {
  const out: ImportedMedia[] = []
  let firstError: unknown = null
  for (const p of paths) {
    try { out.push(await importOne(p)) } catch (e) { firstError ??= e }
  }
  if (out.length === 0 && firstError) throw firstError instanceof Error ? firstError : new Error(String(firstError))
  return out
}

/** Webcam overlay placement for screen recordings: bottom-right, 28 % of the fitted size, rounded. */
export const WEBCAM_LAYOUT = { scale: 0.28, x: 0.84, y: 0.8, cornerRadius: 24 }

/** A new composition showing one media file (with its webcam sidecar on a second video track). */
export function compositionForMedia(media: ImportedMedia): Composition {
  const { asset, webcam } = media
  const visual = asset.kind === 'video' && asset.width > 0 && asset.height > 0
  const comp = createComposition({
    name: basename(asset.path, extname(asset.path)),
    width: visual ? asset.width : 1920,
    height: visual ? asset.height : 1080,
    fps: asset.kind === 'video' ? asset.fps || 30 : 30
  })
  comp.assets[asset.id] = asset
  const videoTrack = comp.tracks.find((t) => t.kind === 'video')
  const audioTrack = comp.tracks.find((t) => t.kind === 'audio')
  if (asset.kind === 'video' && videoTrack) videoTrack.clips.push(createVideoClip(asset, 0, videoTrack.id))
  else if (asset.kind === 'image' && videoTrack) videoTrack.clips.push(createImageClip(asset, 0, videoTrack.id))
  else if (asset.kind === 'audio' && audioTrack) audioTrack.clips.push(createAudioClip(asset, 0, audioTrack.id))
  if (webcam && asset.kind === 'video' && videoTrack) {
    comp.assets[webcam.id] = webcam
    const track = createTrack('video', 'Video 2')
    const clip = createVideoClip(webcam, 0, track.id)
    clip.name = 'Webcam'
    clip.transform = {
      ...clip.transform, scale: constant(WEBCAM_LAYOUT.scale), x: constant(WEBCAM_LAYOUT.x), y: constant(WEBCAM_LAYOUT.y)
    }
    clip.cornerRadius = WEBCAM_LAYOUT.cornerRadius
    if (asset.durationMs > 0) clip.duration = Math.min(clip.duration, asset.durationMs)
    track.clips.push(clip)
    comp.tracks.splice(comp.tracks.indexOf(videoTrack) + 1, 0, track)
  }
  return comp
}
