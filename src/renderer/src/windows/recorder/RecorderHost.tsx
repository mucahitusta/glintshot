// Hidden window that owns getDisplayMedia / getUserMedia / MediaRecorder. Main drives it with `recorder:command`.
import { useEffect } from 'react'
import { videoBitrate } from '@shared/recording'
import { invoke, on } from '@renderer/lib/api'

const MIME_CANDIDATES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']

interface Active {
  recorder: MediaRecorder
  tracks: MediaStreamTrack[]
  ctx: AudioContext | null
  chain: Promise<void>
  cancelled: boolean
  reported: boolean
}

let active: Active | null = null

function release(a: Active): void {
  for (const t of a.tracks) t.stop()
  void a.ctx?.close().catch(() => undefined)
}

async function report(a: Active, error?: string): Promise<void> {
  if (a.reported) return
  a.reported = true
  await a.chain.catch(() => undefined)
  release(a)
  if (active === a) active = null
  if (!a.cancelled) await invoke('recorder:finished', error).catch(() => undefined)
}

async function start(cmd: { fps: number; microphone: boolean; systemAudio: boolean }): Promise<void> {
  if (active) return
  const tracks: MediaStreamTrack[] = []
  let ctx: AudioContext | null = null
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
    const a: Active = { recorder, tracks, ctx, chain: Promise.resolve(), cancelled: false, reported: false }
    active = a

    recorder.ondataavailable = (e: BlobEvent): void => {
      if (e.data.size === 0 || a.cancelled) return
      a.chain = a.chain.then(async () => { await invoke('recorder:chunk', await e.data.arrayBuffer()) })
    }
    recorder.onstop = (): void => { void report(a) }
    recorder.onerror = (): void => { void report(a, 'MediaRecorder error') }
    video.addEventListener('ended', () => { if (recorder.state !== 'inactive') recorder.stop() })
    recorder.start(1000)
  } catch (e) {
    for (const t of tracks) t.stop()
    void ctx?.close().catch(() => undefined)
    active = null
    await invoke('recorder:finished', e instanceof Error ? e.message : String(e)).catch(() => undefined)
  }
}

function command(cmd: Parameters<Parameters<typeof on<'recorder:command'>>[1]>[0]): void {
  if (cmd.type === 'start') { void start(cmd); return }
  const a = active
  if (!a) return
  if (cmd.type === 'stop') { if (a.recorder.state !== 'inactive') a.recorder.stop() }
  else if (cmd.type === 'pause') { if (a.recorder.state === 'recording') a.recorder.pause() }
  else if (cmd.type === 'resume') { if (a.recorder.state === 'paused') a.recorder.resume() }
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
