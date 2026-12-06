// Several clips selected: the shared properties that make sense (opacity, speed, volume), applied to all of them in
// one undo step. Animated values get a keyframe at the playhead on clips that already have keyframes.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { setKeyframe, valueAt } from '@shared/comp/animate'
import * as O from '@shared/comp/ops'
import { findClip } from '@shared/comp/timing'
import { MAX_SPEED, MIN_SPEED, type Clip, type Composition, type Ms } from '@shared/comp/types'
import { NumberField } from '../NumberField'
import { useEditor } from '../store'
import { editComp, editKey } from './anim'
import { Card } from './Card'
import { SliderNumber } from './controls'
import s from './inspector.module.css'

const isVisual = (c: Clip): boolean => c.type === 'video' || c.type === 'image' || c.type === 'text' || c.type === 'shape'
const isMedia = (c: Clip): c is Extract<Clip, { type: 'video' | 'audio' }> => c.type === 'video' || c.type === 'audio'
const relOf = (c: Clip, playhead: Ms): Ms => Math.min(Math.max(0, playhead - c.start), c.duration)

/** Apply `fn` to every selected clip (fresh) in one coalesced commit. */
function applyAll(ids: readonly string[], prop: string, fn: (comp: Composition, clip: Clip, rel: Ms) => Composition): void {
  const playhead = useEditor.getState().playhead
  editComp(editKey('multi', prop), (comp) => ids.reduce((acc, id) => {
    const f = findClip(acc, id)
    return f ? fn(acc, f.clip, relOf(f.clip, playhead)) : acc
  }, comp))
}

function MultiInspectorImpl({ clips, playhead }: { clips: Clip[]; playhead: Ms }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  const ids = clips.map((c) => c.id)
  const visual = clips.find(isVisual)
  const media = clips.find(isMedia)
  return (
    <>
      <div className={s.banner}>{t('multi.title', { count: clips.length })}<span className={s.bannerSub}>{t('multi.hint')}</span></div>
      {visual && (
        <Card id="multi.visual" title={t('sections.transform')}>
          <SliderNumber
            label={t('transform.opacity')} unit="%" step={1} precision={0} min={0} max={100} value={valueAt(visual.transform.opacity, relOf(visual, playhead)) * 100}
            onChange={(v) => applyAll(ids, 'opacity', (c, clip, rel) => (isVisual(clip) ? O.setTransformValue(c, clip.id, 'opacity', v / 100, rel) : c))}
          />
        </Card>
      )}
      {media && (
        <Card id="multi.media" title={t('sections.speedAudio')}>
          <NumberField
            label={t('speed.speed')} unit="×" step={0.05} precision={2} min={MIN_SPEED} max={MAX_SPEED} value={media.speed}
            onChange={(v) => applyAll(ids, 'speed', (c, clip) => (isMedia(clip) ? O.setClipSpeed(c, clip.id, v) : c))}
          />
          <SliderNumber
            label={t('speed.volume')} unit="%" step={1} precision={0} min={0} max={200} value={valueAt(media.volume, relOf(media, playhead)) * 100}
            onChange={(v) => applyAll(ids, 'volume', (c, clip, rel) => {
              if (!isMedia(clip)) return c
              const a = clip.volume
              return O.updateClip(c, clip.id, { volume: a.keyframes.length ? setKeyframe(a, rel, v / 100) : { ...a, value: v / 100 } })
            })}
          />
        </Card>
      )}
    </>
  )
}

export const MultiInspector = memo(MultiInspectorImpl)
