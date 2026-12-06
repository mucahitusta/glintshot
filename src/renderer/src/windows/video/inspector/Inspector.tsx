// The right-hand inspector: for one selected clip, every registered section (inspector.ts) that applies to it as a
// collapsible card; for several clips, the shared properties; with nothing selected, the project settings.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { findClip } from '@shared/comp/timing'
import type { Clip } from '@shared/comp/types'
import { useInspectorSections } from '../inspector'
import { useEditor } from '../store'
import { Card } from './Card'
import { MultiInspector } from './MultiInspector'
import { ProjectInspector } from './ProjectInspector'
import s from './inspector.module.css'

function InspectorImpl(): React.JSX.Element {
  const { t } = useTranslation('video')
  const sections = useInspectorSections()
  const comp = useEditor((st) => st.comp)
  const ids = useEditor((st) => st.selection.clipIds)
  const playhead = useEditor((st) => st.playhead)
  const found = ids.map((id) => findClip(comp, id)).filter((f): f is NonNullable<typeof f> => f !== null)

  let body: React.JSX.Element
  if (found.length === 0) body = <ProjectInspector comp={comp} />
  else if (found.length > 1) body = <MultiInspector clips={found.map((f): Clip => f.clip)} playhead={playhead} />
  else {
    const { clip, track } = found[0]
    const relT = Math.min(Math.max(0, playhead - clip.start), clip.duration)
    body = (
      <>
        <div className={s.banner}>{t(`clipType.${clip.type}`)}<span className={s.bannerSub}>{clip.name ?? ''}</span></div>
        {sections.filter((sec) => sec.appliesTo(clip)).map((sec) => {
          const Section = sec.component
          return (
            <Card key={sec.id} id={`clip.${sec.id}`} title={t(sec.labelKey)}>
              <Section clip={clip} track={track} comp={comp} relT={relT} />
            </Card>
          )
        })}
      </>
    )
  }
  return <aside className={s.root} aria-label={t('inspector.title')}>{body}</aside>
}

export const Inspector = memo(InspectorImpl)
