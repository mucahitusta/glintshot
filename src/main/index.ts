import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { handle } from './ipc'
import { registerSettingsIpc, getSettings, onSettingsChanged } from './settings'
import { registerLibraryIpc } from './library'
import { showMainWindow } from './windows'
import { registerCapture, startCapture } from './capture'
import { existsSync } from 'node:fs'
import { parseCliAction } from '../shared/cli'
import { openImageInEditor } from './editor'
import { openVideoInEditor } from './video'
import { stopRecording } from './recorder'
import { registerHotkeys, unregisterHotkeys } from './hotkeys'
import { createTray } from './tray'
import { registerEditor } from './editor'
import { registerRecorder } from './recorder'
import { registerVideo } from './video'

const startHidden = process.argv.includes('--hidden')

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  /** Run a command-line action. Returns false when argv holds none. */
  const runCli = (argv: readonly string[]): boolean => {
    const action = parseCliAction(argv)
    if (!action) return false
    switch (action.type) {
      case 'capture': void startCapture(action.mode, action.intent); break
      case 'record': void startCapture(action.mode, 'record'); break
      case 'stopRecording': void stopRecording(); break
      case 'open': showMainWindow(action.route); break
      case 'edit': if (existsSync(action.path)) openImageInEditor(action.path); break
      case 'video': void openVideoInEditor(action.path && existsSync(action.path) ? action.path : undefined); break
    }
    return true
  }

  app.on('second-instance', (_e, argv) => { if (!runCli(argv)) showMainWindow() })

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('io.github.glintshot')
    // macOS needs the default menu for Edit shortcuts (copy/paste in inputs); elsewhere hide the stock File/Edit/View bar.
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)

    registerSettingsIpc()
    registerLibraryIpc()
    handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, locale: app.getLocale() }))
    handle('app:openExternal', async (_w, url) => { if (/^https?:\/\//.test(url)) await shell.openExternal(url) })
    handle('app:pickFolder', async (win, defaultPath) => {
      const opts: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'], defaultPath }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? null : r.filePaths[0] ?? null
    })
    handle('app:pickVideo', async (win) => {
      const opts: Electron.OpenDialogOptions = { properties: ['openFile'], filters: [{ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv', 'avi', 'gif'] }] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? null : r.filePaths[0] ?? null
    })
    handle('app:showMainWindow', (_w, route) => { showMainWindow(route) })
    handle('app:quit', () => app.quit())

    registerCapture()
    registerEditor()
    registerRecorder()
    registerVideo()
    registerHotkeys()
    createTray()

    const applyLogin = (): void => {
      if (process.platform === 'linux') return
      app.setLoginItemSettings({ openAtLogin: getSettings().launchAtStartup, args: ['--hidden'] })
    }
    applyLogin()
    onSettingsChanged((s, prev) => { if (s.launchAtStartup !== prev.launchAtStartup) applyLogin() })

    if (!runCli(process.argv) && !startHidden) showMainWindow()

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) showMainWindow() })
  })

  // Keep running in the tray when all windows are closed.
  app.on('window-all-closed', () => { /* tray app: stay alive */ })
  app.on('will-quit', () => unregisterHotkeys())
}
