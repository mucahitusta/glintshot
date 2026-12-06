import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Pause, Play, Repeat, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { outputDurationMs } from '@shared/video/filtergraph'
import { formatTime } from '@shared/video/timeline'
import { IconButton } from '@renderer/ui'
import { stepFrames } from './actions'
import { player, usePlayer } from './player'
import { useEditor } from './store'
import s from './video.module.css'

function TimeReadout(): React.JSX.Element {
  const outMs = usePlayer((st) => st.outMs)
  const project = useEditor((st) => st.project)
  const total = project ? outputDurationMs(project) : 0
  return (
    <div className={s.time} aria-live="off">
      <span className={s.timeNow}>{formatTime(outMs)}</span>
      <span className={s.timeTotal}> / {formatTime(total)}</span>
    </div>
  )
}

export function Controls(): React.JSX.Element {
  const { t } = useTranslation('video')
  const playing = usePlayer((st) => st.playing)
  const loop = usePlayer((st) => st.loop)
  const muted = useEditor((st) => st.project?.muted ?? false)
  const hasAudio = useEditor((st) => st.project?.hasAudio ?? false)
  const icon = { size: 18, strokeWidth: 1.75 }
  return (
    <div className={s.controls}>
      <TimeReadout />
      <div className={s.transport}>
        <IconButton aria-label={`${t('controls.start')} (Home)`} onClick={() => player.seekOut(0)}><SkipBack {...icon} /></IconButton>
        <IconButton aria-label={`${t('controls.prevFrame')} (←)`} onClick={() => stepFrames(-1)}><ChevronLeft {...icon} /></IconButton>
        <IconButton
          aria-label={`${playing ? t('controls.pause') : t('controls.play')} (Space)`} variant="primary" className={s.playBtn}
          onClick={() => player.toggle()}
        >
          {playing ? <Pause {...icon} /> : <Play {...icon} />}
        </IconButton>
        <IconButton aria-label={`${t('controls.nextFrame')} (→)`} onClick={() => stepFrames(1)}><ChevronRight {...icon} /></IconButton>
        <IconButton aria-label={`${t('controls.end')} (End)`} onClick={() => player.seekOut(player.total())}><SkipForward {...icon} /></IconButton>
      </div>
      <div className={s.controlsEnd}>
        <IconButton aria-label={t('controls.loop')} aria-pressed={loop} className={loop ? s.toggled : ''} onClick={() => player.setLoop(!loop)}>
          <Repeat {...icon} />
        </IconButton>
        <IconButton
          aria-label={muted ? t('controls.unmute') : t('controls.mute')} aria-pressed={muted} disabled={!hasAudio}
          className={muted ? s.toggled : ''} onClick={() => useEditor.getState().update((p) => ({ ...p, muted: !p.muted }))}
        >
          {muted || !hasAudio ? <VolumeX {...icon} /> : <Volume2 {...icon} />}
        </IconButton>
      </div>
    </div>
  )
}
