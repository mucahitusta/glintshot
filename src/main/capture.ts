// Capture overlay + after-capture actions.
//
// Flow: grab a frozen native-resolution image of every display BEFORE any overlay exists, open one overlay window per
// display (route /overlay), let the user pick a region / window, crop in the main process and run the intent action.
// Linux/Wayland: desktopCapturer goes through the xdg-desktop-portal and may prompt the user; failures end up in the
// generic error path below, no special handling is required.
import {
  BrowserWindow, Notification, desktopCapturer, dialog, screen, shell, systemPreferences,
  type Display, type NativeImage
} from 'electron'
import { randomUUID } from 'node:crypto'
import type {
  CaptureIntent, CaptureMode, LibraryItem, OverlayResult, OverlaySession, Rect, WindowSourceInfo
} from '../shared/types'
import { copyImage, copyText } from './clipboard'
import { openImageInEditor } from './editor'
import { handle } from './ipc'
import { t } from './i18n-main'
import { saveImageToLibrary } from './library'
import { startRecording } from './recorder'
import { getSettings } from './settings'
import { createWindow } from './windows'

interface OverlayEntry {
  win: BrowserWindow
  display: Display
  session: OverlaySession
  image?: NativeImage
  shown: boolean
}

interface ActiveCapture {
  id: string
  mode: CaptureMode
  intent: CaptureIntent
  overlays: OverlayEntry[]
  /** Small window thumbnails, used as a fallback if the full-size re-capture fails */
  windowThumbs: Map<string, NativeImage>
  closing: boolean
}

const SCREEN_CAPTURE_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const SHOW_FALLBACK_MS = 2000

let active: ActiveCapture | null = null
let starting = false
const liveNotifications = new Set<Notification>()

class PermissionError extends Error {}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

function cursorDisplay(): Display {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
}

function isBlank(img: NativeImage | undefined): boolean {
  if (!img || img.isEmpty()) return true
  const { width, height } = img.getSize()
  return width === 0 || height === 0
}

function checkScreenPermission(): void {
  if (process.platform !== 'darwin') return
  const status = systemPreferences.getMediaAccessStatus('screen')
  if (status === 'denied' || status === 'restricted') throw new PermissionError('screen recording denied')
}

/** Grab a frozen native-resolution image of one display. Must run before any overlay window is created. */
async function grabDisplay(display: Display): Promise<NativeImage> {
  const all = screen.getAllDisplays()
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.bounds.width * display.scaleFactor),
      height: Math.round(display.bounds.height * display.scaleFactor)
    }
  })
  let source = sources.find((s) => s.display_id === String(display.id))
  if (!source && sources.length === all.length) source = sources[all.findIndex((d) => d.id === display.id)]
  if (!source && sources.length > 0 && all.length === 1) source = sources[0]
  if (!source || isBlank(source.thumbnail)) throw new PermissionError('empty screen thumbnail')
  return source.thumbnail
}

function ownSourceIds(): Set<string> {
  const ids = new Set<string>()
  for (const w of BrowserWindow.getAllWindows()) {
    try { ids.add(w.getMediaSourceId()) } catch { /* window not ready */ }
  }
  return ids
}

async function listWindows(thumbs: Map<string, NativeImage>): Promise<WindowSourceInfo[]> {
  const own = ownSourceIds()
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 640, height: 400 },
    fetchWindowIcons: true
  })
  const out: WindowSourceInfo[] = []
  for (const s of sources) {
    if (own.has(s.id) || !s.name.trim() || isBlank(s.thumbnail)) continue
    thumbs.set(s.id, s.thumbnail)
    out.push({
      id: s.id,
      name: s.name,
      thumbnailDataUrl: `data:image/jpeg;base64,${s.thumbnail.toJPEG(85).toString('base64')}`,
      appIconDataUrl: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : undefined
    })
  }
  return out
}

/** Re-fetch a single window at the largest size desktopCapturer will give us. */
async function captureWindow(id: string, fallback?: NativeImage): Promise<NativeImage | undefined> {
  try {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 7680, height: 4320 } })
    const found = sources.find((s) => s.id === id)
    if (found && !isBlank(found.thumbnail)) return found.thumbnail
  } catch { /* fall back to the small thumbnail */ }
  return fallback
}

function cropToRect(img: NativeImage, bounds: Rect, rect: Rect): NativeImage {
  const size = img.getSize()
  const sx = size.width / bounds.width
  const sy = size.height / bounds.height
  const x = clamp(Math.round(rect.x * sx), 0, size.width - 1)
  const y = clamp(Math.round(rect.y * sy), 0, size.height - 1)
  const width = clamp(Math.round(rect.width * sx), 1, size.width - x)
  const height = clamp(Math.round(rect.height * sy), 1, size.height - y)
  if (x === 0 && y === 0 && width === size.width && height === size.height) return img
  return img.crop({ x, y, width, height })
}

