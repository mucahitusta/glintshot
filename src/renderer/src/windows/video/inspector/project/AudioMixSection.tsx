// Composition audio: master volume and ducking of music tracks under voice.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Toggle } from '@renderer/ui'
import type { AudioSettings, Composition, DuckingSettings } from '@shared/comp/types'
import { NumberField } from '../../NumberField'
import { editComp, editKey } from '../anim'
import { Check, SliderNumber } from '../controls'
import s from '../inspector.module.css'

function patchAudio(prop: string, patch: Partial<AudioSettings>): void {
  editComp(editKey(null, `audio.${prop}`), (c) => ({ ...c, audio: { ...c.audio, ...patch } }))
}
function patchDuck(prop: string, patch: Partial<DuckingSettings>): void {
  editComp(editKey(null, `duck.${prop}`), (c) => ({ ...c, audio: { ...c.audio, ducking: { ...c.audio.ducking, ...patch } } }))
}

function AudioMixSectionImpl({ comp }: { comp: Composition }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const a = comp.audio
  const d = a.ducking
  const audioTracks = comp.tracks.filter((tr) => tr.kind === 'audio')
  const toggleMusic = (id: string, on: boolean): void => {
    const ids = on ? [...d.musicTrackIds.filter((x) => x !== id), id] : d.musicTrackIds.filter((x) => x !== id)
    patchDuck('music', { musicTrackIds: ids })
  }
  return (
    <>
      <SliderNumber
        label={t('audio.master')} unit="%" step={1} precision={0} min={0} max={200} value={a.masterVolume * 100}
        onChange={(v) => patchAudio('master', { masterVolume: v / 100 })}
      />
      <div className={s.row}>
        <span className={s.rowLabel}>{t('audio.ducking')}</span>
        <div className={s.rowEnd}><Toggle checked={d.enabled} aria-label={t('audio.ducking')} onChange={(v) => patchDuck('enabled', { enabled: v })} /></div>
      </div>
      {d.enabled && (
        <>
          <p className={s.hint}>{t('audio.duckingHint')}</p>
          <SliderNumber label={t('audio.amount')} unit="dB" step={1} precision={0} min={-40} max={0} value={d.amountDb} onChange={(v) => patchDuck('amount', { amountDb: v })} />
          <div className={s.sub}>{t('audio.musicTracks')}</div>
          {audioTracks.length === 0 && <p className={s.hint}>{t('audio.noAudioTracks')}</p>}
          {audioTracks.map((tr) => (
            <Check key={tr.id} label={tr.name} checked={d.musicTrackIds.includes(tr.id)} onChange={(v) => toggleMusic(tr.id, v)} />
          ))}
          <div className={s.grid2}>
            <NumberField label={t('audio.attack')} unit="ms" step={10} precision={0} min={0} max={5000} value={d.attackMs} onChange={(v) => patchDuck('attack', { attackMs: v })} />
            <NumberField label={t('audio.release')} unit="ms" step={10} precision={0} min={0} max={5000} value={d.releaseMs} onChange={(v) => patchDuck('release', { releaseMs: v })} />
          </div>
        </>
      )}
    </>
  )
}

export const AudioMixSection = memo(AudioMixSectionImpl)
