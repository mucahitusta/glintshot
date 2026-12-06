// Capture overlay + after-capture actions.
//
// Overlay windows (route /overlay, one per display) are pre-warmed shortly after startup and kept loaded and hidden; a
// capture reuses them and hides them again afterwards (the renderer is told to reset to a blank state).
// Flow:
// - Windows 10 2004+ / macOS: overlays are excluded from screen capture (content protection), so the target overlay is
//   shown at once (dim over the live desktop) while the screens are grabbed in parallel; the frozen images are pushed to
//   the overlays as a session update when ready, and finish() waits for them.
// - Linux (no content protection) and older Windows: grab first, then push the session and show once it is painted.
// The crop is always done here from the lossless NativeImage.
// Linux/Wayland: desktopCapturer goes through the xdg-desktop-portal and may prompt the user; failures end up in the
// generic error path below, no special handling is required.
import {
  BrowserWindow, Notification, desktopCapturer, dialog, nativeImage, screen, shell, systemPreferences,
  type Display, type NativeImage
} from 'electron'
import { randomUUID } from 'node:crypto'
import { release } from 'node:os'
import { promisify } from 'node:util'
import { crc32, deflate, deflateSync } from 'node:zlib'
import type {
  CaptureIntent, CaptureMode, LibraryItem, OverlayResult, OverlaySession, Rect, WindowSourceInfo
} from '../shared/types'
import { copyImage, copyText } from './clipboard'
import { openImageInEditor } from './editor'
import { handle, send } from './ipc'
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
  /** Show-first flow: resolves with this display's frozen image once the parallel grab is done */
  imageReady?: Promise<NativeImage | undefined>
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
const PREWARM_DELAY_MS = 1500
const POOL_REBUILD_DEBOUNCE_MS = 300
const POOL_REFILL_DELAY_MS = 500

/**
 * Platforms where content protection removes our windows from screen captures, so overlays may be shown before the
 * grab. Windows before 10 2004 would capture them as black rectangles instead (WDA_MONITOR).
 */
const SHOW_FIRST_PLATFORM =
  process.platform === 'darwin' ||
  (process.platform === 'win32' && Number(release().split('.')[2] ?? 0) >= 19041)

let active: ActiveCapture | null = null
let starting = false
const liveNotifications = new Set<Notification>()

/** Pre-warmed, hidden overlay windows by display id. */
const pool = new Map<number, BrowserWindow>()
/** Overlay windows whose renderer is mounted and listening (it pulled `overlay:getSession` once). */
const mounted = new WeakSet<BrowserWindow>()
let poolEnabled = false
let poolDirty = false
let poolTimer: ReturnType<typeof setTimeout> | undefined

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

const physicalSize = (d: Display): { width: number; height: number } => ({
  width: Math.round(d.bounds.width * d.scaleFactor),
  height: Math.round(d.bounds.height * d.scaleFactor)
})

/**
 * Grab frozen native-resolution images of the given displays. One `getSources` call per distinct physical size (every
 * call captures all screens at that thumbnail size), all calls in parallel.
 */
async function grabDisplays(displays: Display[]): Promise<Map<number, NativeImage>> {
  const all = screen.getAllDisplays()
  const groups = new Map<string, { size: { width: number; height: number }; displays: Display[] }>()
  for (const d of displays) {
    const size = physicalSize(d)
    const key = `${size.width}x${size.height}`
    const g = groups.get(key)
    if (g) g.displays.push(d)
    else groups.set(key, { size, displays: [d] })
  }
  const out = new Map<number, NativeImage>()
  await Promise.all(
    [...groups.values()].map(async (g) => {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: g.size })
      for (const display of g.displays) {
        let source = sources.find((s) => s.display_id === String(display.id))
        if (!source && sources.length === all.length) source = sources[all.findIndex((d) => d.id === display.id)]
        if (!source && sources.length > 0 && all.length === 1) source = sources[0]
        if (!source || isBlank(source.thumbnail)) throw new PermissionError('empty screen thumbnail')
        out.set(display.id, source.thumbnail)
      }
    })
  )
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Overlay image encoding: a PNG data URL for display + colour sampling in the overlay. Only the pixel shuffling runs on
// the main thread (in small slices); deflate runs on the libuv thread pool. Falls back to NativeImage.toDataURL().
// ---------------------------------------------------------------------------------------------------------------------

const deflateAsync = promisify(deflate)
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** Byte order of NativeImage.toBitmap(); undefined = not probed yet, null = unknown (use toDataURL). */
let bitmapOrder: 'bgra' | 'rgba' | null | undefined

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function pngFile(width: number, height: number, idat: Buffer): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // truecolour RGB (screen grabs are opaque)
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

