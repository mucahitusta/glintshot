// Composition export: one encoder ffmpeg fed with renderer-composed RGBA frames (stdin) and mixing the audio, plus
// lazily spawned per-clip decoder ffmpegs streamed to the renderer over glint-frames://<jobId>/<clipId>.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute } from 'node:path'
import type { BrowserWindow } from 'electron'
import {
  audioPlan, buildDecoderArgs, buildEncoderArgs, decoderClips, exportRange, type Composition, type DecoderPlan
} from '../../shared/comp'
import type { CompExportOptions, CompExportProgress, ExportSession } from '../../shared/comp/io'
import { ensureProbe, ffmpegPath } from '../ffmpeg'
import { send } from '../ipc'
import { addItem } from '../library'
import { allowMedia, isMediaAllowed, pathKey } from './access'
import { removeQuiet } from './project'

const PROGRESS_INTERVAL_MS = 100
const MAX_SIDE = 8192

interface DecoderEntry { plan: DecoderPlan; path: string; child: ChildProcess | null; fetched: boolean }

interface Job {
  id: string
  win: BrowserWindow
  wcId: number
  outputPath: string
  frames: number
  fps: number
  frameBytes: number
  written: number
  encoder: ChildProcess
  stderr: string
  exit: Promise<number | null>
  exited: boolean
  failed: Error | null
  cancelled: boolean
  ending: boolean
  decoders: Map<string, DecoderEntry>
  lastProgressAt: number
  onWindowClosed: () => void
}

const jobs = new Map<string, Job>()

/** Turn ffmpeg stderr into one readable sentence. */
export function readableFfmpegError(stderr: string, fallback = 'Export failed'): string {
  const s = stderr
  const missing = /([^\r\n]+?): No such file or directory/i.exec(s)
  if (missing) return `A media file is missing: ${basename(missing[1].trim())}`
  if (/Permission denied/i.test(s)) return 'Permission denied: cannot read a media file or write the output file (is it open in another program?)'
  if (/No space left on device/i.test(s)) return 'The disk is full'
  if (/Invalid data found when processing input|moov atom not found/i.test(s)) return 'A media file is damaged or in an unsupported format'
  if (/matches no streams/i.test(s)) return 'A media file has no audio stream although one was expected'
  if (/Unknown encoder|Encoder not found/i.test(s)) return 'The required encoder is not available in this ffmpeg build'
  if (/not divisible by 2/i.test(s)) return 'The output size must have an even width and height'
  if (/Error (?:while )?opening (?:output|encoder)|Could not open file/i.test(s)) return 'Cannot write the output file'
  const last = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()
  return last ? `${fallback}: ${last}` : fallback
}

function progress(job: Job, phase: CompExportProgress['phase'], extra: Partial<CompExportProgress> = {}): void {
  send(job.win, 'comp:exportProgress', { jobId: job.id, phase, frame: job.written, frames: job.frames, ...extra })
}

function killDecoders(job: Job): void {
  for (const d of job.decoders.values()) {
    if (d.child && d.child.exitCode === null) d.child.kill()
  }
}

function killJob(job: Job): void {
  killDecoders(job)
  if (!job.exited) job.encoder.kill()
}

function dispose(job: Job): void {
  jobs.delete(job.id)
  if (!job.win.isDestroyed()) job.win.removeListener('closed', job.onWindowClosed)
}

/** Kill and delete the output after the encoder has really exited (Windows keeps the file locked until then). */
async function abort(job: Job): Promise<void> {
  killJob(job)
  await job.exit
  removeQuiet(job.outputPath)
}

/** Kill every export job of a window (it was closed). */
export function killJobsForWindow(wcId: number): void {
  for (const job of [...jobs.values()]) {
    if (job.wcId !== wcId) continue
    job.cancelled = true
    dispose(job)
    void abort(job)
  }
}

function ownJob(win: BrowserWindow | null, jobId: string): Job {
  const job = jobs.get(jobId)
  if (!job || !win || job.wcId !== win.webContents.id) throw new Error('Unknown export job')
  return job
}

