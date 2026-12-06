// Screen recorder. A hidden renderer window hosts getDisplayMedia + MediaRecorder and streams webm chunks to a temp
// file; when recording ends the file is cropped / transcoded with ffmpeg into the library.
import {
  app, BrowserWindow, desktopCapturer, Notification, screen, session, shell, systemPreferences,
  type Display, type DesktopCapturerSource, type DownloadItem
} from 'electron'
import { createWriteStream, mkdirSync, statSync, type WriteStream } from 'node:fs'
import { copyFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { RecorderState, RecorderStatus, RecordingRequest, Rect, Settings } from '../shared/types'
import {
  buildCursorTrack, buildTranscodeArgs, buildWebcamTranscodeArgs, computeCrop, CURSOR_SAMPLE_MS, hudPosition, HUD_SIZE,
  normalizeWebcam, pushCursorSample, sidecarPath, WEBCAM_DOWNLOAD_NAME, WEBCAM_ERROR_DOWNLOAD_NAME, type RawCursorSample
} from '../shared/recording'
import { runFfmpeg, probeVideo, type FfmpegRun } from './ffmpeg'
import { t } from './i18n-main'
import { broadcast, handle, send } from './ipc'
import { addItem, nextOutputPath } from './library'
import { getSettings } from './settings'
import { createWindow } from './windows'

const REGION_GAP = 3
const FINISH_TIMEOUT_MS = 15_000
const READY_TIMEOUT_MS = 10_000
/** How long to wait, once the screen recording is flushed, for the webcam file to start / finish arriving. */
const WEBCAM_START_TIMEOUT_MS = 5_000
const WEBCAM_DONE_TIMEOUT_MS = 120_000

/** Cursor positions in absolute screen DIP, timed on the output video's timeline. */
interface CursorClock {
  raw: RawCursorSample[]
  /** Wall time of t = 0 */
  originAt: number
  pausedMs: number
  /** Wall time the current pause began, 0 when not paused */
  pausedSince: number
  /** True once the hidden window reported that MediaRecorder actually started */
  synced: boolean
}

/**
 * The webcam is recorded by a second MediaRecorder in the hidden window. Its file reaches main as a download of a blob
 * URL (intercepted with `will-download`), and failures as a download of a tiny data: URL, so no extra IPC is needed.
 */
interface WebcamState {
  tempPath: string
  error?: string
  /** Error toast already shown */
  notified: boolean
  item?: DownloadItem
  started: Promise<void>
  done: Promise<boolean>
  markStarted: () => void
  markDone: (ok: boolean) => void
}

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
  cursor: CursorClock
  webcam: WebcamState | null
}

let session_: Session | null = null
let state: RecorderState = 'idle'
let status: RecorderStatus = { state: 'idle', elapsedMs: 0 }
let startedAt = 0
let pausedAt = 0
let pausedTotal = 0
let tick: NodeJS.Timeout | null = null
let countdownTimer: NodeJS.Timeout | null = null
let cursorTimer: NodeJS.Timeout | null = null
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
  if (cursorTimer) { clearInterval(cursorTimer); cursorTimer = null }
}

// ---------------------------------------------------------------- cursor track

/** Recorded area in screen DIP. A raw (uncropped) fallback always covers the full display. */
function recordedArea(s: Session, raw = false): Rect {
  const b = s.display.bounds
  const r = raw ? undefined : s.req.region
  return r ? { x: b.x + r.x, y: b.y + r.y, width: r.width, height: r.height } : { x: b.x, y: b.y, width: b.width, height: b.height }
}

function sampleCursor(c: CursorClock): void {
  if (c.pausedSince) return
  const now = Date.now()
  const p = screen.getCursorScreenPoint()
  pushCursorSample(c.raw, { t: now - c.originAt - c.pausedMs, x: p.x, y: p.y })
}

function startCursor(s: Session): void {
  const c = s.cursor
  c.raw = []; c.originAt = Date.now(); c.pausedMs = 0; c.pausedSince = 0; c.synced = false
  if (cursorTimer) clearInterval(cursorTimer)
  sampleCursor(c)
  cursorTimer = setInterval(() => sampleCursor(c), CURSOR_SAMPLE_MS)
}

/** MediaRecorder really started now: restart the cursor timeline so t = 0 matches the first video frame. */
function syncCursor(s: Session): void {
  const c = s.cursor
  if (c.synced || !cursorTimer) return
  const now = Date.now()
  c.synced = true
  c.raw = []; c.originAt = now; c.pausedMs = 0
  if (c.pausedSince) c.pausedSince = now
  else sampleCursor(c)
}

