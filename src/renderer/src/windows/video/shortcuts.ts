// Keyboard shortcut registry of the editor window. Shortcuts are matched by a normalized combo string:
// modifiers in the order `mod+shift+alt+` (mod = Ctrl, or Cmd on macOS) followed by the lower-case key name
// (`KeyboardEvent.key`, with ' ' -> 'space', '+' -> 'plus', '-' -> 'minus', '=' -> 'equal'). Shift is ignored for
// symbol keys, so 'plus' matches Shift+= as well. Examples: 'space', 'mod+z', 'mod+shift+z', 'shift+arrowleft'.
import { useEffect } from 'react'

export interface Shortcut {
  /** unique id; registering the same id again replaces the previous binding */
  id: string
  /** one or more combos (see the module comment) */
  keys: readonly string[]
  run: (e: KeyboardEvent) => void
  /** only active when this returns true */
  when?: () => boolean
  /** also fire while typing in a text field (for Ctrl+S and friends) */
  global?: boolean
  /** fire on auto-repeat (default true) */
  repeat?: boolean
  /** i18n key (namespace 'video') describing the action, for help/cheat sheets */
  labelKey?: string
}

const registry = new Map<string, Shortcut>()
const listeners = new Set<() => void>()

/** Add (or replace) a shortcut. Returns a function removing it. */
export function registerShortcut(s: Shortcut): () => void {
  registry.set(s.id, s)
  for (const fn of listeners) fn()
  return () => {
    if (registry.get(s.id) === s) registry.delete(s.id)
    for (const fn of listeners) fn()
  }
}

/** Snapshot of all registered shortcuts. */
export function listShortcuts(): Shortcut[] {
  return [...registry.values()]
}

/** Be notified when shortcuts are added or removed. */
export function onShortcutsChanged(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

const KEY_ALIASES: Record<string, string> = { ' ': 'space', '+': 'plus', '-': 'minus', '=': 'equal', '_': 'minus', esc: 'escape' }

/** The normalized combo of a key event. */
export function comboOf(e: KeyboardEvent): string {
  const raw = e.key.toLowerCase()
  const key = KEY_ALIASES[raw] ?? raw
  const symbol = e.key.length === 1 && !/[\p{L}\p{N}\s]/u.test(e.key)
  let combo = ''
  if (e.ctrlKey || e.metaKey) combo += 'mod+'
  if (e.shiftKey && !symbol) combo += 'shift+'
  if (e.altKey) combo += 'alt+'
  return combo + key
}

/** Keys typed into these must never trigger editor shortcuts. */
export function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.tagName !== 'INPUT') return false
  const type = (el as HTMLInputElement).type
  return !['range', 'checkbox', 'radio', 'button', 'color'].includes(type)
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return
  if (document.querySelector('[aria-modal="true"]')) return
  const combo = comboOf(e)
  const typing = isTypingTarget(e.target)
  const onSlider = e.target instanceof HTMLInputElement && e.target.type === 'range'
  for (const s of registry.values()) {
    if (!s.keys.includes(combo)) continue
    if (typing && !s.global) continue
    if (onSlider && combo.includes('arrow')) continue
    if (e.repeat && s.repeat === false) continue
    if (s.when && !s.when()) continue
    e.preventDefault()
    s.run(e)
    return
  }
}

// Space on a focused button would otherwise also "click" it on key up.
function onKeyUp(e: KeyboardEvent): void {
  if (e.key === ' ' && !isTypingTarget(e.target) && registry.size > 0) e.preventDefault()
}

/** Install the window key handler while the calling component is mounted. */
export function useShortcutHandler(): void {
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])
}
