import { BrowserWindow, nativeTheme, shell, type BrowserWindowConstructorOptions } from 'electron'
import { join } from 'node:path'

const isDev = !!process.env.ELECTRON_RENDERER_URL

export const RESOURCES_DIR = join(__dirname, '../../resources')
export const APP_ICON = join(RESOURCES_DIR, 'icon.png')

/** Load a renderer route (hash based, e.g. "/settings", "/overlay", "/editor"). */
export function loadRoute(win: BrowserWindow, route: string): Promise<void> {
  const hash = route.startsWith('/') ? route : `/${route}`
  if (isDev) return win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
  return win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
}

export function createWindow(route: string, opts: BrowserWindowConstructorOptions = {}): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1117' : '#f8fafc',
    icon: APP_ICON,
    autoHideMenuBar: true,
    ...opts,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      ...opts.webPreferences
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  void loadRoute(win, route)
  return win
}

let mainWindow: BrowserWindow | null = null

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

export function showMainWindow(route?: string): BrowserWindow {
  let win = getMainWindow()
  if (!win) {
    win = createWindow(route ?? '/', { width: 1180, height: 760, minWidth: 900, minHeight: 600, title: 'Glintshot' })
    mainWindow = win
    win.once('ready-to-show', () => win?.show())
    win.on('closed', () => { mainWindow = null })
  } else {
    if (route) win.webContents.send('navigate', route)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  return win
}

/** Open a new image editor window. Its content is pulled with `editor:load`. New windows cascade from the last one. */
export function openEditorWindow(): BrowserWindow {
  const last = BrowserWindow.getFocusedWindow()
  const win = createWindow('/editor', { width: 1280, height: 820, minWidth: 900, minHeight: 600, title: 'Glintshot Editor' })
  if (last && !last.isDestroyed() && last.webContents.getURL().includes('#/editor')) {
    const [x, y] = last.getPosition()
    win.setPosition(x + 32, y + 32)
  }
  win.once('ready-to-show', () => { win.show(); win.focus() })
  return win
}

/**
 * Open a new multi-track video editor window (one per document). Its document is pulled with `comp:load`.
 * New windows cascade from the focused editor window.
 */
export function openVideoWindow(): BrowserWindow {
  const last = BrowserWindow.getFocusedWindow()
  const win = createWindow('/video', { width: 1360, height: 860, minWidth: 1000, minHeight: 640, title: 'Glintshot Video Editor' })
  const cascade = last && !last.isDestroyed() && last.webContents.getURL().includes('#/video')
  if (cascade) {
    const [x, y] = last.getPosition()
    win.setPosition(x + 32, y + 32)
  }
  // A timeline editor needs the room: the first editor window opens maximized, extra ones cascade.
  win.once('ready-to-show', () => { if (!cascade) win.maximize(); win.show(); win.focus() })
  return win
}