function validate(comp: Composition, opts: CompExportOptions): string {
  if (!['mp4', 'webm', 'mov', 'gif'].includes(opts.format)) throw new Error(`Unsupported format ${String(opts.format)}`)
  const evenOk = (n: number): boolean => Number.isInteger(n) && n >= 2 && n <= MAX_SIDE && n % 2 === 0
  if (!evenOk(opts.width) || !evenOk(opts.height)) throw new Error('The output size must be even numbers between 2 and 8192')
  if (!(opts.fps > 0 && opts.fps <= 120)) throw new Error('The frame rate must be between 1 and 120')
  if (typeof opts.outputPath !== 'string' || !isAbsolute(opts.outputPath)) throw new Error('Invalid output path')
  const ext = `.${opts.format}`
  const out = extname(opts.outputPath).toLowerCase() === ext ? opts.outputPath : `${opts.outputPath}${ext}`
  const outKey = pathKey(out)
  for (const a of Object.values(comp.assets)) {
    if (pathKey(a.path) === outKey) throw new Error('The output file must differ from the media files used in the project')
  }
  return out
}

function checkMedia(paths: Iterable<string>): void {
  for (const p of paths) {
    if (!isMediaAllowed(p)) throw new Error(`Media file was not opened in the editor: ${basename(p)}`)
    if (!existsSync(p)) throw new Error(`A media file is missing: ${basename(p)}`)
  }
}

