// Left side: the vertical icon tab bar of registered panels (panels.ts) and the active panel.
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { usePanels } from './panels'
import { useEditor } from './store'
import s from './editor.module.css'

function SidePanelImpl(): React.JSX.Element {
  const { t } = useTranslation('video')
  const panels = usePanels()
  const activeId = useEditor((st) => st.activePanel)
  const active = panels.find((p) => p.id === activeId) ?? panels[0]
  const Body = active?.component
  return (
    <>
      <nav className={s.tabs} role="tablist" aria-orientation="vertical" aria-label={t('panels.label')}>
        {panels.map((p) => {
          const Icon = p.icon
          const on = p.id === active?.id
          return (
            <button
              key={p.id} type="button" role="tab" aria-selected={on} aria-controls="video-side-panel" title={t(p.labelKey)} aria-label={t(p.labelKey)}
              className={`${s.tab} ${on ? s.tabOn : ''}`} onClick={() => useEditor.getState().setActivePanel(p.id)}
            >
              <Icon size={20} strokeWidth={1.75} />
            </button>
          )
        })}
      </nav>
      <section id="video-side-panel" className={s.side} role="tabpanel" aria-label={active ? t(active.labelKey) : undefined}>
        {active && (
          <>
            <div className={s.panelHead}><h2>{t(active.labelKey)}</h2></div>
            <div className={s.panelBody}>{Body && <Body />}</div>
          </>
        )}
      </section>
    </>
  )
}

export const SidePanel = memo(SidePanelImpl)
