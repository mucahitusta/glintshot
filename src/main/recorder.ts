// Screen recorder. A hidden renderer window hosts getDisplayMedia + MediaRecorder and streams webm chunks to a temp
// file; when recording ends the file is cropped / transcoded with ffmpeg into the library.
import {
  app, BrowserWindow, desktopCapturer, Notification, screen, session, shell, systemPreferences,
  type Display, type DesktopCapturerSource
} from 'electron'
import { createWriteStream, mkdirSync, statSync, type WriteStream } from 'node:fs'
import { copyFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { RecorderState, RecorderStatus, RecordingRequest, Settings } from '../shared/types'
import { buildTranscodeArgs, computeCrop, hudPosition, HUD_SIZE } from '../shared/recording'
import { runFfmpeg, probeVideo, type FfmpegRun } from './ffmpeg'
import { t } from './i18n-main'
import { broadcast, handle, send } from './ipc'
import { addItem, nextOutputPath } from './library'
import { getSettings } from './settings'
import { createWindow } from './windows'

const REGION_GAP = 3
const FINISH_TIMEOUT_MS = 15_000
const READY_TIMEOUT_MS = 10_000

interface Session {
  req: RecordingRequest
  display: Display
  settings: Settings['recording']
  microphone: boolean
  source: DesktopCapturerSource
  tempPath: string
  stream: WriteStream
  writeError?: Error
  bytes: number
}

let session_: Session | null = null
let state: RecorderState = 'idle'
let status: RecorderStatus = { state: 'idle', elapsedMs: 0 }
let startedAt = 0
let pausedAt = 0
let pausedTotal = 0
let tick: NodeJS.Timeout | null = null
let countdownTimer: NodeJS.Timeout | null = null
let recWin: BrowserWindow | null = null
let hudWin: BrowserWindow | null = null
let frameWin: BrowserWindow | null = null
let busy = false
let cancelRequested = false
let quitting = false
let quitHandled = false
let finalizing: Promise<void> | null = null
let ffmpegRun: FfmpegRun | null = null
let readyResolve: (() => void) | null = null
let finishedResolve: ((error?: string) => void) | null = null
let finishedPromise: Promise<string | undefined> | null = null
const liveNotifications = new Set<Notification>()

const currentState = (): RecorderState => state
const isActive = (): boolean => state !== 'idle'
export const isRecording = (): boolean => state === 'recording' || state === 'paused' || state === 'countdown'

function elapsed(): number {
  if (!startedAt) return 0
  return Math.max(0, (pausedAt || Date.now()) - startedAt - pausedTotal)
}

export function getRecorderStatus(): RecorderStatus {
  return { ...status, elapsedMs: state === 'recording' || state === 'paused' ? elapsed() : status.elapsedMs }
}

function refreshTrayLater(): void {
  void (async () => {
    try {
      const mod = (await import('./tray')) as unknown as { refreshTray?: () => void }
      if (typeof mod.refreshTray === 'function') mod.refreshTray()
    } catch {
      // tray is optional
    }
  })()
}

function publish(patch: Partial<RecorderStatus> & { state?: RecorderState } = {}): void {
  if (patch.state) state = patch.state
  status = { ...status, ...patch, state, elapsedMs: state === 'recording' || state === 'paused' ? elapsed() : (patch.elapsedMs ?? status.elapsedMs) }
  broadcast('recorder:status', status)
  if (patch.state) refreshTrayLater()
}

function toast(kind: 'success' | 'error', messageKey: string, params?: Record<string, string | number>): void {
  broadcast('toast', { kind, messageKey, params })
}

// ---------------------------------------------------------------- windows

const isOwnUrl = (url: string): boolean => {
  if (url.startsWith('file://')) return true
  const dev = process.env.ELECTRON_RENDERER_URL
  if (!dev) return false
  try { return url.startsWith(new URL(dev).origin) } catch { return false }
}

function installPermissionHandlers(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, _permission, callback, details) => callback(isOwnUrl(details.requestingUrl)))
  ses.setPermissionCheckHandler((_wc, _permission, requestingOrigin) => isOwnUrl(requestingOrigin))
}

function installDisplayMediaHandler(s: Session): void {
  const wayland = process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland'
  const loopback = s.settings.systemAudio && (process.platform === 'win32' || process.platform === 'darwin')
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => callback({ video: s.source, audio: loopback ? 'loopback' : undefined }),
    { useSystemPicker: wayland }
  )
}

function closeWindow(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed()) win.destroy()
}

