import { useTranslation } from 'react-i18next'
import { ChevronsDown, ChevronsUp, ChevronDown, ChevronUp, CopyPlus, Trash2 } from 'lucide-react'
import {
  capsForTypes, effectiveBounds, findAnnotation, propsOf, toolAnnotationType, STROKE_PRESETS, ARROW_HEADS,
  type Annotation, type AnnotationProps, type AnnotationType
} from '@shared/editor'
import { Button, ColorSwatch, DEFAULT_PALETTE, IconButton, SegmentedControl, Slider, Toggle, Tooltip } from '@renderer/ui'
import { useEditor } from './store'
import s from './Editor.module.css'

const HIGHLIGHTER_PRESETS = [12, 18, 26, 38]
const PALETTE = ['#F04438', ...DEFAULT_PALETTE.filter((c) => c !== '#ef4444')]

function Row({ label, children, inline }: { label: string; children: React.ReactNode; inline?: boolean }): React.JSX.Element {
  return (
    <div className={inline ? s.rowInline : s.row}>
      <span className={s.rowLabel}>{label}</span>
      {children}
    </div>
  )
}

export function CropPanel(): React.JSX.Element {
  const { t } = useTranslation('editor')
  const draft = useEditor((st) => st.cropDraft)
  const hasCrop = useEditor((st) => !!st.history.present.crop)
  return (
    <aside className={s.panel} aria-label={t('props.title')}>
      <h2 className={s.panelTitle}>{t('tools.crop')}</h2>
      <p className={s.hint}>{t('crop.hint')}</p>
      {draft && <p className={s.cropSize}>{t('crop.size', { width: Math.round(draft.width), height: Math.round(draft.height) })}</p>}
      <div className={s.stack}>
        <Button block onClick={() => useEditor.getState().applyCrop()}>{t('crop.apply')}</Button>
        <Button block variant="secondary" onClick={() => useEditor.getState().cancelCrop()}>{t('crop.cancel')}</Button>
        {hasCrop && <Button block variant="ghost" onClick={() => useEditor.getState().removeCrop()}>{t('crop.reset')}</Button>}
      </div>
    </aside>
  )
}

