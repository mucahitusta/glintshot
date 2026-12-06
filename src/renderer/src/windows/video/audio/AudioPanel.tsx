// The Audio panel: add music at the playhead, the project's audio files with a preview player, and the mixer
// (master volume, per-track volume / mute / solo, music tracks and ducking).
import { memo, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Headphones, Music, Play, Plus, Square, Volume2, VolumeX } from 'lucide-react'
import type { AudioSettings, Composition, MediaAsset, Track } from '@shared/comp/types'
import { Button, Checkbox, IconButton, Slider, Toggle, toast } from '@renderer/ui'
import { invoke } from '../../../lib/api'
import { addAssetsToTimeline, addImported } from '../document'
import { formatDuration } from '../format'
import { mediaUrl } from '../media'
import { opsWith, ops, useEditor } from '../store'
import s from '../subs/panel.module.css'

const pct = (v: number): string => `${Math.round(v * 100)}%`

/* ------------------------------------------------------------------ preview player */

let player: HTMLAudioElement | null = null

function stopPlayer(): void {
  if (!player) return
  player.pause()
  player.removeAttribute('src')
  player.load()
  player = null
}

/* ------------------------------------------------------------------ helpers */

function setAudio(patch: Partial<AudioSettings>, key: string): void {
  const st = useEditor.getState()
  st.commit({ ...st.comp, audio: { ...st.comp.audio, ...patch } }, { coalesceKey: key })
}

function setDucking(patch: Partial<AudioSettings['ducking']>, key?: string): void {
  const st = useEditor.getState()
  const audio = st.comp.audio
  st.commit({ ...st.comp, audio: { ...audio, ducking: { ...audio.ducking, ...patch } } }, key ? { coalesceKey: key } : undefined)
}

/** Tracks that can make sound: video and audio tracks, and overlay tracks holding video clips. */
function soundTracks(comp: Composition): Track[] {
  return comp.tracks.filter((tr) => tr.kind === 'video' || tr.kind === 'audio' || (tr.kind === 'overlay' && tr.clips.some((c) => c.type === 'video')))
}

/** Audio tracks holding audio clips: the automatic choice of music tracks for ducking. */
const guessMusicTracks = (comp: Composition): string[] =>
  comp.tracks.filter((tr) => tr.kind === 'audio' && tr.clips.some((c) => c.type === 'audio')).map((tr) => tr.id)

/** Import files with the media dialog and put the audio ones on an audio track at the playhead. */
async function addMusic(): Promise<void> {
  const items = await invoke('comp:importMedia')
  const audio = items.filter((it) => it.asset.kind === 'audio')
  if (items.length > 0 && audio.length === 0) throw new Error('notAudio')
  addImported(audio, useEditor.getState().playhead)
}

/* ------------------------------------------------------------------ rows */

const AssetRow = memo(function AssetRow({ asset, playing, onToggle }: {
  asset: MediaAsset; playing: boolean; onToggle: (asset: MediaAsset) => void
}): React.JSX.Element {
  const { t } = useTranslation('vsubs')
  return (
    <div className={s.item}>
      <IconButton size="sm" aria-label={playing ? t('audio.stopPreview') : t('audio.preview', { name: asset.name })} onClick={() => onToggle(asset)}>
        {playing ? <Square size={13} strokeWidth={2} /> : <Play size={14} strokeWidth={2} />}
      </IconButton>
      <span className={s.itemName} title={asset.name}>{asset.name}</span>
      <span className={s.itemMeta}>{formatDuration(asset.durationMs)}</span>
      <IconButton size="sm" aria-label={t('audio.addToTimeline', { name: asset.name })} onClick={() => addAssetsToTimeline([asset.id])}>
        <Plus size={14} strokeWidth={2} />
      </IconButton>
    </div>
  )
})

const TrackRow = memo(function TrackRow({ track, music }: { track: Track; music: boolean }): React.JSX.Element {
  const { t } = useTranslation('vsubs')
  return (
    <div className={s.track}>
      <div className={s.trackHead}>
        <span className={s.rowLabel} title={track.name}>{track.name}</span>
        <IconButton
          size="sm" aria-label={track.muted ? t('audio.unmute') : t('audio.mute')} aria-pressed={track.muted}
          className={track.muted ? s.toggleOn : undefined} onClick={() => ops.updateTrack(track.id, { muted: !track.muted })}
        >
          {track.muted ? <VolumeX size={14} strokeWidth={1.75} /> : <Volume2 size={14} strokeWidth={1.75} />}
        </IconButton>
        <IconButton
          size="sm" aria-label={track.solo ? t('audio.unsolo') : t('audio.solo')} aria-pressed={track.solo}
          className={track.solo ? s.toggleOn : undefined} onClick={() => ops.updateTrack(track.id, { solo: !track.solo })}
        >
          <Headphones size={14} strokeWidth={1.75} />
        </IconButton>
      </div>
      <Slider
        aria-label={t('audio.volume', { name: track.name })} min={0} max={2} step={0.01} value={track.volume} format={pct}
        disabled={track.muted} onChange={(v) => opsWith(`vsubs-vol:${track.id}`).updateTrack(track.id, { volume: v })}
      />
      <Checkbox
        className={s.check} checked={music} label={t('audio.isMusic')} title={t('audio.isMusicHint')}
        onChange={(on) => {
          const ids = useEditor.getState().comp.audio.ducking.musicTrackIds
          setDucking({ musicTrackIds: on ? [...ids.filter((id) => id !== track.id), track.id] : ids.filter((id) => id !== track.id) })
        }}
      />
    </div>
  )
})

