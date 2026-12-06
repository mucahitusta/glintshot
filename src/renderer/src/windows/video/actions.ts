// Editing commands shared by the toolbar, keyboard shortcuts and inspector.
import i18n from '../../i18n'
import { toast } from '@renderer/ui'
import { outputToSourceTime } from '@shared/video/filtergraph'
import { defaultClipRange, defaultRect, deleteSegment, snapToFrame, splitSegmentAt, stepFrame } from '@shared/video/timeline'
import { player, usePlayer } from './player'
import { makeId, useEditor } from './store'

const tr = (key: string): string => i18n.t(key, { ns: 'video' })

/** Split the segment under the playhead at the nearest source frame. */
export function splitAtPlayhead(): void {
  const st = useEditor.getState()
  const p = st.project
  if (!p) return
  const src = snapToFrame(outputToSourceTime(p, usePlayer.getState().outMs), p.fps)
  const id = makeId()
  const next = splitSegmentAt(p.segments, src, id)
  if (!next) { toast('info', tr('toast.cannotSplit')); return }
  st.update((cur) => ({ ...cur, segments: next }))
  st.select({ kind: 'segment', id })
}

export function deleteSelected(): void {
  const st = useEditor.getState()
  const sel = st.selection
  if (!sel || !st.project) return
  if (sel.kind === 'segment') {
    const next = deleteSegment(st.project.segments, sel.id)
    if (!next) { toast('info', tr('toast.cannotDeleteLast')); return }
    st.update((p) => ({ ...p, segments: next }))
  } else if (sel.kind === 'zoom') st.update((p) => ({ ...p, zooms: p.zooms.filter((x) => x.id !== sel.id) }))
  else if (sel.kind === 'blur') st.update((p) => ({ ...p, blurs: p.blurs.filter((x) => x.id !== sel.id) }))
  else st.update((p) => ({ ...p, texts: p.texts.filter((x) => x.id !== sel.id) }))
  st.select(null)
}

export type AddKind = 'zoom' | 'blur' | 'pixelate' | 'text'

/** Add an effect clip at the playhead (about 2 s of output time, centered default rect). */
export function addEffect(kind: AddKind): void {
  const st = useEditor.getState()
  const p = st.project
  if (!p) return
  const range = defaultClipRange(p, usePlayer.getState().outMs)
  const id = makeId()
  if (kind === 'zoom') {
    st.update((cur) => ({ ...cur, zooms: [...cur.zooms, { id, ...range, rect: defaultRect('zoom'), easeMs: 400 }] }))
    st.select({ kind: 'zoom', id })
  } else if (kind === 'text') {
    st.update((cur) => ({
      ...cur,
      texts: [...cur.texts, { id, ...range, text: tr('defaults.text'), x: 0.3, y: 0.42, fontSize: 64, color: '#ffffff', background: '#111827' }]
    }))
    st.select({ kind: 'text', id })
  } else {
    st.update((cur) => ({
      ...cur,
      blurs: [...cur.blurs, { id, ...range, rect: defaultRect('blur'), strength: 60, kind: kind === 'blur' ? 'blur' : 'pixelate' }]
    }))
    st.select({ kind: 'blur', id })
  }
}

export function stepFrames(dir: 1 | -1): void {
  const p = useEditor.getState().project
  if (!p) return
  player.pause()
  player.seekOut(stepFrame(p, usePlayer.getState().outMs, dir))
}

export function seekBy(deltaMs: number): void {
  player.seekOut(usePlayer.getState().outMs + deltaMs)
}