function openRecorderWindow(): BrowserWindow {
  const win = createWindow('/recorder', {
    show: false, width: 320, height: 240, skipTaskbar: true,
    webPreferences: { backgroundThrottling: false }
  })
  win.webContents.on('render-process-gone', () => {
    if (win !== recWin) return
    recWin = null
    onFinished(t('recorder:errors.crashed'))
  })
  recWin = win
  return win
}

function openHud(display: Display, region: RecordingRequest['region']): void {
  const pos = hudPosition(display.bounds, region)
  const win = createWindow('/hud', {
    x: pos.x, y: pos.y, width: HUD_SIZE.width, height: HUD_SIZE.height,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    webPreferences: { backgroundThrottling: false }
  })
  win.setContentProtection(true)
  win.setAlwaysOnTop(true, 'screen-saver')
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.showInactive() })
  hudWin = win
}

const FRAME_HTML = encodeURIComponent(
  '<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">' +
  '<div style="position:fixed;inset:0;box-sizing:border-box;border:2px dashed #3034FF;box-shadow:0 0 0 1px rgba(255,255,255,.55)"></div>' +
  '</body></html>'
)

function openRegionFrame(display: Display, region: NonNullable<RecordingRequest['region']>): void {
  const win = new BrowserWindow({
    x: Math.round(display.bounds.x + region.x - REGION_GAP),
    y: Math.round(display.bounds.y + region.y - REGION_GAP),
    width: Math.round(region.width + REGION_GAP * 2),
    height: Math.round(region.height + REGION_GAP * 2),
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false, fullscreenable: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  win.setIgnoreMouseEvents(true)
  win.setContentProtection(true)
  win.setAlwaysOnTop(true, 'screen-saver')
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.showInactive() })
  void win.loadURL(`data:text/html;charset=utf-8,${FRAME_HTML}`)
  frameWin = win
}

function closeOverlays(): void {
  closeWindow(frameWin); frameWin = null
  closeWindow(hudWin); hudWin = null
}

// ---------------------------------------------------------------- lifecycle helpers

function clearTimers(): void {
  if (tick) { clearInterval(tick); tick = null }
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null }
}

async function discardTemp(s: Session | null): Promise<void> {
  if (!s) return
  s.stream.destroy()
  await rm(s.tempPath, { force: true }).catch(() => undefined)
}

function resetToIdle(patch: Partial<RecorderStatus> = {}): void {
  clearTimers()
  closeOverlays()
  closeWindow(recWin); recWin = null
  session.defaultSession.setDisplayMediaRequestHandler(null)
  session_ = null
  startedAt = 0; pausedAt = 0; pausedTotal = 0
  cancelRequested = false
  busy = false
  finishedResolve = null; finishedPromise = null; readyResolve = null
  status = { state: 'idle', elapsedMs: 0 }
  state = 'idle'
  publish({ state: 'idle', elapsedMs: 0, ...patch })
}

async function fail(message: string): Promise<void> {
  const s = session_
  resetToIdle({ error: message })
  await discardTemp(s)
  toast('error', 'recorder:toast.error', { message })
}

function pickSource(sources: DesktopCapturerSource[], display: Display): DesktopCapturerSource | undefined {
  const byId = sources.find((s) => s.display_id === String(display.id))
  if (byId) return byId
  const index = screen.getAllDisplays().findIndex((d) => d.id === display.id)
  return (index >= 0 && sources.length === screen.getAllDisplays().length ? sources[index] : undefined) ?? sources[0]
}

// ---------------------------------------------------------------- start