/** Rows [y0, y1) of a 4-byte-per-pixel bitmap as filtered PNG RGB scanlines ("Sub" filter). */
function filterRows(src: Buffer, width: number, y0: number, y1: number, out: Buffer, bgra: boolean): void {
  const ri = bgra ? 2 : 0
  const bi = bgra ? 0 : 2
  const stride = width * 3 + 1
  for (let y = y0; y < y1; y++) {
    let s = y * width * 4
    let o = y * stride
    out[o++] = 1
    let pr = 0
    let pg = 0
    let pb = 0
    for (let x = 0; x < width; x++, s += 4) {
      const r = src[s + ri]
      const g = src[s + 1]
      const b = src[s + bi]
      out[o++] = (r - pr) & 0xff
      out[o++] = (g - pg) & 0xff
      out[o++] = (b - pb) & 0xff
      pr = r
      pg = g
      pb = b
    }
  }
}

/** Find the channel order of toBitmap() by round-tripping a 1x1 red PNG made by the encoder above. */
function probeBitmapOrder(): 'bgra' | 'rgba' | null {
  try {
    const raw = Buffer.alloc(4)
    filterRows(Buffer.from([255, 0, 0, 255]), 1, 0, 1, raw, false)
    const bmp = nativeImage.createFromBuffer(pngFile(1, 1, deflateSync(raw))).toBitmap()
    if (bmp.length < 4) return null
    if (bmp[0] === 255 && bmp[1] === 0 && bmp[2] === 0) return 'rgba'
    if (bmp[0] === 0 && bmp[1] === 0 && bmp[2] === 255) return 'bgra'
  } catch { /* unknown */ }
  return null
}

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

async function encodeForOverlay(img: NativeImage): Promise<string> {
  try {
    if (bitmapOrder === undefined) bitmapOrder = probeBitmapOrder()
    const order = bitmapOrder
    const { width, height } = img.getSize()
    const bmp = order ? img.toBitmap() : undefined
    if (!order || !bmp || bmp.length !== width * height * 4) return img.toDataURL()
    const raw = Buffer.allocUnsafe((width * 3 + 1) * height)
    const rowsPerSlice = Math.max(1, Math.floor(262144 / width))
    for (let y = 0; y < height; y += rowsPerSlice) {
      filterRows(bmp, width, y, Math.min(height, y + rowsPerSlice), raw, order === 'bgra')
      await yieldToLoop()
    }
    const idat = await deflateAsync(raw, { level: 1 })
    return `data:image/png;base64,${pngFile(width, height, idat).toString('base64')}`
  } catch {
    return img.toDataURL()
  }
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

// ---------------------------------------------------------------------------------------------------------------------
// Overlay windows (pre-warmed pool)
// ---------------------------------------------------------------------------------------------------------------------

const ownsWindow = (a: ActiveCapture | null, win: BrowserWindow): boolean => !!a && a.overlays.some((o) => o.win === win)

/** Always transparent: the same window serves frozen (image covers it) and live / show-first (dim over the desktop). */
function createOverlay(display: Display): BrowserWindow {
  const b = display.bounds
  const win = createWindow('/overlay', {
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    // macOS: shown inactive in the show-first flow, so the first click must not be swallowed.
    acceptFirstMouse: true,
    title: 'Glintshot Overlay',
    // Keep the hidden renderer painting, so a reset / new session is on screen the moment the window is shown.
    webPreferences: { backgroundThrottling: false }
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setMenuBarVisibility(false)
  if (SHOW_FIRST_PLATFORM) win.setContentProtection(true)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && ownsWindow(active, win)) {
      event.preventDefault()
      cancelCapture()
    }
  })
  win.on('closed', () => {
    if (pool.get(display.id) === win) pool.delete(display.id)
    const a = active as ActiveCapture | null // begin() may have set it before failing
    if (a && !a.closing && ownsWindow(a, win)) cancelCapture()
  })
  return win
}

/** A pooled overlay for the display (created on the spot if missing). `warm`: loaded, mounted and listening. */
function acquireOverlay(display: Display): { win: BrowserWindow; warm: boolean } {
  const pooled = pool.get(display.id)
  if (pooled && !pooled.isDestroyed()) return { win: pooled, warm: mounted.has(pooled) && !pooled.webContents.isLoading() }
  const win = createOverlay(display)
  pool.set(display.id, win)
  return { win, warm: false }
}

