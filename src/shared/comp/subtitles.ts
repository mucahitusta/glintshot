// SRT / WebVTT parsing and formatting, subtitle clips <-> cues, and grouping transcription words into cues.
import { createSubtitleClip } from './factory'
import { addTrack, nextTrack } from './ops'
import { clipEnd } from './timing'
import { MIN_CLIP_MS, type Composition, type Ms } from './types'

export interface Cue { start: Ms; end: Ms; text: string }
export interface Word { text: string; start: Ms; end: Ms }

const TIME_RE = /(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?/
const ARROW_RE = new RegExp(`${TIME_RE.source}\\s*-->\\s*${TIME_RE.source}`)

function toMs(h: string | undefined, m: string, s: string, f: string | undefined): Ms {
  const frac = f ? Number(f.padEnd(3, '0')) : 0
  return (Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s)) * 1000 + frac
}

const normalize = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, '\n')

/** Parse cue blocks (shared by SRT and VTT); `clean` post-processes the text lines. */
function parseBlocks(text: string, clean: (s: string) => string): Cue[] {
  const out: Cue[] = []
  for (const block of normalize(text).split(/\n[ \t]*\n/)) {
    const lines = block.split('\n')
    const i = lines.findIndex((l) => l.includes('-->'))
    if (i < 0) continue
    const m = ARROW_RE.exec(lines[i])
    if (!m) continue
    const start = toMs(m[1], m[2], m[3], m[4])
    const end = toMs(m[5], m[6], m[7], m[8])
    const body = clean(lines.slice(i + 1).join('\n')).trim()
    if (end > start && body) out.push({ start, end, text: body })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Parse SRT (tolerates BOM, CRLF, comma or dot millis, multi-line text, missing indices). */
export function parseSrt(text: string): Cue[] {
  return parseBlocks(text, (s) => s)
}

/** Parse WebVTT (header, NOTE/STYLE blocks, cue ids and settings are skipped; inline tags are stripped). */
export function parseVtt(text: string): Cue[] {
  return parseBlocks(text, (s) => s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))
}

const pad = (n: number, w = 2): string => String(Math.floor(n)).padStart(w, '0')

function stamp(ms: Ms, sep: ',' | '.'): string {
  const v = Math.max(0, Math.round(ms))
  return `${pad(v / 3600000)}:${pad((v % 3600000) / 60000)}:${pad((v % 60000) / 1000)}${sep}${pad(v % 1000, 3)}`
}

/** Format cues as SRT. */
export function toSrt(items: readonly Cue[]): string {
  return items.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`).join('\n')
}

/** Format cues as WebVTT. */
export function toVtt(items: readonly Cue[]): string {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `WEBVTT\n\n${items.map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${esc(c.text)}\n`).join('\n')}`
}

/**
 * Replace the contents of a subtitle track with clips for `cues` (overlapping cues are trimmed to the next start).
 * Uses `trackId`, else the first subtitle track, else a new one. Locked tracks are left untouched.
 */
export function subtitleClipsFromCues(comp: Composition, cues: readonly Cue[], trackId?: string): Composition {
  let out = comp
  let track = trackId
    ? out.tracks.find((t) => t.id === trackId && t.kind === 'subtitle')
    : out.tracks.find((t) => t.kind === 'subtitle')
  if (!track) {
    track = nextTrack(out, 'subtitle')
    out = addTrack(out, track)
  }
  if (track.locked) return comp
  const sorted = cues.filter((c) => c.end > c.start && c.text.trim()).slice().sort((a, b) => a.start - b.start)
  const id = track.id
  const clips = sorted.flatMap((c, i) => {
    const end = i + 1 < sorted.length ? Math.min(c.end, sorted[i + 1].start) : c.end
    const start = Math.max(0, c.start)
    return end - start >= MIN_CLIP_MS / 2 ? [createSubtitleClip(c.text.trim(), start, end - start, id)] : []
  })
  return { ...out, tracks: out.tracks.map((t) => (t.id === id ? { ...t, clips } : t)) }
}

/** Cues of all visible subtitle tracks, sorted by start. */
export function cuesFromComposition(comp: Composition): Cue[] {
  const out: Cue[] = []
  for (const t of comp.tracks) {
    if (t.kind !== 'subtitle' || t.hidden) continue
    for (const c of t.clips) if (c.type === 'subtitle') out.push({ start: c.start, end: clipEnd(c), text: c.text })
  }
  return out.sort((a, b) => a.start - b.start)
}

export interface CueGroupingOptions { maxChars: number; maxDurationMs: Ms; gapMs: Ms }

/** Group transcription words into readable cues (breaks on length, duration, pauses and sentence ends). */
export function cuesFromWords(words: readonly Word[], opts: Partial<CueGroupingOptions> = {}): Cue[] {
  const maxChars = opts.maxChars ?? 42
  const maxDur = opts.maxDurationMs ?? 5000
  const gap = opts.gapMs ?? 600
  const out: Cue[] = []
  let cur: Cue | null = null
  let sentenceEnded = false
  for (const w of words.slice().sort((a, b) => a.start - b.start)) {
    const text = w.text.trim()
    if (!text) continue
    const joined: string = cur ? `${cur.text} ${text}` : text
    const breakHere = cur !== null && (
      joined.length > maxChars || w.end - cur.start > maxDur || w.start - cur.end > gap ||
      (sentenceEnded && cur.text.length >= maxChars / 3)
    )
    if (cur && !breakHere) {
      cur = { start: cur.start, end: Math.max(cur.end, w.end), text: joined }
    } else {
      if (cur) out.push(cur)
      cur = { start: w.start, end: Math.max(w.start, w.end), text }
    }
    sentenceEnded = /[.!?…]["')\]]?$/.test(text)
  }
  if (cur) out.push(cur)
  return out
}
