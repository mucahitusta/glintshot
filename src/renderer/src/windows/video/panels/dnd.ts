// Drag-and-drop payloads of the left panels. The timeline may accept them on its own (and call preventDefault on the
// drop); drops on the viewer stage or any [data-drop="place"] area that nobody handled are applied at the playhead.
import { useEffect } from 'react'
import s from '../editor.module.css'
import { insertTemplate } from './insert'

/** dataTransfer type carrying a text template id (TEXT_TEMPLATES[].id), text panel -> viewer / timeline */
export const TEMPLATE_DRAG_TYPE = 'application/x-glint-template'
/**
 * dataTransfer type carrying a transition as JSON `{ kind: TransitionKind, durationMs: number }`, transitions panel ->
 * a timeline clip (applied as its transitionIn).
 */
export const TRANSITION_DRAG_TYPE = 'application/x-glint-transition'

const inDropZone = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(`[data-drop="place"], .${s.stage}`) !== null

/** While mounted, template drops on the viewer / placement areas add the template at the playhead. */
export function useTemplateDropTarget(): void {
  useEffect(() => {
    const onOver = (e: DragEvent): void => {
      if (!e.dataTransfer?.types.includes(TEMPLATE_DRAG_TYPE) || !inDropZone(e.target)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
    const onDrop = (e: DragEvent): void => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes(TEMPLATE_DRAG_TYPE) || !inDropZone(e.target)) return
      const id = e.dataTransfer.getData(TEMPLATE_DRAG_TYPE)
      if (!id) return
      e.preventDefault()
      insertTemplate(id)
    }
    document.addEventListener('dragover', onOver)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('dragover', onOver)
      document.removeEventListener('drop', onDrop)
    }
  }, [])
}
