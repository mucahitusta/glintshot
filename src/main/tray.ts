// System tray icon + context menu.
import { Menu, Tray, app, nativeImage, type MenuItemConstructorOptions, type NativeImage } from 'electron'
import { join } from 'node:path'
import type { HotkeyAction } from '../shared/types'
import { startCapture } from './capture'
import { t } from './i18n-main'
import { isRecording, stopRecording } from './recorder'
import { getSettings, onSettingsChanged } from './settings'
import { APP_ICON, RESOURCES_DIR, openVideoWindow, showMainWindow } from './windows'

let tray: Tray | null = null

function trayIcon(): NativeImage {
  // macOS uses a monochrome template image (auto dark/light); @2x variants are picked up automatically.
  const mac = process.platform === 'darwin'
  const img = nativeImage.createFromPath(join(RESOURCES_DIR, mac ? 'trayTemplate.png' : 'tray.png'))
  if (mac) img.setTemplateImage(true)
  return img.isEmpty() ? nativeImage.createFromPath(APP_ICON).resize({ width: 16, quality: 'best' }) : img
}

function buildMenu(withAccelerators = true): Menu {
  const hotkeys = getSettings().hotkeys
  const item = (label: string, click: () => void, action?: HotkeyAction, extra: Partial<MenuItemConstructorOptions> = {}): MenuItemConstructorOptions => ({
    label,
    click,
    ...(withAccelerators && action && hotkeys[action] ? { accelerator: hotkeys[action], registerAccelerator: false } : {}),
    ...extra
  })
  const openVideo = (): void => {
    void import('./video').then((mod) => {
      const fn = (mod as Record<string, unknown>).openVideoInEditor
      if (typeof fn === 'function') (fn as () => unknown)()
      else openVideoWindow()
    }).catch(() => openVideoWindow())
  }
  return Menu.buildFromTemplate([
    item(t('capture:tray.captureRegion'), () => void startCapture('region', 'copy'), 'captureRegionCopy'),
    item(t('capture:tray.captureRegionEdit'), () => void startCapture('region', 'edit'), 'captureRegionEdit'),
    item(t('capture:tray.captureWindow'), () => void startCapture('window', 'edit'), 'captureWindow'),
    item(t('capture:tray.captureFullscreen'), () => void startCapture('fullscreen', 'copy'), 'captureFullscreen'),
    { type: 'separator' },
    item(t('capture:tray.recordRegion'), () => void startCapture('region', 'record'), 'recordRegion'),
    item(t('capture:tray.recordFullscreen'), () => void startCapture('fullscreen', 'record'), 'recordFullscreen'),
    item(t('capture:tray.stopRecording'), () => void stopRecording(), 'recordStop', { enabled: isRecording() }),
    { type: 'separator' },
    item(t('capture:tray.videoEditor'), openVideo),
    item(t('capture:tray.library'), () => { showMainWindow('/library') }),
    item(t('capture:tray.settings'), () => { showMainWindow('/settings') }),
    item(t('capture:tray.open'), () => { showMainWindow() }, 'openApp'),
    { type: 'separator' },
    { label: t('capture:tray.quit'), click: () => app.quit() }
  ])
}

function safeMenu(): Menu {
  try {
    return buildMenu(true)
  } catch {
    // An accelerator the menu cannot display must not break the tray.
    return buildMenu(false)
  }
}

/** Rebuild the tray menu (language, hotkeys or recording state changed). */
export function refreshTray(): void {
  if (!tray || tray.isDestroyed()) return
  tray.setToolTip('Glintshot')
  // On Windows/macOS the menu is built fresh on every click so the Stop item always reflects the recorder state.
  if (process.platform === 'linux') tray.setContextMenu(safeMenu())
}

export function createTray(): void {
  if (tray) return
  tray = new Tray(trayIcon())
  tray.setToolTip('Glintshot')
  if (process.platform === 'linux') {
    refreshTray()
  } else if (process.platform === 'darwin') {
    tray.on('click', () => tray?.popUpContextMenu(safeMenu()))
    tray.on('right-click', () => tray?.popUpContextMenu(safeMenu()))
  } else {
    tray.on('click', () => { showMainWindow() })
    tray.on('right-click', () => tray?.popUpContextMenu(safeMenu()))
  }
  onSettingsChanged(() => refreshTray())
}
