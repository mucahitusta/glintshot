// Transient UI state of the timeline (drag ghosts, snap guide, marquee, drop indicator, context menu, the selected
// camera keyframe) plus helpers for gestures: pointer drags and live previews committed as one undo step.
import { create } from 'zustand'
import type { CameraProp, ClipType, Composition, Ms } from '@shared/comp/types'
import { gestureKey, useEditor } from '../store'

export interface Ghost { id: string; rowIndex: number; start: Ms; duration: Ms; type: ClipType; ok: boolean }
export interface Marquee { x0: number; y0: number; x1: number; y1: number }

export interface MenuItem {
  id: string
  label: string
  onSelect: () => void
  disabled?: boolean
  danger?: boolean
  checked?: boolean
  /** shortcut hint shown on the right */
  hint?: string
}
export type MenuEntry = MenuItem | 'separator'
export interface MenuState { x: number; y: number; items: MenuEntry[]; label: string }

export interface CameraKfRef { prop: CameraProp; id: string }

interface TlState {
  ghosts: Ghost[] | null
  /** clip ids being moved (drawn dimmed) */
  moving: readonly string[]
  /** snap guide time */
  guide: Ms | null
  marquee: Marquee | null
  drop: { rowIndex: number; t: Ms } | null
  /** track reorder insertion indicator: the target row index */
  trackDrop: number | null
  menu: MenuState | null
  cameraKf: CameraKfRef | null
  editingMarker: string | null
}

export const NONE: readonly string[] = []

export const useTl = create<TlState>(() => ({
  ghosts: null, moving: NONE, guide: null, marquee: null, drop: null, trackDrop: null, menu: null, cameraKf: null, editingMarker: null
}))

export const setTl = (patch: Partial<TlState>): void => useTl.setState(patch)
export const clearDragUi = (): void => setTl({ ghosts: null, moving: NONE, guide: null, marquee: null, trackDrop: null })

export function openMenu(e: { clientX: number; clientY: number }, label: string, items: MenuEntry[]): void {
  setTl({ menu: { x: e.clientX, y: e.clientY, items, label } })
}

/* ------------------------------------------------------------------ gestures */

export interface DragHandlers {
  /** called on every move once the pointer travelled past the threshold */
  move: (ev: PointerEvent, dx: number, dy: number) => void
  /** `moved` is false for a plain click; `cancelled` when Escape was pressed */
  end: (ev: PointerEvent | null, moved: boolean, cancelled: boolean) => void
  threshold?: number
}

/** Follow a pointer drag started by `e` with window listeners (Escape cancels). */
export function trackDrag(e: React.PointerEvent | PointerEvent, h: DragHandlers): void {
  const x0 = e.clientX
  const y0 = e.clientY
  const threshold = h.threshold ?? 3
  let moved = false
  const onMove = (ev: PointerEvent): void => {
    const dx = ev.clientX - x0
    const dy = ev.clientY - y0
    if (!moved && Math.hypot(dx, dy) < threshold) return
    moved = true
    h.move(ev, dx, dy)
  }
  const finish = (ev: PointerEvent | null, cancelled: boolean): void => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('keydown', onKey, true)
    h.end(ev, moved, cancelled)
  }
  const onUp = (ev: PointerEvent): void => finish(ev, false)
  const onCancel = (): void => finish(null, true)
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape') return
    ev.preventDefault()
    ev.stopPropagation()
    finish(null, true)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('keydown', onKey, true)
}

export interface Transient {
  readonly base: Composition
  /** show `next` live (no history entry) */
  set: (next: Composition) => void
  /** restore the base and, when `commit`, record the last state as ONE undo step */
  finish: (commit: boolean) => void
}

/** Live-preview edits during a drag; the whole gesture becomes a single undo step on finish. */
export function beginTransient(name: string): Transient {
  const base = useEditor.getState().comp
  let cur = base
  return {
    base,
    set: (next) => {
      if (next === cur) return
      cur = next
      useEditor.setState({ comp: next })
    },
    finish: (commit) => {
      if (cur === base) return
      useEditor.setState({ comp: base })
      if (commit) useEditor.getState().commit(cur, { coalesceKey: gestureKey(name) })
    }
  }
}
