// Transport bar under the viewer: time, play controls, loop, preview volume, zoom and fullscreen.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize, Pause, Play, Repeat, SkipBack, SkipForward, StepBack, StepForward, Volume2, VolumeX } from 'lucide-react'
import { compositionDuration } from '@shared/comp/timing'
import { IconButton, SegmentedControl, Slider } from '@renderer/ui'
import { formatTimecode } from './format'
import { preview } from './preview'
import { useEditor } from './store'
import s from './editor.module.css'

const ICON = { size: 18, strokeWidth: 1.75 } as const

const TimeReadout = memo(function TimeReadout(): React.JSX.Element {
  const playhead = useEditor((st) => st.playhead)
  const fps = useEditor((st) => st.comp.fps)
  const duration = useEditor((st) => compositionDuration(st.comp))
  return (
    <span className={s.time}>
      <span className={s.timeNow}>{formatTimecode(playhead, fps)}</span>
      <span className={s.timeTotal}> / {formatTimecode(duration, fps)}</span>
    </span>
  )
})

export type ViewerZoom = 'fit' | 'actual'

interface Props {
  zoom: ViewerZoom
  onZoom: (z: ViewerZoom) => void
  onFullscreen: () => void
}

function TransportImpl({ zoom, onZoom, onFullscreen }: Props): React.JSX.Element {
  const { t } = useTranslation('video')
  const playing = useEditor((st) => st.playing)
  const loop = useEditor((st) => st.loop)
  const volume = useEditor((st) => st.previewVolume)
  const muted = useEditor((st) => st.previewMuted)
  return (
    <div className={s.transport}>
      <TimeReadout />
      <div className={s.transportMid}>
        <IconButton aria-label={t('transport.start')} onClick={() => preview.seek(0)}><SkipBack {...ICON} /></IconButton>
        <IconButton aria-label={t('transport.prevFrame')} onClick={() => preview.step(-1)}><StepBack {...ICON} /></IconButton>
        <IconButton aria-label={playing ? t('transport.pause') : t('transport.play')} onClick={() => preview.toggle()}>
          {playing ? <Pause {...ICON} /> : <Play {...ICON} />}
        </IconButton>
        <IconButton aria-label={t('transport.nextFrame')} onClick={() => preview.step(1)}><StepForward {...ICON} /></IconButton>
        <IconButton aria-label={t('transport.end')} onClick={() => preview.seek(compositionDuration(useEditor.getState().comp))}><SkipForward {...ICON} /></IconButton>
        <IconButton
          aria-label={t('transport.loop')} aria-pressed={loop} className={loop ? s.toggled : undefined}
          onClick={() => useEditor.getState().setLoop(!loop)}
        >
          <Repeat {...ICON} />
        </IconButton>
      </div>
      <div className={s.transportEnd}>
        <IconButton aria-label={muted ? t('transport.unmute') : t('transport.mute')} onClick={() => useEditor.getState().setPreviewMuted(!muted)}>
          {muted || volume === 0 ? <VolumeX {...ICON} /> : <Volume2 {...ICON} />}
        </IconButton>
        <div className={s.volume}>
          <Slider
            value={muted ? 0 : Math.round(volume * 100)} min={0} max={100} format={null} aria-label={t('transport.volume')}
            onChange={(v) => useEditor.getState().setPreviewVolume(v / 100)}
          />
        </div>
        <SegmentedControl<ViewerZoom>
          className={s.zoomSeg} value={zoom} onChange={onZoom} aria-label={t('viewer.zoom')}
          options={[{ value: 'fit', label: t('viewer.fit') }, { value: 'actual', label: '100%' }]}
        />
        <IconButton aria-label={t('transport.fullscreen')} onClick={onFullscreen}><Maximize {...ICON} /></IconButton>
      </div>
    </div>
  )
}

export const Transport = memo(TransportImpl)