export async function startRecording(req: RecordingRequest): Promise<void> {
  if (busy || isActive()) return
  busy = true
  cancelRequested = false
  try {
    const rec = { ...getSettings().recording }
    const display = screen.getAllDisplays().find((d) => d.id === req.displayId) ?? screen.getPrimaryDisplay()

    if (process.platform === 'darwin') {
      const access = systemPreferences.getMediaAccessStatus('screen')
      if (access === 'denied' || access === 'restricted') { return await fail(t('recorder:errors.screenAccess')) }
    }
    let microphone = rec.microphone
    if (microphone && process.platform === 'darwin') {
      microphone = await systemPreferences.askForMediaAccess('microphone').catch(() => false)
    }

    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
    const source = pickSource(sources, display)
    if (!source) { return await fail(t('recorder:errors.noDisplay')) }

    const dir = join(tmpdir(), 'glintshot-rec')
    mkdirSync(dir, { recursive: true })
    const tempPath = join(dir, `rec-${Date.now()}.webm`)
    const stream = createWriteStream(tempPath)
    const s: Session = { req, display, settings: rec, microphone, source, tempPath, stream, bytes: 0 }
    stream.on('error', (e) => { s.writeError = e })
    session_ = s

    installDisplayMediaHandler(s)
    publish({ state: 'countdown', elapsedMs: 0, countdown: rec.countdownSeconds || undefined, error: undefined, outputPath: undefined })

    const win = openRecorderWindow()
    openHud(display, req.region)
    if (req.region) openRegionFrame(display, req.region)

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(t('recorder:errors.notReady'))), READY_TIMEOUT_MS)
      readyResolve = () => { clearTimeout(timer); resolve() }
      win.once('closed', () => { clearTimeout(timer); resolve() })
    })
    if (cancelRequested || session_ !== s) return

    if (rec.countdownSeconds > 0) {
      await new Promise<void>((resolve) => {
        let left = rec.countdownSeconds
        publish({ countdown: left })
        countdownTimer = setInterval(() => {
          left -= 1
          if (cancelRequested || left <= 0) { clearInterval(countdownTimer!); countdownTimer = null; resolve(); return }
          publish({ countdown: left })
        }, 1000)
      })
      if (cancelRequested || session_ !== s) return
    }

    finishedPromise = new Promise<string | undefined>((resolve) => { finishedResolve = resolve })
    startedAt = Date.now(); pausedAt = 0; pausedTotal = 0
    publish({ state: 'recording', countdown: undefined })
    tick = setInterval(() => publish(), 250)

    // A short-lived user gesture lets getDisplayMedia run in the hidden window without a visible click.
    await recWin?.webContents.executeJavaScript('void 0', true).catch(() => undefined)
    send(recWin, 'recorder:command', {
      type: 'start', sourceId: source.id, fps: rec.fps, microphone, systemAudio: rec.systemAudio && process.platform !== 'linux'
    })
  } catch (e) {
    busy = false
    await fail(e instanceof Error ? e.message : String(e))
  }
}

// ---------------------------------------------------------------- stop / pause / cancel

export async function stopRecording(): Promise<void> {
  if (state === 'countdown') return cancelRecording()
  if (state !== 'recording' && state !== 'paused') return
  if (pausedAt) { pausedTotal += Date.now() - pausedAt; pausedAt = 0 }
  const frozen = elapsed()
  clearTimers()
  closeWindow(frameWin); frameWin = null
  const done = finishedPromise
  publish({ state: 'processing', elapsedMs: frozen })
  send(recWin, 'recorder:command', { type: 'stop' })
  const error = await Promise.race([
    done ?? Promise.resolve(undefined),
    new Promise<string>((resolve) => setTimeout(() => resolve(t('recorder:errors.stopTimeout')), FINISH_TIMEOUT_MS))
  ])
  if (currentState() === 'processing' && !finalizing) onFinished(error)
  await finalizing
}

export function pauseRecording(): void {
  if (state !== 'recording') return
  pausedAt = Date.now()
  send(recWin, 'recorder:command', { type: 'pause' })
  publish({ state: 'paused' })
}

export function resumeRecording(): void {
  if (state !== 'paused') return
  pausedTotal += Date.now() - pausedAt
  pausedAt = 0
  send(recWin, 'recorder:command', { type: 'resume' })
  publish({ state: 'recording' })
}

export async function cancelRecording(): Promise<void> {
  if (state === 'idle' || state === 'processing') return
  cancelRequested = true
  send(recWin, 'recorder:command', { type: 'cancel' })
  const s = session_
  resetToIdle()
  await discardTemp(s)
}

// ---------------------------------------------------------------- finishing

/** Called once the hidden window reports it has flushed every chunk (or died). */
function onFinished(error?: string): void {
  finishedResolve?.(error)
  finishedResolve = null
  const s = session_
  if (!s || finalizing || state === 'idle') return
  if (state !== 'processing') {
    clearTimers()
    closeWindow(frameWin); frameWin = null
    publish({ state: 'processing', elapsedMs: elapsed() })
  }
  finalizing = finalize(s, error).finally(() => { finalizing = null })
}

function closeStream(s: Session): Promise<void> {
  return new Promise((resolve) => {
    if (s.stream.destroyed || s.stream.writableFinished) return resolve()
    s.stream.end(() => resolve())
  })
}

