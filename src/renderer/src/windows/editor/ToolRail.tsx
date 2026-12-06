import { useTranslation } from 'react-i18next'
import { Kbd } from '@renderer/ui'
import { useEditor } from './store'
import { TOOLS } from './tools'
import s from './Editor.module.css'

export function ToolRail(): React.JSX.Element {
  const { t } = useTranslation('editor')
  const tool = useEditor((st) => st.tool)
  const setTool = useEditor((st) => st.setTool)
  return (
    <nav className={s.rail} aria-label={t('tools.label')}>
      {TOOLS.map(({ tool: id, key, icon: Icon }) => (
        <span key={id} className={s.railItem}>
          <button
            type="button" className={s.railBtn} aria-pressed={tool === id} aria-label={`${t(`tools.${id}`)} (${key})`}
            onClick={() => setTool(id)}
          >
            <Icon size={19} strokeWidth={1.75} />
          </button>
          <span role="tooltip" className={s.railTip}>{t(`tools.${id}`)}<Kbd accelerator={key} /></span>
        </span>
      ))}
    </nav>
  )
}