export function exportBegin(win: BrowserWindow | null, comp: Composition, rawOpts: CompExportOptions): ExportSession {
  if (!win) throw new Error('No window')
  const outputPath = validate(comp, rawOpts)
  const opts: CompExportOptions = { ...rawOpts, outputPath }
  const range = exportRange(comp, opts)
  if (range.frames <= 0) throw new Error('Nothing to export: the timeline (or the selected range) is empty')

  const plans: { plan: DecoderPlan; path: string }[] = []
  for (const { clip, asset } of decoderClips(comp)) {
    const plan = buildDecoderArgs(clip, asset, comp, opts)
    if (plan) plans.push({ plan, path: asset.path })
  }
  const audioPaths = opts.format === 'gif' ? [] : audioPlan(comp).map((p) => p.path)
  checkMedia(new Set([...plans.map((p) => p.path), ...audioPaths]))
  mkdirSync(dirname(outputPath), { recursive: true })

  const encoder = spawn(ffmpegPath(), buildEncoderArgs(comp, opts), { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
  const id = randomUUID()
  const wcId = win.webContents.id
  const job: Job = {
    id, win, wcId, outputPath, frames: range.frames, fps: range.fps, frameBytes: opts.width * opts.height * 4, written: 0, encoder,
    stderr: '', exit: Promise.resolve(null), exited: false, failed: null, cancelled: false, ending: false,
    decoders: new Map(plans.map(({ plan, path }) => [plan.clipId, { plan, path, child: null, fetched: false }])),
    lastProgressAt: 0, onWindowClosed: () => killJobsForWindow(wcId)
  }
  encoder.stdin?.on('error', () => { /* EPIPE when ffmpeg died: reported through the exit code */ })
  encoder.stderr?.on('data', (d: Buffer) => { job.stderr = (job.stderr + d.toString()).slice(-16000) })
  job.exit = new Promise<number | null>((resolve) => {
    encoder.on('error', (e) => {
      job.stderr += `\n${e.message}`
      job.exited = true
      resolve(-1)
    })
    encoder.on('close', (code) => {
      job.exited = true
      resolve(code)
    })
  })
  void job.exit.then((code) => {
    if (code === 0 || job.cancelled || job.ending || !jobs.has(id)) return
    // died while frames were still being pushed
    job.failed = new Error(readableFfmpegError(job.stderr))
    killDecoders(job)
    removeQuiet(job.outputPath)
    progress(job, 'error', { error: job.failed.message })
  })
  win.once('closed', job.onWindowClosed)
  jobs.set(id, job)
  progress(job, 'render')

  return {
    jobId: id, frames: range.frames, width: opts.width, height: opts.height, fps: range.fps,
    decoders: plans.map(({ plan }) => ({
      clipId: plan.clipId, url: `glint-frames://${id}/${encodeURIComponent(plan.clipId)}`,
      width: plan.width, height: plan.height, frames: plan.frames
    }))
  }
}

export async function exportFrame(win: BrowserWindow | null, jobId: string, rgba: ArrayBuffer): Promise<void> {
  const job = ownJob(win, jobId)
  if (job.failed) { dispose(job); throw job.failed }
  if (job.cancelled) throw new Error('Export cancelled')
  if (job.ending) throw new Error('Export already finished')
  const bytes = rgba instanceof ArrayBuffer ? rgba.byteLength : -1
  if (bytes !== job.frameBytes) throw new Error(`Invalid frame: expected ${job.frameBytes} bytes, got ${bytes}`)
  if (job.written >= job.frames) throw new Error('All frames were already written')
  const stdin = job.encoder.stdin
  if (!stdin || stdin.destroyed || job.exited) throw job.failed ?? new Error(readableFfmpegError(job.stderr))
  const ok = stdin.write(Buffer.from(rgba))
  job.written++
  const now = Date.now()
  if (now - job.lastProgressAt >= PROGRESS_INTERVAL_MS || job.written === job.frames) {
    job.lastProgressAt = now
    progress(job, 'render')
  }
  if (ok) return
  await new Promise<void>((resolve, reject) => {
    const onDrain = (): void => { stdin.off('close', onClose); resolve() }
    const onClose = (): void => {
      stdin.off('drain', onDrain)
      void job.exit.then(() => reject(job.failed ?? new Error(job.cancelled ? 'Export cancelled' : readableFfmpegError(job.stderr))))
    }
    stdin.once('drain', onDrain)
    stdin.once('close', onClose)
  })
}

export async function exportEnd(win: BrowserWindow | null, jobId: string): Promise<string> {
  const job = ownJob(win, jobId)
  if (job.failed) { dispose(job); throw job.failed }
  if (job.cancelled) throw new Error('Export cancelled')
  job.ending = true
  progress(job, 'finalize')
  job.encoder.stdin?.end()
  const code = await job.exit
  killDecoders(job)
  if (job.cancelled) throw new Error('Export cancelled')
  if (code !== 0) {
    const err = new Error(readableFfmpegError(job.stderr))
    removeQuiet(job.outputPath)
    progress(job, 'error', { error: err.message })
    dispose(job)
    throw err
  }
  let width = 0
  let height = 0
  let durationMs = Math.round((job.frames * 1000) / job.fps)
  try {
    const p = await ensureProbe(job.outputPath)
    width = p.width
    height = p.height
    if (p.durationMs > 0) durationMs = p.durationMs
  } catch { /* keep computed values */ }
  allowMedia(job.outputPath)
  addItem({ kind: 'video', path: job.outputPath, width, height, durationMs })
  progress(job, 'done', { outputPath: job.outputPath })
  dispose(job)
  return job.outputPath
}

export async function exportCancel(win: BrowserWindow | null, jobId: string): Promise<void> {
  const job = jobs.get(jobId)
  if (!job || !win || job.wcId !== win.webContents.id) return
  job.cancelled = true
  dispose(job)
  await abort(job)
  progress(job, 'cancelled')
}

/* ------------------------------------------------------------------ glint-frames:// */

/**
 * Stream of one decoder: raw RGBA frames (plan.width * plan.height * 4 bytes each, back to back, chunk boundaries
 * arbitrary). The URL can be fetched once; the jobId is an unguessable UUID only handed to the job's window.
 * The stream errors when ffmpeg fails; it ends early (fewer frames) when the source runs out.
 */
export function framesResponse(request: Request): Response {
  let jobId: string
  let clipId: string
  try {
    const u = new URL(request.url)
    jobId = u.hostname
    clipId = decodeURIComponent(u.pathname.replace(/^\/+/, ''))
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  const job = jobs.get(jobId)
  const entry = job?.decoders.get(clipId)
  if (!job || !entry) return new Response('Not found', { status: 404 })
  if (job.cancelled || job.failed) return new Response('Gone', { status: 410 })
  if (entry.fetched) return new Response('Already streamed', { status: 409 })
  entry.fetched = true

  const child = spawn(ffmpegPath(), entry.plan.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  entry.child = child
  let stderr = ''
  let done = false
  child.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-8000) })
  const out = child.stdout
  const frameBytes = entry.plan.width * entry.plan.height * 4
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (!out) { controller.error(new Error('Decoder failed to start')); return }
      out.on('data', (d: Buffer) => {
        if (done) return
        controller.enqueue(new Uint8Array(d.buffer, d.byteOffset, d.length))
        if ((controller.desiredSize ?? 1) <= 0) out.pause()
      })
      const finish = (code: number | null): void => {
        if (done) return
        done = true
        if (code === 0) controller.close()
        else controller.error(new Error(job.cancelled ? 'Export cancelled' : readableFfmpegError(stderr, 'Decoding failed')))
      }
      child.on('error', (e) => { stderr += `\n${e.message}`; finish(-1) })
      child.on('close', (code) => finish(code))
    },
    pull() { out?.resume() },
    cancel() {
      done = true
      if (child.exitCode === null) child.kill()
    }
  }, new ByteLengthQueuingStrategy({ highWaterMark: Math.max(1 << 20, frameBytes * 2) }))

  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }
  })
}
