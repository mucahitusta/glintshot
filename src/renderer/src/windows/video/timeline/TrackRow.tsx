// A track row: sticky header (kind icon / drag grip, editable name, hide, lock, mute, solo, volume, delete) and the
// lane holding the clips (drop target, marquee start, context menu).
import { memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Captions, Eye, EyeOff, Film, Layers, Lock, Music, SlidersHorizontal, Trash2, Unlock, Volume2, VolumeX } from 'lucide-react'
import { isVisualTrack, type MediaAsset, type Track, type TrackKind } from '@shared/comp/types'
import { ConfirmDialog, Slider } from '@renderer/ui'
import type { KeyframeRef } from '../store'
import { ops, opsWith, useEditor } from '../store'
import { dropOnLane, isLaneDrag } from './drop'
import { groupOf, HEAD_W } from './geometry'
import { lanePointerDown } from './interact'
import { openLaneMenu } from './menus'
import { ClipView } from './ClipView'
import { setTl, trackDrag, useTl } from './state'
import { rowAt, rowOf, timeAt, view } from './view'
import css from './timeline.module.css'

const KIND_ICON: Record<TrackKind, typeof Film> = { video: Film, overlay: Layers, audio: Music, subtitle: Captions }
const I = { size: 14, strokeWidth: 1.9 } as const

function VolumePopover({ track, anchor, onClose }: { track: Track; anchor: HTMLElement; onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const ref = useRef<HTMLDivElement>(null)
  const r = anchor.getBoundingClientRect()
  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      if (e.target instanceof Node && (ref.current?.contains(e.target) || anchor.contains(e.target))) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); anchor.focus() }
    }
    const scroller = view.el
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    scroller?.addEventListener('scroll', onClose)
    ref.current?.querySelector<HTMLInputElement>('input')?.focus()
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      scroller?.removeEventListener('scroll', onClose)
    }
  }, [anchor, onClose])
  const pct = Math.round(track.volume * 100)
  return (
    <div
      ref={ref} className={css.pop} role="dialog" aria-label={t('track.volume')}
      style={{ left: r.right + 6, top: Math.min(r.top - 8, window.innerHeight - 90) }}
    >
      <div className={css.popTitle}><span>{t('track.volume')}</span><span>{pct}%</span></div>
      <Slider
        value={pct} min={0} max={200} step={1} format={null} aria-label={t('track.volume')}
        onChange={(v) => opsWith(`tl-trackvol-${track.id}`).updateTrack(track.id, { volume: v / 100 })}
      />
    </div>
  )
}

