// One clip on a lane: coloured box with label, badges, filmstrip / waveform, fades, transition badges, trim and fade
// handles and (when selected) a strip with its keyframes. Memoized: it re-renders only when its own props change.
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeftRight, Diamond, Sparkles, VolumeX } from 'lucide-react'
import type { Clip, MediaAsset } from '@shared/comp/types'
import { preview } from '../preview'
import { useEditor } from '../store'
import { dropTransition, isTransitionDrag } from './drop'
import { msToPx } from './geometry'
import { clipPointerDown, fadePointerDown, keyframePointerDown, trimPointerDown } from './interact'
import { animEntries, clipHasKeyframes, groupKeyframes } from './keyframes'
import { MediaCanvas } from './MediaCanvas'
import { openClipMenu } from './menus'
import { timeAt } from './view'
import css from './timeline.module.css'

export interface ClipViewProps {
  clip: Clip
  zoom: number
  asset: MediaAsset | undefined
  selected: boolean
  locked: boolean
  moving: boolean
  /** id of the selected keyframe when it belongs to this clip */
  selKf: string | null
  /** row height in px (for the filmstrip tile size) */
  height: number
}

const ICON = { size: 11, strokeWidth: 2 } as const

function clipLabel(clip: Clip, asset: MediaAsset | undefined, fallback: string): string {
  if (clip.type === 'text' || clip.type === 'subtitle') return clip.text.replace(/\s+/g, ' ').trim() || fallback
  return clip.name || asset?.name || fallback
}

function KeyframeStrip({ clip, zoom, selKf }: { clip: Clip; zoom: number; selKf: string | null }): React.JSX.Element | null {
  const { t } = useTranslation('vtimeline')
  const groups = useMemo(() => groupKeyframes(animEntries(clip)), [clip])
  if (groups.length === 0) return null
  return (
    <div className={css.kfStrip} onPointerDown={(e) => e.stopPropagation()}>
      {groups.map((g) => {
        const sel = selKf !== null && g.refs.some((r) => r.id === selKf)
        return (
          <button
            key={g.refs[0].id} type="button"
            className={`${css.kf} ${g.refs.length > 1 ? css.kfMulti : ''} ${sel ? css.kfSel : ''}`}
            style={{ left: msToPx(g.t, zoom) }}
            aria-label={t('keyframe', { props: g.refs.map((r) => r.prop).join(', ') })}
            title={g.refs.map((r) => r.prop).join(', ')}
            aria-pressed={sel}
            onPointerDown={(e) => keyframePointerDown(e, clip, g)}
            onDoubleClick={(e) => e.stopPropagation()}
          />
        )
      })}
    </div>
  )
}

function FadeShade({ w, h, fadeIn, fadeOut }: { w: number; h: number; fadeIn: number; fadeOut: number }): React.JSX.Element | null {
  if (fadeIn <= 0 && fadeOut <= 0) return null
  return (
    <svg className={css.fadeSvg} width={w} height={h} aria-hidden="true">
      {fadeIn > 0 && <path d={`M0 0 L${fadeIn} 0 L0 ${h} Z`} fill="rgba(0,0,0,0.38)" stroke="rgba(255,255,255,0.7)" strokeWidth={1} />}
      {fadeOut > 0 && <path d={`M${w} 0 L${w - fadeOut} 0 L${w} ${h} Z`} fill="rgba(0,0,0,0.38)" stroke="rgba(255,255,255,0.7)" strokeWidth={1} />}
    </svg>
  )
}