/* ------------------------------------------------------------------ panel */

export function AudioPanel(): React.JSX.Element {
  const { t } = useTranslation('vsubs')
  const comp = useEditor((st) => st.comp)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const assets = useMemo(
    () => Object.values(comp.assets).filter((a) => a.kind === 'audio').sort((a, b) => a.name.localeCompare(b.name)),
    [comp.assets]
  )
  const tracks = soundTracks(comp)
  const { masterVolume, ducking } = comp.audio
  const music = new Set(ducking.musicTrackIds)

  useEffect(() => () => stopPlayer(), [])

  const toggle = (asset: MediaAsset): void => {
    const was = playingId === asset.id
    stopPlayer()
    setPlayingId(null)
    if (was) return
    const el = new Audio(mediaUrl(asset.path))
    player = el
    el.onended = () => { if (player === el) { player = null; setPlayingId(null) } }
    el.onerror = () => {
      if (player !== el) return
      player = null
      setPlayingId(null)
      toast('error', t('audio.previewError'))
    }
    void el.play().catch(() => undefined)
    setPlayingId(asset.id)
  }

  const onAddMusic = async (): Promise<void> => {
    setAdding(true)
    try {
      await addMusic()
    } catch (e) {
      toast('error', e instanceof Error && e.message === 'notAudio' ? t('audio.notAudio') : t('audio.importError'))
    } finally {
      setAdding(false)
    }
  }

  const onDucking = (on: boolean): void => {
    const ids = ducking.musicTrackIds.filter((id) => comp.tracks.some((tr) => tr.id === id))
    setDucking({ enabled: on, musicTrackIds: on && ids.length === 0 ? guessMusicTracks(comp) : ids })
  }

  return (
    <div className={s.stack}>
      <Button block variant="secondary" loading={adding} icon={<Music size={16} strokeWidth={1.75} />} onClick={() => void onAddMusic()}>
        {t('audio.addMusic')}
      </Button>

      <div className={s.group}>
        <h3 className={s.groupTitle}>{t('audio.music')}</h3>
        {assets.length === 0
          ? <p className={s.empty}>{t('audio.noMusic')}</p>
          : assets.map((a) => <AssetRow key={a.id} asset={a} playing={playingId === a.id} onToggle={toggle} />)}
      </div>

      <div className={s.group}>
        <h3 className={s.groupTitle}>{t('audio.mixer')}</h3>
        <div className={s.field}>
          <span id="vsubs-master">{t('audio.master')}</span>
          <Slider aria-labelledby="vsubs-master" min={0} max={2} step={0.01} value={masterVolume} format={pct}
            onChange={(v) => setAudio({ masterVolume: v }, 'vsubs-master')} />
        </div>
        {tracks.length === 0
          ? <p className={s.empty}>{t('audio.noTracks')}</p>
          : tracks.map((tr) => <TrackRow key={tr.id} track={tr} music={music.has(tr.id)} />)}
      </div>

      <div className={s.group}>
        <div className={s.row}>
          <span id="vsubs-duck" className={s.rowLabel}>{t('audio.ducking')}</span>
          <Toggle aria-labelledby="vsubs-duck" checked={ducking.enabled} onChange={onDucking} />
        </div>
        <p className={s.hint}>{t('audio.duckingHint')}</p>
        {ducking.enabled && (
          <>
            <div className={s.field}>
              <span id="vsubs-duck-db">{t('audio.duckingAmount')}</span>
              <Slider aria-labelledby="vsubs-duck-db" min={-30} max={0} step={1} value={ducking.amountDb} format={(v) => `${v} dB`}
                onChange={(v) => setDucking({ amountDb: v }, 'vsubs-duck-db')} />
            </div>
            {ducking.musicTrackIds.length === 0 && <p className={s.error}>{t('audio.duckingNoMusic')}</p>}
          </>
        )}
      </div>
    </div>
  )
}
