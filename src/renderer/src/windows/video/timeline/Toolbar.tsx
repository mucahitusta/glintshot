// Timeline toolbar: split / delete / ripple delete, snapping, add track, time display and zoom controls.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Magnet, Maximize2, Plus, Scissors, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { nextTrack } from '@shared/comp/ops'
import { compositionDuration } from '@shared/comp/timing'
import type { TrackKind } from '@shared/comp/types'
import { Button, IconButton, Slider, Tooltip } from '@renderer/ui'
import { deleteSelected, rippleDeleteSelected, splitAtPlayhead, zoomTimeline } from '../actions'
import { formatTimecode } from '../format'
import { MAX_TIMELINE_ZOOM, MIN_TIMELINE_ZOOM, ops, useEditor } from '../store'
import { sliderToZoom, zoomToSlider } from './geometry'
import { openMenu } from './state'
import css from './timeline.module.css'

const ICON = { size: 16, strokeWidth: 1.75 } as const
const TRACK_KINDS: readonly TrackKind[] = ['video', 'overlay', 'audio', 'subtitle']

function TimeDisplay(): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const playhead = useEditor((s) => s.playhead)
  const fps = useEditor((s) => s.comp.fps)
  const duration = useEditor((s) => compositionDuration(s.comp))
  return (
    <span className={css.time} aria-label={t('toolbar.time')} role="timer">
      <b>{formatTimecode(playhead, fps)}</b> / {formatTimecode(duration, fps)}
    </span>
  )
}

function Tip({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return <Tooltip label={label} placement="bottom">{children}</Tooltip>
}

export const Toolbar = memo(function Toolbar({ onFit }: { onFit: () => void }): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const snapping = useEditor((s) => s.snapping)
  const zoom = useEditor((s) => s.timelineZoom)
  const hasSel = useEditor((s) => s.selection.clipIds.length > 0)

  const addTrackMenu = (e: React.MouseEvent<HTMLButtonElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    openMenu({ clientX: r.left, clientY: r.bottom + 4 }, t('toolbar.addTrack'), TRACK_KINDS.map((k) => ({
      id: k, label: t(`trackKind.${k}`),
      onSelect: () => { ops.addTrack(nextTrack(useEditor.getState().comp, k)) }
    })))
  }

  return (
    <div className={css.bar} role="toolbar" aria-label={t('toolbar.label')}>
      <Tip label={t('toolbar.split')}>
        <IconButton aria-label={t('toolbar.split')} title="" size="sm" onClick={splitAtPlayhead}><Scissors {...ICON} /></IconButton>
      </Tip>
      <Tip label={t('toolbar.delete')}>
        <IconButton aria-label={t('toolbar.delete')} title="" size="sm" disabled={!hasSel} onClick={deleteSelected}><Trash2 {...ICON} /></IconButton>
      </Tip>
      <Tip label={t('toolbar.rippleDelete')}>
        <IconButton aria-label={t('toolbar.rippleDelete')} title="" size="sm" disabled={!hasSel} onClick={rippleDeleteSelected}>
          <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 4h5v8H2zM9 8h5M11.5 5.5 9 8l2.5 2.5" />
          </svg>
        </IconButton>
      </Tip>
      <span className={css.sep} />
      <Tip label={t('toolbar.snapping')}>
        <IconButton
          aria-label={t('toolbar.snapping')} title="" aria-pressed={snapping} size="sm" className={snapping ? css.on : undefined}
          onClick={() => useEditor.getState().setSnapping(!snapping)}
        >
          <Magnet {...ICON} />
        </IconButton>
      </Tip>
      <Button variant="ghost" size="sm" className={css.addBtn} aria-haspopup="menu" onClick={addTrackMenu} icon={<Plus {...ICON} />}>
        {t('toolbar.addTrack')}<ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
      </Button>
      <span className={css.spacer} />
      <TimeDisplay />
      <span className={css.spacer} />
      <Tip label={t('toolbar.zoomOut')}>
        <IconButton aria-label={t('toolbar.zoomOut')} title="" size="sm" onClick={() => zoomTimeline(-1)}><ZoomOut {...ICON} /></IconButton>
      </Tip>
      <div className={css.zoom}>
        <Slider
          value={zoomToSlider(zoom, MIN_TIMELINE_ZOOM, MAX_TIMELINE_ZOOM)} min={0} max={1000} step={1} format={null}
          aria-label={t('toolbar.zoom')}
          onChange={(v) => useEditor.getState().setTimelineZoom(sliderToZoom(v, MIN_TIMELINE_ZOOM, MAX_TIMELINE_ZOOM))}
        />
      </div>
      <Tip label={t('toolbar.zoomIn')}>
        <IconButton aria-label={t('toolbar.zoomIn')} title="" size="sm" onClick={() => zoomTimeline(1)}><ZoomIn {...ICON} /></IconButton>
      </Tip>
      <Tip label={t('toolbar.fit')}>
        <IconButton aria-label={t('toolbar.fit')} title="" size="sm" onClick={onFit}><Maximize2 {...ICON} /></IconButton>
      </Tip>
    </div>
  )
})
