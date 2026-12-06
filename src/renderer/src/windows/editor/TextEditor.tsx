import { useEffect, useRef, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { contrastColor, makeText, updateAnnotation } from '@shared/editor'
import { FONT_FAMILY, textPad } from './Scene'
import { useEditor } from './store'
import s from './Editor.module.css'

let finishActive: (() => void) | null = null
/** Commit any open inline text edit (called before other pointer interactions). */
export function finishActiveText(): void {
  finishActive?.()
}

function TextEditorInner(): React.JSX.Element | null {
  const { t } = useTranslation('editor')
  const edit = useEditor((st) => st.textEdit)!
  const doc = useEditor((st) => st.history.present)
  const view = useEditor((st) => st.view)
  const defaults = useEditor((st) => st.defaults.text)
  const existing = edit.id ? doc.annotations.find((a) => a.id === edit.id) : undefined
  const ann = existing?.type === 'text' ? existing : undefined
  const fontSize = ann?.fontSize ?? defaults.fontSize
  const color = ann?.color ?? defaults.color
  const bold = ann?.bold ?? defaults.bold
  const background = ann?.background ?? defaults.background
  const opacity = ann?.opacity ?? defaults.opacity
  const ref = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false)

  const finish = (): void => {
    if (done.current) return
    done.current = true
    finishActive = null
    const text = (ref.current?.value ?? '').replace(/\s+$/, '')
    const st = useEditor.getState()
    const d = st.history.present
    if (edit.id) {
      if (!text.trim()) st.commitDoc(d.annotations.some((a) => a.id === edit.id) ? { ...d, annotations: d.annotations.filter((a) => a.id !== edit.id) } : d)
      else {
        st.commitDoc(updateAnnotation(d, edit.id, (a) => (a.type === 'text' && a.text !== text ? { ...a, text } : a)))
        st.setSelected([edit.id])
      }
    } else if (text.trim()) {
      st.addAnnotation(makeText(edit.x, edit.y, text, st.defaults.text))
    }
    st.setTextEdit(null)
  }

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.select()
    finishActive = finish
    return () => { if (finishActive === finish) finishActive = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pad = textPad(fontSize) * view.zoom
  const style: CSSProperties = {
    left: view.x + edit.x * view.zoom,
    top: view.y + edit.y * view.zoom,
    fontSize: fontSize * view.zoom,
    padding: pad,
    color,
    opacity,
    fontWeight: bold ? 700 : 400,
    fontFamily: FONT_FAMILY,
    lineHeight: 1.25,
    background: background ? contrastColor(color) : 'transparent',
    borderRadius: fontSize * view.zoom * 0.25,
    transform: ann?.rotation ? `rotate(${ann.rotation}deg)` : undefined,
    ...({ fieldSizing: 'content' } as CSSProperties)
  }
  return (
    <textarea
      ref={ref} className={s.textEdit} style={style} defaultValue={ann?.text ?? ''} rows={1} wrap="off" spellCheck={false}
      placeholder={t('text.placeholder')} aria-label={t('tools.text')}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); finish() }
      }}
    />
  )
}

export function TextEditor(): React.JSX.Element | null {
  const edit = useEditor((st) => st.textEdit)
  if (!edit) return null
  return <TextEditorInner key={`${edit.id ?? 'new'}:${edit.x}:${edit.y}`} />
}