function ClipViewImpl({ clip, zoom, asset, selected, locked, moving, selKf, height }: ClipViewProps): React.JSX.Element {
  const { t } = useTranslation('vtimeline')
  const [trOver, setTrOver] = useState(false)
  const left = msToPx(clip.start, zoom)
  const width = Math.max(2, msToPx(clip.duration, zoom))
  const typeName = t(`type.${clip.type}`)
  const label = clipLabel(clip, asset, typeName)
  const media = clip.type === 'video' || clip.type === 'audio' ? clip : null
  const hasAudio = clip.type === 'audio' || (clip.type === 'video' && !!asset?.hasAudio)
  const keyed = useMemo(() => clipHasKeyframes(clip), [clip])
  const enabledFx = clip.effects.some((e) => e.enabled)
  const roomy = width > 46
  const innerH = height - 8

  const fadeInPx = media ? msToPx(media.fadeInMs, zoom) : 0
  const fadeOutPx = media ? msToPx(media.fadeOutMs, zoom) : 0

  const cls = [
    css.clip, css[`c_${clip.type}`], selected && css.clipSel, locked && css.clipLocked, moving && css.clipMoving
  ].filter(Boolean).join(' ')

  return (
    <div
      className={cls} style={{ left, width, outline: trOver ? '2px dashed #fff' : undefined }}
      role="button" tabIndex={0} aria-pressed={selected}
      aria-label={`${typeName}: ${label}`}
      title={label}
      data-clip={clip.id}
      onPointerDown={(e) => clipPointerDown(e, clip)}
      onDoubleClick={(e) => {
        e.stopPropagation()
        useEditor.getState().select([clip.id])
        preview.seek(Math.min(clip.start + clip.duration - 1, Math.max(clip.start, timeAt(e.clientX))))
      }}
      onContextMenu={(e) => openClipMenu(e, clip)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        useEditor.getState().select([clip.id], e.shiftKey || e.ctrlKey || e.metaKey ? 'toggle' : 'replace')
      }}
      onDragOver={(e) => {
        if (!isTransitionDrag(e.dataTransfer) || locked) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
        if (!trOver) setTrOver(true)
      }}
      onDragLeave={() => setTrOver(false)}
      onDrop={(e) => {
        setTrOver(false)
        if (!isTransitionDrag(e.dataTransfer) || locked) return
        const r = e.currentTarget.getBoundingClientRect()
        const which = e.clientX - r.left < r.width / 2 ? 'in' : 'out'
        if (dropTransition(e.dataTransfer, clip.id, which)) { e.preventDefault(); e.stopPropagation() }
      }}
    >
      {clip.type === 'video' && asset && <MediaCanvas clip={clip} asset={asset} zoom={zoom} kind="film" className={css.film} />}
      {media && asset && hasAudio && (
        <MediaCanvas clip={media} asset={asset} zoom={zoom} kind="wave" className={clip.type === 'audio' ? css.waveFull : css.wave} />
      )}
      {media && <FadeShade w={width} h={innerH} fadeIn={fadeInPx} fadeOut={fadeOutPx} />}
      <div className={css.label}>
        {roomy && keyed && <Diamond {...ICON} className={css.icon} aria-label={t('hasKeyframes')} />}
        {roomy && enabledFx && <Sparkles {...ICON} className={css.icon} aria-label={t('hasEffects')} />}
        {roomy && media?.muted && <VolumeX {...ICON} className={css.icon} aria-label={t('muted')} />}
        {roomy && media && Math.abs(media.speed - 1) > 1e-6 && <span className={css.badge}>{`${+media.speed.toFixed(2)}×`}</span>}
        <span className={css.labelText} dir="auto">{label}</span>
      </div>
      {clip.transitionIn && roomy && (
        <button
          type="button" className={`${css.tr} ${css.trIn}`} aria-label={t('transitionIn', { kind: clip.transitionIn.kind })}
          title={t('transitionIn', { kind: clip.transitionIn.kind })}
          onPointerDown={(e) => { e.stopPropagation(); useEditor.getState().select([clip.id]) }}
        >
          <ArrowLeftRight size={10} strokeWidth={2.25} />
        </button>
      )}
      {clip.transitionOut && roomy && (
        <button
          type="button" className={`${css.tr} ${css.trOut}`} aria-label={t('transitionOut', { kind: clip.transitionOut.kind })}
          title={t('transitionOut', { kind: clip.transitionOut.kind })}
          onPointerDown={(e) => { e.stopPropagation(); useEditor.getState().select([clip.id]) }}
        >
          <ArrowLeftRight size={10} strokeWidth={2.25} />
        </button>
      )}
      {!locked && (
        <>
          <div className={`${css.trim} ${css.trimL}`} onPointerDown={(e) => trimPointerDown(e, clip, 'start')} aria-hidden="true" />
          <div className={`${css.trim} ${css.trimR}`} onPointerDown={(e) => trimPointerDown(e, clip, 'end')} aria-hidden="true" />
        </>
      )}
      {!locked && media && width > 30 && (
        <>
          <div
            className={`${css.fade} ${media.fadeInMs > 0 ? css.fadeSet : ''}`} style={{ left: Math.max(6, fadeInPx) }}
            title={t('fadeIn')} aria-hidden="true" onPointerDown={(e) => fadePointerDown(e, clip, 'in')}
          />
          <div
            className={`${css.fade} ${media.fadeOutMs > 0 ? css.fadeSet : ''}`} style={{ left: Math.min(width - 6, width - fadeOutPx) }}
            title={t('fadeOut')} aria-hidden="true" onPointerDown={(e) => fadePointerDown(e, clip, 'out')}
          />
        </>
      )}
      {selected && <KeyframeStrip clip={clip} zoom={zoom} selKf={selKf} />}
    </div>
  )
}

export const ClipView = memo(ClipViewImpl)
