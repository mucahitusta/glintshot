// The Subtitles panel: automatic subtitles, import / export (SRT, VTT), burn-in toggle, quick style and the cue list
// of the first subtitle track (click = seek, the cue under the playhead is highlighted).
import { memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileDown, FileUp, Plus, Trash2 } from 'lucide-react'
import { createSubtitleClip } from '@shared/comp/factory'
import { addTrack, nextTrack, updateTrack } from '@shared/comp/ops'
import { parseSrt, parseVtt, toSrt, toVtt, type Cue } from '@shared/comp/subtitles'
import { MIN_CLIP_MS, type Composition, type Ms, type SubtitleClip, type SubtitleStyle } from '@shared/comp/types'
import { Button, IconButton, SegmentedControl, Slider, Toggle, toast } from '@renderer/ui'
import { preview } from '../preview'
import { opsWith, ops, useEditor } from '../store'
import { AutoSubtitles } from './AutoSubtitles'
import { ReplaceDialog, type CueMergeMode } from './ReplaceDialog'
import { formatCueTime, parseCueTime } from './time'
import { applyCues, primarySubtitleTrack, trackCues } from './transcribe'
import s from './panel.module.css'

const NEW_CUE_MS = 2000
const SUB_BG = 'rgba(0,0,0,0.6)'

const cueClips = (comp: Composition): SubtitleClip[] =>
  primarySubtitleTrack(comp)?.clips.filter((c): c is SubtitleClip => c.type === 'subtitle') ?? []

/** Id of the cue under the playhead (on the primary subtitle track). */
function activeCueId(comp: Composition, t: Ms): string | null {
  for (const c of cueClips(comp)) if (t >= c.start && t < c.start + c.duration) return c.id
  return null
}

/* ------------------------------------------------------------------ cue row */

function TimeInput({ value, label, onCommit }: { value: Ms; label: string; onCommit: (v: Ms) => void }): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const bad = draft !== null && parseCueTime(draft) === null
  const commit = (): void => {
    if (draft === null) return
    const v = parseCueTime(draft)
    setDraft(null)
    if (v !== null && v !== value) onCommit(v)
  }
  return (
    <input
      className={`${s.time} ${bad ? s.timeBad : ''}`} aria-label={label} aria-invalid={bad || undefined} spellCheck={false}
      value={draft ?? formatCueTime(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'Escape') { e.preventDefault(); setDraft(null) }
      }}
    />
  )
}

interface CueRowProps { clip: SubtitleClip; prevEnd: Ms; nextStart: Ms; active: boolean }

