// Time display helpers.
import type { Ms } from '@shared/comp/types'

/** mm:ss.ff where ff is the frame within the second at `fps` (h:mm:ss.ff past an hour). */
export function formatTimecode(ms: Ms, fps: number): string {
  const f = fps > 0 ? fps : 30
  const totalFrames = Math.max(0, Math.floor((ms * f) / 1000 + 1e-6))
  const fr = totalFrames % Math.round(f)
  const secs = Math.floor(totalFrames / f)
  const s = secs % 60
  const m = Math.floor(secs / 60) % 60
  const h = Math.floor(secs / 3600)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${h > 0 ? `${h}:${pad(m)}` : pad(m)}:${pad(s)}.${pad(fr)}`
}

/** Short duration such as 0:07 or 12:30 (1:02:03 past an hour). */
export function formatDuration(ms: Ms): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

/** File name without folders. */
export const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/** File name without folders and extension. */
export function stem(path: string): string {
  const b = baseName(path)
  const dot = b.lastIndexOf('.')
  return dot > 0 ? b.slice(0, dot) : b
}