export function Properties(): React.JSX.Element {
  const { t } = useTranslation('editor')
  const tool = useEditor((st) => st.tool)
  const selected = useEditor((st) => st.selected)
  const doc = useEditor((st) => st.history.present)
  const defaults = useEditor((st) => st.defaults)
  const setProps = useEditor((st) => st.setProps)

  const anns = selected.map((id) => findAnnotation(doc, id)).filter((a): a is Annotation => !!a)
  const toolType = toolAnnotationType(tool)
  const types: AnnotationType[] = anns.length > 0 ? [...new Set(anns.map((a) => a.type))] : toolType ? [toolType] : []
  const caps = capsForTypes(types)
  const base: AnnotationProps = anns.length > 0 ? { ...defaults[anns[0].type], ...propsOf(anns[0]) } : toolType ? defaults[toolType] : defaults.rect
  const anyCaps = Object.values(caps).some(Boolean)
  const isHighlighter = types.length === 1 && types[0] === 'highlighter'
  const presets = isHighlighter ? HIGHLIGHTER_PRESETS : STROKE_PRESETS
  const bounds = effectiveBounds(doc)
  const maxStroke = isHighlighter ? 60 : 40

  const title = anns.length > 0
    ? t('props.selected', { count: anns.length })
    : toolType ? t('props.defaults', { tool: t(`tools.${toolType}`).toLocaleLowerCase() }) : t('props.title')

  return (
    <aside className={s.panel} aria-label={t('props.title')}>
      <h2 className={s.panelTitle}>{title}</h2>
      {!anyCaps && <p className={s.hint}>{tool === 'select' && anns.length === 0 ? t('props.selectHint') : t('props.noOptions')}</p>}

      {caps.color && (
        <Row label={t('props.color')}>
          <ColorSwatch palette={PALETTE} value={base.color} onChange={(color) => setProps({ color })} aria-label={t('props.color')} />
        </Row>
      )}
      {caps.strokeWidth && (
        <Row label={t('props.strokeWidth')}>
          <div className={s.chips} role="group" aria-label={t('props.strokeWidth')}>
            {presets.map((w) => (
              <button key={w} type="button" className={s.chip} aria-pressed={base.strokeWidth === w} onClick={() => setProps({ strokeWidth: w })}>
                <span className={s.chipLine} style={{ height: Math.min(12, Math.max(2, w / (isHighlighter ? 3 : 1))) }} />
              </button>
            ))}
          </div>
          <Slider value={base.strokeWidth} min={1} max={maxStroke} onChange={(strokeWidth) => setProps({ strokeWidth })} format={(v) => `${v}px`} aria-label={t('props.strokeWidth')} />
        </Row>
      )}
      {caps.fill && (
        <Row label={t('props.fill')}>
          <SegmentedControl
            value={base.fill} aria-label={t('props.fill')} onChange={(fill) => setProps({ fill })}
            options={(['none', 'semi', 'solid'] as const).map((v) => ({ value: v, label: t(`props.fills.${v}`) }))}
          />
        </Row>
      )}
      {caps.head && (
        <Row label={t('props.head')}>
          <SegmentedControl
            value={base.head} aria-label={t('props.head')} onChange={(head) => setProps({ head })}
            options={ARROW_HEADS.map((v) => ({ value: v, label: t(`props.heads.${v}`) }))}
          />
        </Row>
      )}
      {caps.fontSize && (
        <Row label={t('props.fontSize')}>
          <Slider value={base.fontSize} min={10} max={160} onChange={(fontSize) => setProps({ fontSize })} format={(v) => `${v}px`} aria-label={t('props.fontSize')} />
        </Row>
      )}
      {caps.size && (
        <Row label={t('props.size')}>
          <Slider value={base.size} min={20} max={120} onChange={(size) => setProps({ size })} format={(v) => `${v}px`} aria-label={t('props.size')} />
        </Row>
      )}
      {caps.strength && (
        <Row label={t('props.strength')}>
          <Slider value={base.strength} min={2} max={40} onChange={(strength) => setProps({ strength })} aria-label={t('props.strength')} />
        </Row>
      )}
      {caps.blockSize && (
        <Row label={t('props.blockSize')}>
          <Slider value={base.blockSize} min={4} max={48} onChange={(blockSize) => setProps({ blockSize })} format={(v) => `${v}px`} aria-label={t('props.blockSize')} />
        </Row>
      )}
      {caps.dim && (
        <Row label={t('props.dim')}>
          <Slider value={Math.round(base.dim * 100)} min={20} max={90} step={5} onChange={(v) => setProps({ dim: v / 100 })} format={(v) => `${v}%`} aria-label={t('props.dim')} />
        </Row>
      )}
      {caps.opacity && (
        <Row label={t('props.opacity')}>
          <Slider value={Math.round(base.opacity * 100)} min={10} max={100} step={5} onChange={(v) => setProps({ opacity: v / 100 })} format={(v) => `${v}%`} aria-label={t('props.opacity')} />
        </Row>
      )}
      {caps.bold && (
        <Row label={t('props.bold')} inline><Toggle checked={base.bold} onChange={(bold) => setProps({ bold })} aria-label={t('props.bold')} /></Row>
      )}
      {caps.background && (
        <Row label={t('props.background')} inline><Toggle checked={base.background} onChange={(background) => setProps({ background })} aria-label={t('props.background')} /></Row>
      )}
      {caps.shadow && (
        <Row label={t('props.shadow')} inline><Toggle checked={base.shadow} onChange={(shadow) => setProps({ shadow })} aria-label={t('props.shadow')} /></Row>
      )}

      {anns.length > 0 && (
        <Row label={t('props.arrange')}>
          <div className={s.arrange}>
            <Tooltip label={t('actions.sendToBack')}><IconButton variant="secondary" size="sm" aria-label={t('actions.sendToBack')} onClick={() => useEditor.getState().arrange('back')}><ChevronsDown size={16} /></IconButton></Tooltip>
            <Tooltip label={t('actions.sendBackward')}><IconButton variant="secondary" size="sm" aria-label={t('actions.sendBackward')} onClick={() => useEditor.getState().arrange('backward')}><ChevronDown size={16} /></IconButton></Tooltip>
            <Tooltip label={t('actions.bringForward')}><IconButton variant="secondary" size="sm" aria-label={t('actions.bringForward')} onClick={() => useEditor.getState().arrange('forward')}><ChevronUp size={16} /></IconButton></Tooltip>
            <Tooltip label={t('actions.bringToFront')}><IconButton variant="secondary" size="sm" aria-label={t('actions.bringToFront')} onClick={() => useEditor.getState().arrange('front')}><ChevronsUp size={16} /></IconButton></Tooltip>
            <span className={s.arrangeSep} />
            <Tooltip label={t('actions.duplicate')}><IconButton variant="secondary" size="sm" aria-label={t('actions.duplicate')} onClick={() => useEditor.getState().duplicateSelected()}><CopyPlus size={16} /></IconButton></Tooltip>
            <Tooltip label={t('actions.delete')}><IconButton variant="secondary" size="sm" aria-label={t('actions.delete')} onClick={() => useEditor.getState().deleteSelected()}><Trash2 size={16} /></IconButton></Tooltip>
          </div>
        </Row>
      )}
      <p className={s.panelFoot}>{t('status.size', { width: bounds.width, height: bounds.height })}</p>
    </aside>
  )
}