function notifySaved(path: string, raw: boolean): void {
  if (!getSettings().showNotifications || !Notification.isSupported()) return
  const n = new Notification({
    title: t('recorder:notify.savedTitle'),
    body: t(raw ? 'recorder:notify.rawBody' : 'recorder:notify.savedBody', { name: basename(path) })
  })
  n.on('click', () => {
    void (async () => {
      try {
        const mod = (await import('./video')) as unknown as { openVideoInEditor?: (p: string) => unknown }
        if (typeof mod.openVideoInEditor === 'function') { await mod.openVideoInEditor(path); return }
      } catch {
        // fall through to the file manager
      }
      shell.showItemInFolder(path)
    })()
  })
  liveNotifications.add(n)
  n.on('close', () => liveNotifications.delete(n))
  n.show()
}

async function finalize(s: Session, rendererError?: string): Promise<void> {
  await closeStream(s)
  closeWindow(recWin); recWin = null
  let size: number
  try { size = statSync(s.tempPath).size } catch { size = 0 }
  if (size === 0 || s.writeError) {
    return fail(rendererError ?? s.writeError?.message ?? t('recorder:errors.noData'))
  }

  const rec = s.settings
  let outPath: string | undefined
  let raw = false
  let width = 0
  let height = 0
  let durationMs = 0
  try {
    const src = await probeVideo(s.tempPath)
    width = src.width; height = src.height
    if (quitting) throw new Error('quit')
    const crop = computeCrop(
      s.req.region,
      { width: s.display.bounds.width, height: s.display.bounds.height, scaleFactor: s.display.scaleFactor },
      { width: src.width, height: src.height }
    )
    const target = nextOutputPath(rec.format, 'recording')
    try {
      ffmpegRun = runFfmpeg(
        buildTranscodeArgs({ input: s.tempPath, output: target, format: rec.format, crop, fps: rec.fps, quality: rec.quality, hasAudio: src.hasAudio })
      )
      await ffmpegRun.done
    } catch (e) {
      await rm(target, { force: true }).catch(() => undefined)
      throw e
    } finally {
      ffmpegRun = null
    }
    outPath = target
    width = crop.width; height = crop.height
    try {
      const out = await probeVideo(target)
      width = out.width; height = out.height; durationMs = out.durationMs
    } catch {
      durationMs = src.durationMs
    }
  } catch {
    // Never lose a recording: keep the raw webm in the save dir.
    try {
      const dest = nextOutputPath('webm', 'recording')
      await copyFile(s.tempPath, dest)
      outPath = dest
      raw = true
      try {
        const p = await probeVideo(dest)
        width = p.width; height = p.height; durationMs = p.durationMs
      } catch {
        // dimensions stay as probed from the temp file, if any
      }
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
  }

  try {
    addItem({ kind: 'video', path: outPath, width, height, durationMs })
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  await rm(s.tempPath, { force: true }).catch(() => undefined)
  resetToIdle({ outputPath: outPath })
  toast('success', raw ? 'recorder:toast.savedRaw' : 'recorder:toast.saved', { name: basename(outPath) })
  notifySaved(outPath, raw)
}

// ---------------------------------------------------------------- IPC

export function registerRecorder(): void {
  installPermissionHandlers()

  handle('recorder:start', async (_win, req) => { await startRecording(req) })
  handle('recorder:stop', async () => { await stopRecording() })
  handle('recorder:pause', () => { pauseRecording() })
  handle('recorder:resume', () => { resumeRecording() })
  handle('recorder:cancel', async () => { await cancelRecording() })
  handle('recorder:status', (win) => {
    // The hidden host calls this once its command listener is registered: that is its "ready" signal.
    if (win && win === recWin && readyResolve) { readyResolve(); readyResolve = null }
    return getRecorderStatus()
  })
  handle('recorder:chunk', async (win, data) => {
    const s = session_
    if (!s || win !== recWin || s.stream.destroyed || cancelRequested) return
    const buf = Buffer.from(data as ArrayBuffer)
    s.bytes += buf.length
    await new Promise<void>((resolve) => {
      s.stream.write(buf, (err) => { if (err) s.writeError = err; resolve() })
    })
  })
  handle('recorder:finished', (win, error) => {
    if (win !== recWin || !session_ || cancelRequested) return
    onFinished(error || undefined)
  })

  app.on('before-quit', (event) => {
    if (quitHandled || state === 'idle') return
    event.preventDefault()
    quitHandled = true
    quitting = true
    void (async () => {
      try {
        if (state === 'recording' || state === 'paused') await stopRecording()
        else if (state === 'countdown') await cancelRecording()
        ffmpegRun?.child.kill()
        await finalizing
      } catch {
        // best effort: quit regardless
      } finally {
        app.quit()
      }
    })()
  })
}