/** Create the missing pool windows and drop the ones whose display is gone. Never while a capture runs. */
function ensurePool(): void {
  if (!poolEnabled || active || starting) return
  const displays = screen.getAllDisplays()
  const ids = new Set(displays.map((d) => d.id))
  for (const [id, win] of pool) {
    if (win.isDestroyed()) pool.delete(id)
    else if (!ids.has(id)) { pool.delete(id); win.destroy() }
  }
  for (const d of displays) if (!pool.has(d.id)) pool.set(d.id, createOverlay(d))
}

function rebuildPool(): void {
  if (active || starting) { poolDirty = true; return }
  poolDirty = false
  const old = [...pool.values()]
  pool.clear()
  for (const win of old) if (!win.isDestroyed()) win.destroy()
  ensurePool()
}

function scheduleRebuild(): void {
  if (!poolEnabled) return
  clearTimeout(poolTimer)
  poolTimer = setTimeout(rebuildPool, POOL_REBUILD_DEBOUNCE_MS)
}

function startOverlayPool(): void {
  setTimeout(() => { poolEnabled = true; ensurePool() }, PREWARM_DELAY_MS)
  screen.on('display-added', scheduleRebuild)
  screen.on('display-removed', scheduleRebuild)
  screen.on('display-metrics-changed', (_e, _display, changed) => {
    // Work-area changes (taskbar / dock auto-hide) do not affect the overlays.
    if (changed.some((m) => m !== 'workArea')) scheduleRebuild()
  })
}

function pushSession(entry: OverlayEntry): void {
  send(entry.win, 'overlay:session', entry.session)
}

function showOverlay(entry: OverlayEntry, focus: boolean): void {
  if (entry.shown || entry.win.isDestroyed()) return
  entry.shown = true
  // Mixed-DPI setups: the window is first created with the primary display's scale, so apply the bounds again.
  entry.win.setBounds(entry.display.bounds)
  if (focus) entry.win.show()
  else entry.win.showInactive()
  if (focus) focusOverlay(entry)
  entry.win.setSkipTaskbar(true)
}

function focusOverlay(entry: OverlayEntry): void {
  if (!entry.shown || entry.win.isDestroyed()) return
  entry.win.moveTop()
  entry.win.focus()
}

/** Hide the capture's overlays (they stay loaded for the next capture) and tell their renderers to reset. */
function hideAll(a: ActiveCapture): void {
  for (const o of a.overlays) {
    o.shown = false
    if (o.win.isDestroyed()) continue
    send(o.win, 'overlay:reset', a.id)
    o.win.hide()
  }
}

/** The capture is over: release it and top up / rebuild the pool once things are quiet. */
function settle(a: ActiveCapture): void {
  if (active === a) active = null
  setTimeout(() => { if (poolDirty) rebuildPool(); else ensurePool() }, POOL_REFILL_DELAY_MS)
}

