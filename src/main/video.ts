// Video editor backend: media protocol, project load, export pipeline.
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { BrowserWindow, dialog, protocol } from 'electron'
import type { ChildProcess } from 'node:child_process'
import { buildExportArgs, outputDurationMs } from '../shared/video/filtergraph'
import type { ExportOptions, VideoProject } from '../shared/video/project'
import { ensureProbe, runFfmpeg } from './ffmpeg'
import { handle, send } from './ipc'
import { addItem, listItems } from './library'
import { getSettings } from './settings'
import { openVideoWindow } from './windows'

export { ensureProbe }

// Must run before app ready, hence module top level.
protocol.registerSchemesAsPrivileged([
  { scheme: 'glint-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: false } }
])

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.gif': 'image/gif', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'
}
const VIDEO_FILTER = { name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv', 'avi', 'gif'] }
const SAVE_FILTERS: Record<ExportOptions['format'], Electron.FileFilter> = {
  mp4: { name: 'MP4', extensions: ['mp4'] },
  webm: { name: 'WebM', extensions: ['webm'] },
  gif: { name: 'GIF', extensions: ['gif'] }
}

const norm = (p: string): string => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))

/** Files the renderer may stream through glint-media:// (opened in the editor or recorded/exported by the app). */
const allowed = new Set<string>()
let currentPath: string | null = null

function allow(path: string): void { allowed.add(norm(path)) }
function isAllowed(path: string): boolean {
  const n = norm(path)
  if (allowed.has(n)) return true
  return listItems().some((i) => i.kind === 'video' && norm(i.path) === n)
}

/** URL the renderer <video> uses for a local file. */
export function mediaUrl(absPath: string): string {
  return `glint-media://file/${encodeURIComponent(absPath)}`
}

function mediaResponse(request: Request): Response {
  let path: string
  try {
    path = decodeURIComponent(new URL(request.url).pathname.slice(1))
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  if (!isAllowed(path) || !existsSync(path)) return new Response('Not found', { status: 404 })
  let size: number
  try {
    const st = statSync(path)
    if (!st.isFile()) return new Response('Not found', { status: 404 })
    size = st.size
  } catch {
    return new Response('Not found', { status: 404 })
  }
  const headers: Record<string, string> = {
    'Content-Type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes'
  }
  const range = request.headers.get('range')
  let start = 0
  let end = size - 1
  let status = 200
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (!m || (m[1] === '' && m[2] === '')) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    if (m[1] === '') {
      start = Math.max(0, size - Number(m[2]))
    } else {
      start = Number(m[1])
      if (m[2] !== '') end = Math.min(end, Number(m[2]))
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    status = 206
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  }
  headers['Content-Length'] = String(size === 0 ? 0 : end - start + 1)
  if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers })
  const stream = Readable.toWeb(createReadStream(path, { start, end })) as unknown as ReadableStream
  return new Response(stream, { status, headers })
}

/**
 * Open a video in the editor window. Without `path` a file dialog is shown. Resolves to false when the
 * user cancelled or the file does not exist.
 */
export async function openVideoInEditor(path?: string): Promise<boolean> {
  let target = path
  if (!target) {
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [VIDEO_FILTER] })
    target = r.canceled ? undefined : r.filePaths[0]
  }
  if (!target || !existsSync(target)) return false
  currentPath = target
  allow(target)
  openVideoWindow()
  return true
}

interface Job { child: ChildProcess | null; outputPath: string; cancelled: boolean; tempDir: string }
const jobs = new Map<string, Job>()

function dataUrlToBuffer(url: string): Buffer {
  const m = /^data:image\/png;base64,(.*)$/.exec(url)
  if (!m) throw new Error('Invalid text overlay image')
  return Buffer.from(m[1], 'base64')
}

function removeQuiet(path: string, recursive = false): void {
  try { rmSync(path, { force: true, recursive }) } catch { /* best effort */ }
}

async function runExport(
  jobId: string, win: BrowserWindow | null, project: VideoProject, opts: ExportOptions,
  textImages: { id: string; pngDataUrl: string }[]
): Promise<void> {
  const job = jobs.get(jobId)
  if (!job) return
  const totalMs = Math.max(1, outputDurationMs(project))
  try {
    const textInputs = textImages.map((t, i) => {
      const path = join(job.tempDir, `text-${i}.png`)
      writeFileSync(path, dataUrlToBuffer(t.pngDataUrl))
      return { id: t.id, path }
    })
    const args = buildExportArgs(project, opts, textInputs)
    const run = runFfmpeg(args, (ms) => {
      send(win, 'video:exportProgress', { jobId, progress: Math.min(0.99, Math.max(0, ms / totalMs)), done: false })
    })
    job.child = run.child
    if (job.cancelled) run.child.kill()
    await run.done
    if (job.cancelled) throw new Error('cancelled')

    let width = project.width
    let height = project.height
    let durationMs = Math.round(totalMs)
    try {
      const p = await ensureProbe(opts.outputPath)
      width = p.width
      height = p.height
      if (p.durationMs > 0) durationMs = p.durationMs
    } catch { /* keep computed values */ }
    allow(opts.outputPath)
    addItem({ kind: 'video', path: opts.outputPath, width, height, durationMs })
    send(win, 'video:exportProgress', { jobId, progress: 1, done: true, outputPath: opts.outputPath })
  } catch (e) {
    removeQuiet(opts.outputPath)
    if (job.cancelled) send(win, 'video:exportProgress', { jobId, progress: 0, done: true, error: 'cancelled' })
    else send(win, 'video:exportProgress', { jobId, progress: 0, done: true, error: e instanceof Error ? e.message : String(e) })
  } finally {
    removeQuiet(job.tempDir, true)
    jobs.delete(jobId)
  }
}

export function registerVideo(): void {
  protocol.handle('glint-media', (request) => mediaResponse(request))

  handle('video:open', async (_w, path) => { await openVideoInEditor(path) })

  handle('video:load', async () => {
    if (!currentPath || !existsSync(currentPath)) return null
    const probe = await ensureProbe(currentPath)
    return { path: currentPath, fileUrl: mediaUrl(currentPath), probe }
  })

  handle('video:pickOutput', async (win, defaultName, format) => {
    const opts: Electron.SaveDialogOptions = {
      defaultPath: join(getSettings().saveDir, defaultName),
      filters: [SAVE_FILTERS[format]]
    }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    const ext = `.${format}`
    return r.filePath.toLowerCase().endsWith(ext) ? r.filePath : r.filePath + ext
  })

  handle('video:export', (win, project, opts, textImages) => {
    if (!isAllowed(project.sourcePath)) throw new Error('Source video was not opened in the editor')
    if (norm(project.sourcePath) === norm(opts.outputPath)) throw new Error('Output must differ from the source file')
    const jobId = randomUUID()
    const tempDir = mkdtempSync(join(tmpdir(), 'glintshot-export-'))
    jobs.set(jobId, { child: null, outputPath: opts.outputPath, cancelled: false, tempDir })
    void runExport(jobId, win, project, opts, textImages ?? [])
    return jobId
  })

  handle('video:cancelExport', (_w, jobId) => {
    const job = jobs.get(jobId)
    if (!job) return
    job.cancelled = true
    job.child?.kill()
  })
}
