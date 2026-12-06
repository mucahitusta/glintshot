// The built-in editor shortcuts. Call registerDefaultShortcuts() once per window; it returns the cleanup.
import { compositionDuration, frameMs } from '@shared/comp/timing'
import {
  addMarkerAtPlayhead, copySelection, deleteSelected, duplicateSelection, pasteAtPlayhead, rippleDeleteSelected, selectAll,
  splitAtPlayhead, zoomTimeline
} from './actions'
import { saveDocument } from './document'
import { preview } from './preview'
import { registerShortcut, type Shortcut } from './shortcuts'
import { useEditor } from './store'

/** J/L shuttle speeds (multiples of real time) while held repeatedly. */
const SHUTTLE = [1, 2, 4, 8]
let shuttle = 0

function shuttleBy(dir: 1 | -1): void {
  // the preview plays forward only: L steps up the forward speed, J jumps back 1 s per press
  if (dir < 0) {
    shuttle = 0
    preview.seek(useEditor.getState().playhead - 1000)
    return
  }
  if (!preview.isPlaying()) { shuttle = 0; void preview.play(); return }
  shuttle = Math.min(SHUTTLE.length - 1, shuttle + 1)
  preview.seek(preview.time() + 1000 * SHUTTLE[shuttle])
}

const seekBy = (ms: number): void => preview.seek(useEditor.getState().playhead + ms)
const st = (): ReturnType<typeof useEditor.getState> => useEditor.getState()

export const DEFAULT_SHORTCUTS: readonly Shortcut[] = [
  { id: 'transport.toggle', keys: ['space'], run: () => preview.toggle(), repeat: false, labelKey: 'shortcuts.playPause' },
  { id: 'transport.back', keys: ['j'], run: () => shuttleBy(-1), labelKey: 'shortcuts.shuttleBack' },
  { id: 'transport.stop', keys: ['k'], run: () => { shuttle = 0; preview.pause() }, labelKey: 'shortcuts.stop' },
  { id: 'transport.forward', keys: ['l'], run: () => shuttleBy(1), labelKey: 'shortcuts.shuttleForward' },
  { id: 'transport.prevFrame', keys: ['arrowleft'], run: () => preview.step(-1), labelKey: 'shortcuts.prevFrame' },
  { id: 'transport.nextFrame', keys: ['arrowright'], run: () => preview.step(1), labelKey: 'shortcuts.nextFrame' },
  { id: 'transport.back1s', keys: ['shift+arrowleft'], run: () => seekBy(-1000), labelKey: 'shortcuts.back1s' },
  { id: 'transport.forward1s', keys: ['shift+arrowright'], run: () => seekBy(1000), labelKey: 'shortcuts.forward1s' },
  { id: 'transport.start', keys: ['home'], run: () => preview.seek(0), labelKey: 'shortcuts.start' },
  { id: 'transport.end', keys: ['end'], run: () => preview.seek(compositionDuration(st().comp)), labelKey: 'shortcuts.end' },
  { id: 'edit.undo', keys: ['mod+z'], run: () => st().undo(), labelKey: 'shortcuts.undo' },
  { id: 'edit.redo', keys: ['mod+shift+z', 'mod+y'], run: () => st().redo(), labelKey: 'shortcuts.redo' },
  { id: 'file.save', keys: ['mod+s'], run: () => { void saveDocument(false) }, global: true, repeat: false, labelKey: 'shortcuts.save' },
  { id: 'file.saveAs', keys: ['mod+shift+s'], run: () => { void saveDocument(true) }, global: true, repeat: false, labelKey: 'shortcuts.saveAs' },
  {
    id: 'file.export', keys: ['mod+e'], global: true, repeat: false, labelKey: 'shortcuts.export',
    run: () => { preview.pause(); st().setExportOpen(true) }
  },
  { id: 'edit.delete', keys: ['delete', 'backspace'], run: deleteSelected, labelKey: 'shortcuts.delete' },
  { id: 'edit.rippleDelete', keys: ['shift+delete', 'shift+backspace'], run: rippleDeleteSelected, labelKey: 'shortcuts.rippleDelete' },
  { id: 'edit.split', keys: ['s'], run: splitAtPlayhead, repeat: false, labelKey: 'shortcuts.split' },
  { id: 'edit.copy', keys: ['mod+c'], run: () => { copySelection() }, labelKey: 'shortcuts.copy' },
  { id: 'edit.paste', keys: ['mod+v'], run: pasteAtPlayhead, labelKey: 'shortcuts.paste' },
  { id: 'edit.duplicate', keys: ['mod+d'], run: duplicateSelection, labelKey: 'shortcuts.duplicate' },
  { id: 'edit.selectAll', keys: ['mod+a'], run: selectAll, labelKey: 'shortcuts.selectAll' },
  { id: 'edit.marker', keys: ['m'], run: addMarkerAtPlayhead, repeat: false, labelKey: 'shortcuts.marker' },
  { id: 'edit.deselect', keys: ['escape'], run: () => st().clearSelection(), labelKey: 'shortcuts.deselect' },
  { id: 'view.zoomIn', keys: ['plus', 'equal'], run: () => zoomTimeline(1), labelKey: 'shortcuts.zoomIn' },
  { id: 'view.zoomOut', keys: ['minus'], run: () => zoomTimeline(-1), labelKey: 'shortcuts.zoomOut' }
]

/** Register the built-in shortcuts; returns a function removing them. */
export function registerDefaultShortcuts(): () => void {
  const offs = DEFAULT_SHORTCUTS.map(registerShortcut)
  return () => { for (const off of offs) off() }
}

/** One frame of the current composition in ms. */
export const currentFrameMs = (): number => frameMs(st().comp.fps)