const TrackHeader = memo(function TrackHeader({ track, height, hasAudio }: { track: Track; height: number; hasAudio: boolean }): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [volAnchor, setVolAnchor] = useState<HTMLElement | null>(null)
  const Icon = KIND_ICON[track.kind]
  const kindName = t(`trackKind.${track.kind}`)

  const remove = (): void => {
    if (track.clips.length > 0) setConfirm(true)
    else ops.removeTrack(track.id)
  }

  const startReorder = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const group = groupOf(track.kind)
    const origin = rowOf(track.id)
    if (!origin) return
    let target = origin.index
    trackDrag(e, {
      move: (ev) => {
        const r = rowAt(ev.clientY)
        if (!r || groupOf(r.kind) !== group) return
        target = r.index
        setTl({ trackDrop: target === origin.index ? null : target > origin.index ? r.top + r.height : r.top })
      },
      end: (_ev, moved, cancelled) => {
        setTl({ trackDrop: null })
        if (!moved || cancelled || target === origin.index) return
        const comp = useEditor.getState().comp
        const targetId = view.rows[target]?.trackId
        const to = comp.tracks.findIndex((x) => x.id === targetId)
        if (to >= 0) ops.moveTrack(track.id, to)
      }
    })
  }

  const btn = (label: string, on: boolean, onClick: () => void, icon: React.ReactNode, extra = ''): React.JSX.Element => (
    <button
      type="button" className={`${css.hb} ${on ? extra || css.hbOn : ''}`} aria-label={label} title={label} aria-pressed={on}
      onClick={onClick}
    >
      {icon}
    </button>
  )

  return (
    <div className={css.head} style={{ width: HEAD_W, height: height - 1 }} dir="ltr">
      <button
        type="button" className={css.grip} aria-label={t('track.reorder', { name: track.name })} title={`${kindName} — ${t('track.dragHint')}`}
        onPointerDown={startReorder}
        onKeyDown={(e) => {
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
          e.preventDefault()
          e.stopPropagation()
          const comp = useEditor.getState().comp
          const i = comp.tracks.findIndex((x) => x.id === track.id)
          // display order is reversed: up in the list = higher index
          const j = i + (e.key === 'ArrowUp' ? 1 : -1)
          const other = comp.tracks[j]
          if (other && groupOf(other.kind) === groupOf(track.kind)) ops.moveTrack(track.id, j)
        }}
      >
        <Icon {...I} />
      </button>
      {editing ? (
        <input
          className={css.nameInput} defaultValue={track.name} aria-label={t('track.name')} autoFocus dir="auto"
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            const v = e.currentTarget.value.trim()
            if (v && v !== track.name) ops.updateTrack(track.id, { name: v })
            setEditing(false)
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') e.currentTarget.blur()
            else if (e.key === 'Escape') { e.currentTarget.value = track.name; e.currentTarget.blur() }
          }}
        />
      ) : (
        <button
          type="button" className={css.name} dir="auto" title={t('track.renameHint')} aria-label={t('track.rename', { name: track.name })}
          onDoubleClick={() => setEditing(true)}
          onKeyDown={(e) => { if (e.key === 'F2' || e.key === 'Enter') { e.preventDefault(); setEditing(true) } }}
        >
          {track.name}
        </button>
      )}
      <div className={css.hbs}>
        {isVisualTrack(track.kind) && btn(
          track.hidden ? t('track.show') : t('track.hide'), track.hidden,
          () => ops.updateTrack(track.id, { hidden: !track.hidden }),
          track.hidden ? <EyeOff {...I} /> : <Eye {...I} />, css.hbWarn
        )}
        {btn(
          track.locked ? t('track.unlock') : t('track.lock'), track.locked,
          () => ops.updateTrack(track.id, { locked: !track.locked }),
          track.locked ? <Lock {...I} /> : <Unlock {...I} />, css.hbWarn
        )}
        {hasAudio && btn(
          track.muted ? t('track.unmute') : t('track.mute'), track.muted,
          () => ops.updateTrack(track.id, { muted: !track.muted }),
          track.muted ? <VolumeX {...I} /> : <Volume2 {...I} />, css.hbWarn
        )}
        {hasAudio && btn(t('track.solo'), track.solo, () => ops.updateTrack(track.id, { solo: !track.solo }), <span aria-hidden="true">S</span>)}
        {hasAudio && (
          <button
            type="button" className={`${css.hb} ${volAnchor ? css.hbOn : ''}`} aria-label={t('track.volumeValue', { value: Math.round(track.volume * 100) })}
            title={t('track.volumeValue', { value: Math.round(track.volume * 100) })} aria-expanded={!!volAnchor} aria-haspopup="dialog"
            onClick={(e) => setVolAnchor(volAnchor ? null : e.currentTarget)}
          >
            <SlidersHorizontal {...I} />
          </button>
        )}
        <button type="button" className={`${css.hb} ${css.hbDel}`} aria-label={t('track.delete')} title={t('track.delete')} onClick={remove}>
          <Trash2 {...I} />
        </button>
      </div>
      {volAnchor && <VolumePopover track={track} anchor={volAnchor} onClose={() => setVolAnchor(null)} />}
      <ConfirmDialog
        open={confirm} danger title={t('track.deleteTitle', { name: track.name })}
        message={t('track.deleteMessage', { count: track.clips.length })} confirmLabel={t('track.delete')}
        onCancel={() => setConfirm(false)}
        onConfirm={() => { setConfirm(false); ops.removeTrack(track.id) }}
      />
    </div>
  )
})

export interface TrackRowProps {
  track: Track
  height: number
  width: number
  zoom: number
  hasAudio: boolean
  selectedIds: readonly string[]
  selKf: KeyframeRef | null
  assets: Record<string, MediaAsset>
}

function TrackRowImpl({ track, height, width, zoom, hasAudio, selectedIds, selKf, assets }: TrackRowProps): React.JSX.Element {
  const moving = useTl((s) => s.moving)
  const dropping = useTl((s) => s.drop !== null && view.rows[s.drop.rowIndex]?.trackId === track.id)
  const laneCls = [css.lane, track.hidden && css.laneHidden, track.locked && css.laneLocked, dropping && css.laneOver].filter(Boolean).join(' ')
  return (
    <div className={css.row} style={{ height }} data-track={track.id}>
      <TrackHeader track={track} height={height} hasAudio={hasAudio} />
      <div
        className={laneCls} style={{ width, height: height - 1 }}
        onPointerDown={lanePointerDown}
        onContextMenu={(e) => openLaneMenu(e, timeAt(e.clientX))}
        onDragOver={(e) => {
          if (!isLaneDrag(e.dataTransfer)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          const r = rowOf(track.id)
          if (r) setTl({ drop: { rowIndex: r.index, t: timeAt(e.clientX) } })
        }}
        onDragLeave={(e) => {
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
          setTl({ drop: null })
        }}
        onDrop={(e) => {
          setTl({ drop: null })
          if (!isLaneDrag(e.dataTransfer)) return
          e.preventDefault()
          e.stopPropagation()
          void dropOnLane(e.dataTransfer, track.id, timeAt(e.clientX))
        }}
      >
        {track.clips.map((c) => (
          <ClipView
            key={c.id} clip={c} zoom={zoom} height={height}
            asset={'assetId' in c ? assets[c.assetId] : undefined}
            selected={selectedIds.includes(c.id)} locked={track.locked} moving={moving.includes(c.id)}
            selKf={selKf && selKf.clipId === c.id ? selKf.keyframeId : null}
          />
        ))}
      </div>
    </div>
  )
}

export const TrackRow = memo(TrackRowImpl)