const CueRow = memo(function CueRow({ clip, prevEnd, nextStart, active }: CueRowProps): React.JSX.Element {
  const { t } = useTranslation('vsubs')
  const ref = useRef<HTMLDivElement>(null)
  const end = clip.start + clip.duration

  useEffect(() => {
    if (active && useEditor.getState().playing) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const setStart = (v: Ms): void => {
    const start = Math.min(Math.max(prevEnd, v), end - MIN_CLIP_MS)
    ops.updateClip(clip.id, { start, duration: end - start })
  }
  const setEnd = (v: Ms): void => {
    const e = Math.max(clip.start + MIN_CLIP_MS, Math.min(nextStart, v))
    ops.updateClip(clip.id, { duration: e - clip.start })
  }

  return (
    <div
      ref={ref} className={`${s.cue} ${active ? s.cueActive : ''}`} aria-current={active || undefined}
      onClick={() => preview.seek(clip.start)}
    >
      <div className={s.cueTimes}>
        <TimeInput value={clip.start} label={`${t('subs.start')} (${t('subs.timeFormat')})`} onCommit={setStart} />
        <TimeInput value={end} label={`${t('subs.end')} (${t('subs.timeFormat')})`} onCommit={setEnd} />
        <IconButton size="sm" aria-label={t('subs.delete')} onClick={(e) => { e.stopPropagation(); ops.deleteClips([clip.id]) }}>
          <Trash2 size={14} strokeWidth={1.75} />
        </IconButton>
      </div>
      <textarea
        className={s.text} aria-label={t('subs.text')} rows={2} value={clip.text}
        onChange={(e) => opsWith(`vsubs-text:${clip.id}`).updateClip(clip.id, { text: e.target.value })}
      />
    </div>
  )
})

/* ------------------------------------------------------------------ helpers */

function download(text: string, name: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const safeName = (name: string): string => name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'subtitles'

/** Add a NEW_CUE_MS cue at the playhead (after the cue under it), shortened to fit before the next cue. */
function addCueAtPlayhead(): boolean {
  const st = useEditor.getState()
  let comp = st.comp
  let track = primarySubtitleTrack(comp)
  if (!track) {
    track = nextTrack(comp, 'subtitle')
    comp = addTrack(comp, track)
  }
  if (track.locked) return false
  const clips = cueClips(comp)
  const under = clips.find((c) => st.playhead >= c.start && st.playhead < c.start + c.duration)
  const start = under ? under.start + under.duration : st.playhead
  const next = clips.find((c) => c.start >= start)
  const end = Math.min(start + NEW_CUE_MS, next ? next.start : Infinity)
  if (end - start < MIN_CLIP_MS * 3) return false
  const trackId = track.id
  const clip = createSubtitleClip('', start, end - start, trackId)
  st.commit({ ...comp, tracks: comp.tracks.map((tr) => (tr.id === trackId ? { ...tr, clips: [...tr.clips, clip].sort((a, b) => a.start - b.start) } : tr)) })
  useEditor.getState().select([clip.id])
  return true
}

/* ------------------------------------------------------------------ panel */

export function SubtitlesPanel(): React.JSX.Element {
  const { t } = useTranslation('vsubs')
  const comp = useEditor((st) => st.comp)
  const activeId = useEditor((st) => activeCueId(st.comp, st.playhead))
  const fileRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<Cue[] | null>(null)

  const track = primarySubtitleTrack(comp)
  const clips = cueClips(comp)
  const subTracks = comp.tracks.filter((tr) => tr.kind === 'subtitle')
  const burnIn = subTracks.length > 0 && subTracks.every((tr) => !tr.hidden)
  const style = comp.subtitleStyle

  const setStyle = (patch: Partial<SubtitleStyle>, key: string): void => {
    const st = useEditor.getState()
    st.commit({ ...st.comp, subtitleStyle: { ...st.comp.subtitleStyle, ...patch } }, { coalesceKey: key })
  }

  const setBurnIn = (on: boolean): void => {
    const st = useEditor.getState()
    let next = st.comp
    for (const tr of next.tracks) if (tr.kind === 'subtitle') next = updateTrack(next, tr.id, { hidden: !on })
    st.commit(next)
  }

  const place = (cues: Cue[], mode: CueMergeMode): void => {
    setPending(null)
    if (applyCues(cues, mode)) toast('success', t('subs.imported', { count: cues.length }))
    else toast('error', t('subs.locked'))
  }

  const onFile = async (file: File): Promise<void> => {
    try {
      const text = await file.text()
      const cues = /\.vtt$/i.test(file.name) || /^\s*WEBVTT/.test(text) ? parseVtt(text) : parseSrt(text)
      if (cues.length === 0) { toast('error', t('subs.importEmpty')); return }
      if (trackCues(useEditor.getState().comp).length > 0) setPending(cues)
      else place(cues, 'replace')
    } catch {
      toast('error', t('subs.importError'))
    }
  }

  const exportAs = (format: 'srt' | 'vtt'): void => {
    const cues = trackCues(useEditor.getState().comp)
    const name = `${safeName(comp.name)}.${format}`
    if (format === 'srt') download(toSrt(cues), name, 'application/x-subrip')
    else download(toVtt(cues), name, 'text/vtt')
  }

  return (
    <div className={s.stack}>
      <AutoSubtitles />

      <div className={s.group}>
        <div className={s.actions}>
          <Button size="sm" variant="secondary" icon={<Plus size={14} strokeWidth={1.75} />} title={t('subs.addCueHint')}
            onClick={() => { if (!addCueAtPlayhead()) toast('error', track?.locked ? t('subs.locked') : t('subs.noRoom')) }}>
            {t('subs.addCue')}
          </Button>
          <Button size="sm" variant="secondary" icon={<FileUp size={14} strokeWidth={1.75} />} title={t('subs.importHint')}
            onClick={() => fileRef.current?.click()}>
            {t('subs.import')}
          </Button>
        </div>
        <div className={s.actions}>
          <Button size="sm" variant="secondary" icon={<FileDown size={14} strokeWidth={1.75} />} disabled={clips.length === 0}
            title={t('subs.exportHint', { format: 'SRT' })} onClick={() => exportAs('srt')}>
            {t('subs.exportSrt')}
          </Button>
          <Button size="sm" variant="secondary" icon={<FileDown size={14} strokeWidth={1.75} />} disabled={clips.length === 0}
            title={t('subs.exportHint', { format: 'VTT' })} onClick={() => exportAs('vtt')}>
            {t('subs.exportVtt')}
          </Button>
        </div>
        <input
          ref={fileRef} type="file" accept=".srt,.vtt" className={s.hidden} tabIndex={-1} aria-hidden="true"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void onFile(f)
          }}
        />
        {track?.locked && <p className={s.hint}>{t('subs.locked')}</p>}
      </div>

      <div className={s.group}>
        <div className={s.row}>
          <span id="vsubs-burn" className={s.rowLabel}>{t('subs.burnIn')}</span>
          <Toggle aria-labelledby="vsubs-burn" checked={burnIn} disabled={subTracks.length === 0} onChange={setBurnIn} />
        </div>
        <p className={s.hint}>{t('subs.burnInHint')}</p>
      </div>

      <div className={s.group}>
        <h3 className={s.groupTitle}>{t('subs.style')}</h3>
        <div className={s.field}>
          <span id="vsubs-size">{t('subs.size')}</span>
          <Slider aria-labelledby="vsubs-size" min={20} max={110} value={style.fontSize}
            onChange={(v) => setStyle({ fontSize: v }, 'vsubs-size')} />
        </div>
        <div className={s.field}>
          <span>{t('subs.position')}</span>
          <SegmentedControl<SubtitleStyle['position']>
            aria-label={t('subs.position')} value={style.position} onChange={(v) => setStyle({ position: v }, 'vsubs-pos')}
            options={[{ value: 'top', label: t('subs.top') }, { value: 'bottom', label: t('subs.bottom') }]}
          />
        </div>
        <div className={s.row}>
          <span id="vsubs-bg" className={s.rowLabel}>{t('subs.background')}</span>
          <Toggle aria-labelledby="vsubs-bg" checked={style.background !== null}
            onChange={(on) => setStyle({ background: on ? SUB_BG : null }, 'vsubs-bg')} />
        </div>
      </div>

      <div className={s.group}>
        <h3 className={s.groupTitle}>{t('subs.cues')}</h3>
        {clips.length === 0
          ? <p className={s.empty}>{t('subs.empty')}</p>
          : (
            <div className={s.cues}>
              {clips.map((c, i) => (
                <CueRow
                  key={c.id} clip={c} active={c.id === activeId}
                  prevEnd={i > 0 ? clips[i - 1].start + clips[i - 1].duration : 0}
                  nextStart={i + 1 < clips.length ? clips[i + 1].start : Infinity}
                />
              ))}
            </div>
          )}
      </div>

      <ReplaceDialog count={pending ? trackCues(comp).length : null} onChoose={(m) => pending && place(pending, m)} onCancel={() => setPending(null)} />
    </div>
  )
}
