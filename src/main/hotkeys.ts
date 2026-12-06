// Global shortcuts. Windows may reserve some combinations (e.g. PrintScreen); those simply show up as failed.
import { app, globalShortcut, type BrowserWindow } from 'electron'
import type { HotkeyAction, Settings } from '../shared/types'
import { startCapture } from './capture'
import { handle, send } from './ipc'
import { stopRecording } from './recorder'
import { getSettings, onSettingsChanged } from './settings'
import { getMainWindow, showMainWindow } from './windows'

const actions: Record<HotkeyAction, () => void> = {
  captureRegionCopy: () => void startCapture('region', 'copy'),
  captureRegionCopyPath: () => void startCapture('region', 'copyPath'),
  captureRegionEdit: () => void startCapture('region', 'edit'),
  captureRegionSave: () => void startCapture('region', 'save'),
  // 'copy' also saves to disk when settings.alwaysSaveToDisk is on.
  captureFullscreen: () => void startCapture('fullscreen', 'copy'),
  captureWindow: () => void startCapture('window', 'edit'),
  recordRegion: () => void startCapture('region', 'record'),
  recordFullscreen: () => void startCapture('fullscreen', 'record'),
  recordStop: () => void stopRecording(),
  openApp: () => { showMainWindow() }
}

/** Lower-cased accelerator -> action currently registered by us. */
const registered = new Map<string, HotkeyAction>()
let failed: string[] = []
let suspended = false
let started = false

export function getFailedHotkeys(): string[] {
  return [...failed]
}

function announceFailures(): void {
  if (failed.length === 0) return
  const keys = failed.join(', ')
  const emit = (win: BrowserWindow): void => {
    const go = (): void => {
      setTimeout(() => send(win, 'toast', { kind: 'error', messageKey: 'common:hotkeys.registerFailed', params: { keys } }), 1000)
    }
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', go)
    else go()
  }
  const main = getMainWindow()
  if (main) emit(main)
  else {
    app.once('browser-window-created', (_e, win) => {
      win.webContents.once('did-finish-load', () => {
        setTimeout(() => send(win, 'toast', { kind: 'error', messageKey: 'common:hotkeys.registerFailed', params: { keys } }), 1000)
      })
    })
  }
}

function applyAll(): void {
  globalShortcut.unregisterAll()
  registered.clear()
  failed = []
  if (suspended) return
  const hotkeys = getSettings().hotkeys
  for (const action of Object.keys(actions) as HotkeyAction[]) {
    const accel = hotkeys[action]
    if (!accel) continue
    const key = accel.toLowerCase()
    if (registered.has(key)) { failed.push(accel); continue }
    try {
      if (globalShortcut.register(accel, actions[action])) registered.set(key, action)
      else failed.push(accel)
    } catch {
      failed.push(accel)
    }
  }
}

function sameHotkeys(a: Settings['hotkeys'], b: Settings['hotkeys']): boolean {
  return (Object.keys(actions) as HotkeyAction[]).every((k) => a[k] === b[k])
}

export function registerHotkeys(): void {
  if (!started) {
    started = true
    handle('hotkeys:validate', (_w, accelerator) => {
      if (!accelerator) return { ok: true }
      if (registered.has(accelerator.toLowerCase())) return { ok: true }
      try {
        if (!globalShortcut.register(accelerator, () => undefined)) return { ok: false, reason: 'taken' }
        globalShortcut.unregister(accelerator)
        return { ok: true }
      } catch {
        return { ok: false, reason: 'invalid' }
      }
    })
    handle('hotkeys:suspend', (_w, suspend) => {
      suspended = suspend
      applyAll()
      if (!suspend) announceFailures()
    })
    onSettingsChanged((s, prev) => {
      if (sameHotkeys(s.hotkeys, prev.hotkeys)) return
      applyAll()
      announceFailures()
    })
  }
  applyAll()
  announceFailures()
}

export function unregisterHotkeys(): void {
  globalShortcut.unregisterAll()
  registered.clear()
}