function pauseCursor(s: Session): void {
  if (!s.cursor.pausedSince) s.cursor.pausedSince = Date.now()
}

function resumeCursor(s: Session): void {
  const c = s.cursor
  if (!c.pausedSince) return
  c.pausedMs += Date.now() - c.pausedSince
  c.pausedSince = 0
}

async function writeCursorTrack(s: Session, outPath: string, size: { width: number; height: number }, raw: boolean): Promise<string | undefined> {
  const path = sidecarPath(outPath, 'cursor.json')
  try {
    await writeFile(path, JSON.stringify(buildCursorTrack(s.cursor.raw, recordedArea(s, raw), size)))
    return path
  } catch {
    await rm(path, { force: true }).catch(() => undefined)
    return undefined
  }
}

// ---------------------------------------------------------------- webcam

function createWebcamState(tempPath: string): WebcamState {
  let markStarted!: () => void
  let markDone!: (ok: boolean) => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  const done = new Promise<boolean>((resolve) => { markDone = resolve })
  return { tempPath, notified: false, started, done, markStarted, markDone }
}

/** The camera part failed: the screen recording carries on; tell the user once. */
function webcamFailed(s: Session, message: string, messageKey = 'settings:recording.webcamError'): void {
  const w = s.webcam
  if (!w) return
  w.error ??= message
  w.markStarted()
  w.markDone(false)
  if (!w.notified && state !== 'idle') {
    w.notified = true
    toast('error', messageKey, { message: w.error })
  }
}

const delay = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms))

/** Wait for the webcam file the hidden window hands over after stopping. False if it failed or never arrived. */
async function waitWebcam(w: WebcamState): Promise<boolean> {
  if (w.error) return false
  const started = await Promise.race([w.started.then(() => true), delay(WEBCAM_START_TIMEOUT_MS, false)])
  if (!started) return false
  return Promise.race([w.done, delay(WEBCAM_DONE_TIMEOUT_MS, false)])
}

function installDownloadHandler(): void {
  session.defaultSession.on('will-download', (event, item, wc) => {
    if (!recWin || recWin.isDestroyed() || wc !== recWin.webContents) return
    const s = session_
    const w = s?.webcam
    if (!s || !w) { event.preventDefault(); return }
    const name = item.getFilename()
    if (name === WEBCAM_ERROR_DOWNLOAD_NAME && item.getURL().startsWith('data:')) {
      event.preventDefault()
      const url = item.getURL()
      let message = ''
      try { message = decodeURIComponent(url.slice(url.indexOf(',') + 1)) } catch { /* keep the generic text */ }
      webcamFailed(s, message || t('recorder:errors.noData'))
      return
    }
    if (name !== WEBCAM_DOWNLOAD_NAME || w.error || w.item) { event.preventDefault(); return }
    item.setSavePath(w.tempPath)
    w.item = item
    w.markStarted()
    item.once('done', (_e, st) => {
      if (st === 'completed') w.markDone(true)
      else webcamFailed(s, st)
    })
  })
}

/** Move / transcode the webcam recording next to the output. Returns its final path, if any. */
async function saveWebcam(s: Session, outPath: string, raw: boolean, ok: boolean): Promise<string | undefined> {
  const w = s.webcam
  if (!w) return undefined
  let size: number
  try { size = statSync(w.tempPath).size } catch { size = 0 }
  if (!ok || size === 0) {
    webcamFailed(s, w.error ?? t('recorder:errors.noData'))
    return undefined
  }
  const webmDest = sidecarPath(outPath, 'webcam.webm')
  if (!raw && !quitting && s.settings.format === 'mp4') {
    const dest = sidecarPath(outPath, 'webcam.mp4')
    try {
      ffmpegRun = runFfmpeg(buildWebcamTranscodeArgs(w.tempPath, dest, s.settings.quality))
      await ffmpegRun.done
      return dest
    } catch {
      await rm(dest, { force: true }).catch(() => undefined)
      // fall back to the original webm below
    } finally {
      ffmpegRun = null
    }
  }
  try {
    await copyFile(w.tempPath, webmDest)
    return webmDest
  } catch (e) {
    await rm(webmDest, { force: true }).catch(() => undefined)
    webcamFailed(s, e instanceof Error ? e.message : String(e))
    return undefined
  }
}

