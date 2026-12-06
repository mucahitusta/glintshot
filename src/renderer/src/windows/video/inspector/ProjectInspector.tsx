// Nothing selected: composition-level settings (project, background, frame, camera, audio, subtitle style).
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Composition } from '@shared/comp/types'
import { Card } from './Card'
import { AudioMixSection } from './project/AudioMixSection'
import { BackgroundSection } from './project/BackgroundSection'
import { CameraSection } from './project/CameraSection'
import { FrameSection } from './project/FrameSection'
import { ProjectSection } from './project/ProjectSection'
import { SubtitleStyleSection } from './project/SubtitleStyleSection'
import s from './inspector.module.css'

function ProjectInspectorImpl({ comp }: { comp: Composition }): React.JSX.Element {
  const { t } = useTranslation('vinspect')
  return (
    <>
      <div className={s.banner}>{t('project.banner')}<span className={s.bannerSub}>{t('project.bannerHint')}</span></div>
      <Card id="project" title={t('sections.project')}><ProjectSection comp={comp} /></Card>
      <Card id="background" title={t('sections.background')}><BackgroundSection comp={comp} /></Card>
      <Card id="frame" title={t('sections.frame')}><FrameSection comp={comp} /></Card>
      <Card id="camera" title={t('sections.camera')}><CameraSection comp={comp} /></Card>
      <Card id="audioMix" title={t('sections.audio')}><AudioMixSection comp={comp} /></Card>
      <Card id="subStyle" title={t('sections.subtitleStyle')}><SubtitleStyleSection comp={comp} /></Card>
    </>
  )
}

export const ProjectInspector = memo(ProjectInspectorImpl)