export function cancelCapture(): void {
  const a = active
  if (!a || a.closing) return
  a.closing = true
  hideAll(a)
  settle(a)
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
    const a = active as ActiveCapture | null // begin() may have set it before failing
    if (a) { a.closing = true; hideAll(a); settle(a) }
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
    const img = (await grabDisplays([target])).get(target.id)
    if (!img) throw new PermissionError('empty screen thumbnail')
    await deliver(img, intent, mode)
    return
  }

  const live = intent === 'record'
  const displays = mode === 'window' ? [target] : screen.getAllDisplays()
  if (!live) checkScreenPermission()

  const slots = displays.map((display) => ({ display, ...acquireOverlay(display) }))
  // Show before the grab only when every overlay is loaded and provably excluded from screen captures.
  const showFirst = SHOW_FIRST_PLATFORM && slots.every((s) => s.warm && s.win.isContentProtected())

  const windowThumbs = new Map<string, NativeImage>()
  // getSources blocks the main thread while it enumerates sources, so in show-first mode it starts after the overlays are up.
  let grab: Promise<Map<number, NativeImage>> | undefined
  let windowsP: Promise<WindowSourceInfo[]> | undefined
  const startGrab = (): void => {
    grab = live ? undefined : grabDisplays(displays)
    windowsP = mode === 'window' ? listWindows(windowThumbs) : undefined
  }
  if (!showFirst) startGrab()

  let images: Map<number, NativeImage> | undefined
  let urls: Map<number, string> | undefined
  let windows: WindowSourceInfo[] | undefined
  if (!showFirst) {
    // Grab first, then show: the overlays must not be on screen while the displays are captured.
    ;[images, windows] = await Promise.all([grab, windowsP])
    if (images) {
      const imgs = images
      const encoded = await Promise.all(displays.map(async (d) => {
        const img = imgs.get(d.id)
        return [d.id, img ? await encodeForOverlay(img) : undefined] as const
      }))
      urls = new Map()
      for (const [id, url] of encoded) if (url) urls.set(id, url)
    }
  }

  const id = randomUUID()
  const a: ActiveCapture = { id, mode, intent, overlays: [], windowThumbs, closing: false }
  active = a

  for (const { display, win } of slots) {
    const session: OverlaySession = {
      sessionId: id,
      mode,
      intent,
      display: { id: display.id, bounds: { ...display.bounds }, scaleFactor: display.scaleFactor },
      screenshotDataUrl: urls?.get(display.id),
      windows: display.id === target.id ? windows : undefined
    }
    a.overlays.push({ win, display, session, image: images?.get(display.id), shown: false })
  }
  const targetEntry = a.overlays.find((o) => o.display.id === target.id)
  // Target first, so its renderer gets the session first.
  const ordered = targetEntry ? [targetEntry, ...a.overlays.filter((o) => o !== targetEntry)] : a.overlays

  for (const o of ordered) pushSession(o)

  if (!showFirst) {
    // The renderer signals 'overlay:ready' once the session (and its frozen image) is painted; this is a safety net.
    for (const entry of ordered) {
      const isTarget = entry === targetEntry
      const arm = (): void => {
        setTimeout(() => { if (active === a && !a.closing) showOverlay(entry, isTarget) }, SHOW_FALLBACK_MS)
      }
      if (slots.find((s) => s.win === entry.win)?.warm) arm()
      else entry.win.once('ready-to-show', arm)
    }
    return
  }

  // Show first; the overlays are excluded from the grab that is already running. They are shown inactive and the target
  // is focused only once the screens are grabbed: taking focus earlier would close open menus / popups before the grab.
  for (const o of ordered) showOverlay(o, false)
  startGrab()
  if (!grab && targetEntry) focusOverlay(targetEntry)

  const fail = (e: unknown): void => {
    if (active !== a || a.closing) return // finish() / cancel owns the outcome
    a.closing = true
    hideAll(a)
    settle(a)
    void reportFailure(e)
  }

  if (grab) {
    for (const o of a.overlays) {
      o.imageReady = grab.then((m) => m.get(o.display.id))
      o.imageReady.catch(() => undefined) // awaited (and reported) by finish(); fail() handles the rest
    }
    grab
      .then(async (grabbed) => {
        if (active !== a || a.closing) return
        for (const o of a.overlays) o.image = grabbed.get(o.display.id)
        // Do not pull focus away from an overlay the user is already working in (e.g. mid-drag on another display).
        if (targetEntry && !a.overlays.some((o) => !o.win.isDestroyed() && o.win.isFocused())) focusOverlay(targetEntry)
        for (const o of ordered) {
          if (active !== a || a.closing) return
          if (!o.image) continue
          const url = await encodeForOverlay(o.image)
          if (active !== a || a.closing) return
          o.session = { ...o.session, screenshotDataUrl: url }
          pushSession(o)
        }
      })
      .catch(fail)
  }
  if (windowsP && targetEntry) {
    windowsP
      .then((list) => {
        if (active !== a || a.closing) return
        targetEntry.session = { ...targetEntry.session, windows: list }
        pushSession(targetEntry)
      })
      .catch(fail)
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
      hideAll(a)
      settle(a)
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
    } else {
      // Show-first flow: the selection may be made before the frozen image arrived.
      const image = entry.image ?? (await entry.imageReady)
      if (image) img = cropToRect(image, entry.display.bounds, result.rect)
    }
    hideAll(a)
    settle(a)
    if (!img || isBlank(img)) throw new PermissionError('empty capture')
    await deliver(img, intent, a.mode)
  } catch (e) {
    hideAll(a)
    settle(a)
    await reportFailure(e)
  }
}

export function registerCapture(): void {
  handle('capture:start', async (_w, mode, intent) => { await startCapture(mode, intent) })
  handle('overlay:getSession', (win) => {
    if (!win) return null
    mounted.add(win)
    if (!active) return null
    return active.overlays.find((o) => o.win === win)?.session ?? null
  })
  handle('overlay:ready', (win, sessionId) => {
    const a = active as ActiveCapture | null // begin() may have set it before failing
    if (!win || !a || a.id !== sessionId || a.closing) return
    const entry = a.overlays.find((o) => o.win === win)
    if (entry) showOverlay(entry, entry.display.id === cursorDisplay().id)
  })
  handle('overlay:finish', async (_w, result) => { await finish(result) })
  handle('overlay:cancel', (_w, sessionId) => { if (active?.id === sessionId) cancelCapture() })
  startOverlayPool()
}

/** Used by the tray / other modules that need to know whether the overlay is up. */
export function isCapturing(): boolean {
  return active !== null || starting
}