async function discardTemp(s: Session | null): Promise<void> {
  if (!s) return
  s.stream.destroy()
  await rm(s.tempPath, { force: true }).catch(() => undefined)
  if (s.webcam) {
    // A download still in flight is cancelled with its window; give it no chance to recreate the file.
    s.webcam.error ??= 'discarded'
    s.webcam.markStarted(); s.webcam.markDone(false)
    if (s.webcam.item?.getState() === 'progressing') s.webcam.item.cancel()
    await rm(s.webcam.tempPath, { force: true }).catch(() => undefined)
  }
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
    const webcamSettings = normalizeWebcam(rec.webcam)
    let webcamDenied = false
    if (webcamSettings.enabled && process.platform === 'darwin') {
      webcamDenied = !(await systemPreferences.askForMediaAccess('camera').catch(() => false))
    }

    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
    const source = pickSource(sources, display)
    if (!source) { return await fail(t('recorder:errors.noDisplay')) }

    const dir = join(tmpdir(), 'glintshot-rec')
    mkdirSync(dir, { recursive: true })
    const tempPath = join(dir, `rec-${Date.now()}.webm`)
    const stream = createWriteStream(tempPath)
    const stamp = basename(tempPath, '.webm')
    const s: Session = {
      req, display, settings: rec, microphone, source, tempPath, stream, bytes: 0,
      cursor: { raw: [], originAt: 0, pausedMs: 0, pausedSince: 0, synced: false },
      webcam: webcamSettings.enabled ? createWebcamState(join(dir, `${stamp}.webcam.webm`)) : null
    }
    stream.on('error', (e) => { s.writeError = e })
    session_ = s

    installDisplayMediaHandler(s)
    publish({ state: 'countdown', elapsedMs: 0, countdown: rec.countdownSeconds || undefined, error: undefined, outputPath: undefined })
    if (webcamDenied) webcamFailed(s, 'denied', 'settings:recording.webcamDenied')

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
    startCursor(s)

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
  if (session_) pauseCursor(session_)
  send(recWin, 'recorder:command', { type: 'pause' })
  publish({ state: 'paused' })
}

export function resumeRecording(): void {
  if (state !== 'paused') return
  pausedTotal += Date.now() - pausedAt
  pausedAt = 0
  if (session_) resumeCursor(session_)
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
  let size: number
  try { size = statSync(s.tempPath).size } catch { size = 0 }
  if (size === 0 || s.writeError) {
    return fail(rendererError ?? s.writeError?.message ?? t('recorder:errors.noData'))
  }
  // The webcam file is handed over as a download from the hidden window: it must stay open until that completes.
  const webcamOk = s.webcam ? await waitWebcam(s.webcam) : false
  closeWindow(recWin); recWin = null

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

  const cursorPath = await writeCursorTrack(s, outPath, { width, height }, raw)
  const webcamPath = await saveWebcam(s, outPath, raw, webcamOk)
  try {
    addItem({ kind: 'video', path: outPath, width, height, durationMs, cursorPath, webcamPath })
  } catch (e) {
    for (const p of [cursorPath, webcamPath]) if (p) await rm(p, { force: true }).catch(() => undefined)
    return fail(e instanceof Error ? e.message : String(e))
  }
  await rm(s.tempPath, { force: true }).catch(() => undefined)
  if (s.webcam) await rm(s.webcam.tempPath, { force: true }).catch(() => undefined)
  resetToIdle({ outputPath: outPath })
  toast('success', raw ? 'recorder:toast.savedRaw' : 'recorder:toast.saved', { name: basename(outPath) })
  notifySaved(outPath, raw)
}

// ---------------------------------------------------------------- IPC

export function registerRecorder(): void {
  installPermissionHandlers()
  installDownloadHandler()

  handle('recorder:start', async (_win, req) => { await startRecording(req) })
  handle('recorder:stop', async () => { await stopRecording() })
  handle('recorder:pause', () => { pauseRecording() })
  handle('recorder:resume', () => { resumeRecording() })
  handle('recorder:cancel', async () => { await cancelRecording() })
  handle('recorder:status', (win) => {
    // The hidden host calls this once its command listener is registered: that is its "ready" signal.
    if (win && win === recWin && readyResolve) { readyResolve(); readyResolve = null }
    // ...and calls it again right after MediaRecorder.start(): that aligns the cursor track with the first frame.
    else if (win && win === recWin && session_ && (state === 'recording' || state === 'paused')) syncCursor(session_)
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