function createOverlay(display: Display, transparent: boolean): BrowserWindow {
  const b = display.bounds
  const win = createWindow('/overlay', {
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent,
    backgroundColor: transparent ? '#00000000' : '#000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    title: 'Glintshot Overlay'
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setMenuBarVisibility(false)
  return win
}

function showOverlay(entry: OverlayEntry, focus: boolean): void {
  if (entry.shown || entry.win.isDestroyed()) return
  entry.shown = true
  // Mixed-DPI setups: the window is first created with the primary display's scale, so apply the bounds again.
  entry.win.setBounds(entry.display.bounds)
  entry.win.show()
  if (focus) {
    entry.win.moveTop()
    entry.win.focus()
  }
}

function closeAll(a: ActiveCapture): Promise<void> {
  return Promise.all(
    a.overlays.map(
      (o) =>
        new Promise<void>((resolve) => {
          if (o.win.isDestroyed()) return resolve()
          const timer = setTimeout(resolve, 1500)
          o.win.once('closed', () => { clearTimeout(timer); resolve() })
          o.win.close()
        })
    )
  ).then(() => undefined)
}

export function cancelCapture(): void {
  const a = active
  if (!a || a.closing) return
  a.closing = true
  void closeAll(a).finally(() => { if (active === a) active = null })
}

// ---------------------------------------------------------------------------------------------------------------------
// Errors & notifications
// ---------------------------------------------------------------------------------------------------------------------

async function showPermissionDialog(): Promise<void> {
  const mac = process.platform === 'darwin'
  const res = await dialog.showMessageBox({
    type: 'warning',
    title: t('capture:permission.title'),
    message: t('capture:permission.message'),
    detail: t(mac ? 'capture:permission.detailMac' : 'capture:permission.detailOther'),
    buttons: mac ? [t('capture:permission.openSettings'), t('capture:permission.close')] : [t('capture:permission.close')],
    defaultId: 0,
    cancelId: mac ? 1 : 0,
    noLink: true
  })
  if (mac && res.response === 0) await shell.openExternal(SCREEN_CAPTURE_SETTINGS_URL)
}

async function reportFailure(err: unknown): Promise<void> {
  if (err instanceof PermissionError) return showPermissionDialog()
  const message = err instanceof Error ? err.message : String(err)
  dialog.showErrorBox(t('capture:errors.title'), t('capture:errors.body', { message }))
}

function notify(title: string, body: string, img: NativeImage, onClick: () => void): void {
  if (!getSettings().showNotifications || !Notification.isSupported()) return
  const size = img.getSize()
  const icon = size.width > 256 ? img.resize({ width: 256 }) : img
  const n = new Notification({ title, body, icon, silent: true })
  liveNotifications.add(n)
  n.on('click', onClick)
  n.on('close', () => liveNotifications.delete(n))
  n.on('failed', () => liveNotifications.delete(n))
  n.show()
}

// ---------------------------------------------------------------------------------------------------------------------
// After-capture actions
// ---------------------------------------------------------------------------------------------------------------------

async function deliver(img: NativeImage, intent: CaptureIntent, mode: CaptureMode): Promise<void> {
  const settings = getSettings()
  const size = img.getSize()
  const wantsFile = intent === 'copyPath' || intent === 'save' || settings.alwaysSaveToDisk
  let saved: LibraryItem | undefined
  let saveError: unknown

  if (wantsFile) {
    try {
      saved = saveImageToLibrary(img, { mode })
    } catch (e) {
      saveError = e
    }
  }
  if (saveError && (intent === 'copyPath' || intent === 'save')) throw saveError

  const openInEditor = (): void => openImageInEditor(img, { path: saved?.path, libraryId: saved?.id })
  const reveal = (): void => { if (saved) shell.showItemInFolder(saved.path); else openInEditor() }

  switch (intent) {
    case 'copy':
      await copyImage(img)
      notify(
        t('capture:notify.copiedTitle'),
        saved
          ? t('capture:notify.copiedSavedBody', { path: saved.path })
          : t('capture:notify.copiedBody', { width: size.width, height: size.height }),
        img,
        reveal
      )
      break
    case 'copyPath':
      if (saved) {
        await copyText(saved.path)
        notify(t('capture:notify.pathTitle'), saved.path, img, reveal)
      }
      break
    case 'save':
      if (saved) notify(t('capture:notify.savedTitle'), saved.path, img, reveal)
      break
    case 'edit':
      openInEditor()
      break
    case 'record':
      break
  }
  if (saveError && saved === undefined) {
    dialog.showErrorBox(t('capture:errors.title'), t('capture:errors.saveBody', { message: saveError instanceof Error ? saveError.message : String(saveError) }))
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------------------

export async function startCapture(mode: CaptureMode, intent: CaptureIntent): Promise<void> {
  if (active || starting) return
  starting = true
  try {
    await begin(mode, intent)
  } catch (e) {
    active = null
    await reportFailure(e)
  } finally {
    starting = false
  }
}

async function begin(requestedMode: CaptureMode, intent: CaptureIntent): Promise<void> {
  // Recording a window is not supported; treat it as a region selection.
  const mode: CaptureMode = intent === 'record' && requestedMode === 'window' ? 'region' : requestedMode
  const target = cursorDisplay()

  if (mode === 'fullscreen') {
    if (intent === 'record') {
      await startRecording({ displayId: target.id })
      return
    }
    checkScreenPermission()
    const img = await grabDisplay(target)
    await deliver(img, intent, mode)
    return
  }

  const live = intent === 'record'
  const displays = mode === 'window' ? [target] : screen.getAllDisplays()
  const images = new Map<number, NativeImage>()
  const windowThumbs = new Map<string, NativeImage>()
  let windows: WindowSourceInfo[] | undefined

  if (!live) {
    checkScreenPermission()
    for (const d of displays) images.set(d.id, await grabDisplay(d))
  }
  if (mode === 'window') {
    windows = await listWindows(windowThumbs)
  }

  const id = randomUUID()
  const a: ActiveCapture = { id, mode, intent, overlays: [], windowThumbs, closing: false }
  active = a

  for (const display of displays) {
    const image = images.get(display.id)
    const session: OverlaySession = {
      sessionId: id,
      mode,
      intent,
      display: { id: display.id, bounds: { ...display.bounds }, scaleFactor: display.scaleFactor },
      screenshotDataUrl: image?.toDataURL(),
      windows: display.id === target.id ? windows : undefined
    }
    const win = createOverlay(display, live)
    const entry: OverlayEntry = { win, display, session, image, shown: false }
    a.overlays.push(entry)

    const isTarget = display.id === target.id
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault()
        cancelCapture()
      }
    })
    win.once('ready-to-show', () => {
      // The renderer normally signals 'overlay:ready' once the frozen image is painted; this is only a safety net.
      setTimeout(() => showOverlay(entry, isTarget), SHOW_FALLBACK_MS)
    })
    win.on('closed', () => {
      if (!a.closing) cancelCapture()
    })
  }
}

async function finish(result: OverlayResult): Promise<void> {
  const a = active
  if (!a || a.closing || result.sessionId !== a.id) return
  const entry = a.overlays.find((o) => o.display.id === result.displayId)
  if (!entry) return
  a.closing = true

  try {
    const requested = result.intent
    const intent: CaptureIntent =
      a.intent === 'record' ? 'record' : requested && requested !== 'record' ? requested : a.intent

    if (intent === 'record') {
      await closeAll(a)
      active = null
      // Let the compositor drop the overlay so it is not part of the recording.
      await delay(200)
      const b = entry.display.bounds
      const r = result.rect
      const region: Rect = {
        x: clamp(Math.round(r.x), 0, b.width - 1),
        y: clamp(Math.round(r.y), 0, b.height - 1),
        width: 0,
        height: 0
      }
      region.width = clamp(Math.round(r.width), 1, b.width - region.x)
      region.height = clamp(Math.round(r.height), 1, b.height - region.y)
      const full = region.x === 0 && region.y === 0 && region.width === b.width && region.height === b.height
      await startRecording({ displayId: entry.display.id, region: full ? undefined : region })
      return
    }

    let img: NativeImage | undefined
    if (a.mode === 'window') {
      if (result.windowSourceId) img = await captureWindow(result.windowSourceId, a.windowThumbs.get(result.windowSourceId))
    } else if (entry.image) {
      img = cropToRect(entry.image, entry.display.bounds, result.rect)
    }
    await closeAll(a)
    active = null
    if (!img || isBlank(img)) throw new PermissionError('empty capture')
    await deliver(img, intent, a.mode)
  } catch (e) {
    if (active === a) active = null
    await closeAll(a)
    await reportFailure(e)
  }
}

export function registerCapture(): void {
  handle('capture:start', async (_w, mode, intent) => { await startCapture(mode, intent) })
  handle('overlay:getSession', (win) => {
    if (!win || !active) return null
    return active.overlays.find((o) => o.win === win)?.session ?? null
  })
  handle('overlay:ready', (win, sessionId) => {
    const a = active
    if (!win || !a || a.id !== sessionId) return
    const entry = a.overlays.find((o) => o.win === win)
    if (entry) showOverlay(entry, entry.display.id === cursorDisplay().id)
  })
  handle('overlay:finish', async (_w, result) => { await finish(result) })
  handle('overlay:cancel', (_w, sessionId) => { if (active?.id === sessionId) cancelCapture() })
}

/** Used by the tray / other modules that need to know whether the overlay is up. */
export function isCapturing(): boolean {
  return active !== null || starting
}

