// Hidden window that owns getDisplayMedia / getUserMedia / MediaRecorder. Main drives it with `recorder:command`.
import { useEffect } from 'react'
import {
  normalizeWebcam, videoBitrate, WEBCAM_BITRATE, WEBCAM_DOWNLOAD_NAME, WEBCAM_ERROR_DOWNLOAD_NAME, WEBCAM_SIZE
} from '@shared/recording'
import { invoke, on } from '@renderer/lib/api'

const MIME_CANDIDATES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
const WEBCAM_MIME_CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

/**
 * Second MediaRecorder for the camera, driven in lockstep with the screen one. Chunks stay in memory (Chromium spills
 * large blobs to disk) and the finished file is handed to main as a download, which main intercepts and saves.
 */
interface Webcam {
  recorder: MediaRecorder
  tracks: MediaStreamTrack[]
  chunks: Blob[]
  stopped: Promise<void>
  failed: boolean
}

interface Active {
  recorder: MediaRecorder
  tracks: MediaStreamTrack[]
  ctx: AudioContext | null
  chain: Promise<void>
  cancelled: boolean
  reported: boolean
  webcam: Webcam | null
}

let active: Active | null = null

/** Hand a file (or a failure) to main through a download; main's `will-download` handler picks it up. */
function handOff(url: string, name: string): void {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
}

function webcamError(message: string): void {
  handOff(`data:text/plain;charset=utf-8,${encodeURIComponent(message || 'Camera error')}`, WEBCAM_ERROR_DOWNLOAD_NAME)
}

const errorText = (e: unknown): string => (e instanceof Error ? (e.message || e.name) : String(e))

function failWebcam(w: Webcam, message: string): void {
  if (w.failed) return
  w.failed = true
  w.chunks = []
  if (w.recorder.state !== 'inactive') w.recorder.stop()
  for (const t of w.tracks) t.stop()
  webcamError(message)
}

function stopWebcam(w: Webcam | null): void {
  if (w && w.recorder.state !== 'inactive') w.recorder.stop()
}

async function finishWebcam(w: Webcam): Promise<void> {
  stopWebcam(w)
  await w.stopped
  for (const t of w.tracks) t.stop()
  if (w.failed) return
  if (w.chunks.length === 0) { failWebcam(w, 'No camera frames were recorded'); return }
  const url = URL.createObjectURL(new Blob(w.chunks, { type: 'video/webm' }))
  w.chunks = []
  // The window is destroyed by main once the download finished; no need to revoke the URL earlier.
  handOff(url, WEBCAM_DOWNLOAD_NAME)
}

async function openCamera(deviceId: string | null): Promise<MediaStream> {
  const video: MediaTrackConstraints = {
    width: { ideal: WEBCAM_SIZE.width }, height: { ideal: WEBCAM_SIZE.height },
    ...(deviceId ? { deviceId: { ideal: deviceId } } : {})
  }
  return navigator.mediaDevices.getUserMedia({ video, audio: false })
}

function createWebcam(stream: MediaStream): Webcam {
  const mimeType = WEBCAM_MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m))
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: WEBCAM_BITRATE })
  let resolveStopped!: () => void
  const w: Webcam = {
    recorder, tracks: stream.getTracks(), chunks: [], failed: false,
    stopped: new Promise<void>((resolve) => { resolveStopped = resolve })
  }
  recorder.ondataavailable = (e: BlobEvent): void => { if (e.data.size > 0 && !w.failed) w.chunks.push(e.data) }
  recorder.onstop = (): void => resolveStopped()
  recorder.onerror = (): void => failWebcam(w, 'Camera recording error')
  for (const t of w.tracks) t.addEventListener('ended', () => failWebcam(w, 'The camera was disconnected'))
  return w
}

function release(a: Active): void {
  for (const t of a.tracks) t.stop()
  if (a.webcam) {
    stopWebcam(a.webcam)
    for (const t of a.webcam.tracks) t.stop()
  }
  void a.ctx?.close().catch(() => undefined)
}

async function report(a: Active, error?: string): Promise<void> {
  if (a.reported) return
  a.reported = true
  // Hand the webcam file over before reporting: main finalises as soon as it hears `recorder:finished`.
  if (a.webcam && !a.cancelled) await finishWebcam(a.webcam).catch(() => undefined)
  await a.chain.catch(() => undefined)
  release(a)
  if (active === a) active = null
  if (!a.cancelled) await invoke('recorder:finished', error).catch(() => undefined)
}

