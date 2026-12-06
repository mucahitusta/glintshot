// mm:ss.mmm formatting and parsing for the cue editor.
import type { Ms } from '@shared/comp/types'

/** mm:ss.mmm (h:mm:ss.mmm past an hour). */
export function formatCueTime(ms: Ms): string {
  const v = Math.max(0, Math.round(ms))
  const h = Math.floor(v / 3600000)
  const m = Math.floor((v % 3600000) / 60000)
  const s = Math.floor((v % 60000) / 1000)
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0')
  return `${h > 0 ? `${h}:${pad(m)}` : pad(m)}:${pad(s)}.${pad(v % 1000, 3)}`
}

/** Parse [h:]mm:ss[.mmm] or plain seconds; null when invalid. */
export function parseCueTime(text: string): Ms | null {
  const s = text.trim().replace(',', '.')
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000)
  const m = /^(?:(\d+):)?(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?$/.exec(s)
  if (!m) return null
  const sec = Number(m[3])
  if (sec >= 60) return null
  return (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + sec) * 1000 + (m[4] ? Number(m[4].padEnd(3, '0')) : 0)
}