async function start(cmd: { fps: number; microphone: boolean; systemAudio: boolean }): Promise<void> {
  if (active) return
  const tracks: MediaStreamTrack[] = []
  let ctx: AudioContext | null = null
  // The camera opens in parallel with the screen capture; any failure there only drops the webcam file.
  // (Not awaited before getDisplayMedia, so the user activation main granted is still fresh when that runs.)
  const camera: Promise<MediaStream | null> = invoke('settings:get')
    .then((settings) => normalizeWebcam(settings.recording.webcam), () => normalizeWebcam(null))
    .then((cam) => (cam.enabled ? openCamera(cam.deviceId) : null))
    .catch((e: unknown) => { webcamError(errorText(e)); return null })
  try {
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: cmd.fps, max: cmd.fps } },
      audio: cmd.systemAudio
    })
    tracks.push(...display.getTracks())
    const video = display.getVideoTracks()[0]
    if (!video) throw new Error('No video track')

    const systemTracks = display.getAudioTracks()
    let micTracks: MediaStreamTrack[] = []
    if (cmd.microphone) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
        micTracks = mic.getAudioTracks()
        tracks.push(...mic.getTracks())
      } catch {
        micTracks = [] // recording continues without the microphone
      }
    }

    let audioTracks: MediaStreamTrack[] = [...systemTracks, ...micTracks]
    if (systemTracks.length > 0 && micTracks.length > 0) {
      ctx = new AudioContext()
      const dest = ctx.createMediaStreamDestination()
      ctx.createMediaStreamSource(new MediaStream(systemTracks)).connect(dest)
      ctx.createMediaStreamSource(new MediaStream(micTracks)).connect(dest)
      audioTracks = dest.stream.getAudioTracks()
    }

    const stream = new MediaStream([video, ...audioTracks])
    const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m))
    const size = video.getSettings()
    const recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: videoBitrate(size.width ?? 1920, size.height ?? 1080),
      audioBitsPerSecond: 160_000
    })
    const a: Active = { recorder, tracks, ctx, chain: Promise.resolve(), cancelled: false, reported: false, webcam: null }
    active = a

    const camStream = await camera
    if (camStream) {
      try {
        a.webcam = createWebcam(camStream)
      } catch (e) {
        for (const t of camStream.getTracks()) t.stop()
        webcamError(errorText(e))
      }
    }
    if (a.cancelled) { for (const t of camStream?.getTracks() ?? []) t.stop(); return }

    recorder.ondataavailable = (e: BlobEvent): void => {
      if (e.data.size === 0 || a.cancelled) return
      a.chain = a.chain.then(async () => { await invoke('recorder:chunk', await e.data.arrayBuffer()) })
    }
    recorder.onstop = (): void => { void report(a) }
    recorder.onerror = (): void => { void report(a, 'MediaRecorder error') }
    video.addEventListener('ended', () => { if (recorder.state !== 'inactive') recorder.stop() })
    recorder.start(1000)
    if (a.webcam) {
      try { a.webcam.recorder.start(1000) } catch (e) { failWebcam(a.webcam, errorText(e)) }
    }
    // Second status call = "recording really started now" (aligns the cursor track with the first frame).
    void invoke('recorder:status').catch(() => undefined)
  } catch (e) {
    for (const t of tracks) t.stop()
    void camera.then((cam) => { for (const t of cam?.getTracks() ?? []) t.stop() })
    if (active) { active.cancelled = true; release(active) }
    void ctx?.close().catch(() => undefined)
    active = null
    await invoke('recorder:finished', e instanceof Error ? e.message : String(e)).catch(() => undefined)
  }
}

function command(cmd: Parameters<Parameters<typeof on<'recorder:command'>>[1]>[0]): void {
  if (cmd.type === 'start') { void start(cmd); return }
  const a = active
  if (!a) return
  const cam = a.webcam && !a.webcam.failed ? a.webcam.recorder : null
  if (cmd.type === 'stop') {
    if (a.recorder.state !== 'inactive') a.recorder.stop()
    if (cam && cam.state !== 'inactive') cam.stop()
  } else if (cmd.type === 'pause') {
    if (a.recorder.state === 'recording') a.recorder.pause()
    if (cam?.state === 'recording') cam.pause()
  } else if (cmd.type === 'resume') {
    if (a.recorder.state === 'paused') a.recorder.resume()
    if (cam?.state === 'paused') cam.resume()
  }
  else {
    a.cancelled = true
    if (a.recorder.state !== 'inactive') a.recorder.stop()
    release(a)
    active = null
  }
}

export default function RecorderHost(): null {
  useEffect(() => {
    const off = on('recorder:command', command)
    // Registering the listener is the "ready" signal main waits for.
    void invoke('recorder:status').catch(() => undefined)
    return () => {
      off()
      if (active) { active.cancelled = true; release(active); active = null }
    }
  }, [])
  return null
}
