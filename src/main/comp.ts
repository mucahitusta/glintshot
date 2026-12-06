// Multi-track video editor backend: one document per editor window, media import, projects, autosave/recovery,
// waveform/PCM helpers and the export pipeline (see ./comp/export.ts).
import { existsSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { createComposition, type Composition } from '../shared/comp'
import type { CompExportFormat, EditorDocument } from '../shared/comp/io'
import { parseCursorTrack } from '../shared/recording'
import { t } from './i18n-main'
import { handle, send } from './ipc'
import { getSettings } from './settings'
import { openVideoWindow } from './windows'
import { allowComposition, isMediaAllowed } from './comp/access'
import { extractAudio, waveform } from './comp/audio'
import { exportBegin, exportCancel, exportEnd, exportFrame, killJobsForWindow } from './comp/export'
import { compositionForMedia, importMany, importOne, MEDIA_FILTERS, mediaKind } from './comp/media'
import {
  addRecent, autosavePath, claimRecoveryFile, collectRecoveryFiles, isProjectPath, keepForRecovery, listRecent, PROJECT_EXT,
  readAutosave, readProject, removeQuiet, withProjectExt, writeAutosave, writeProject
} from './comp/project'

interface WindowState {
  /** what the window was opened with (built lazily on the first comp:load) */
  target: string | null
  doc: EditorDocument | null
  /** crash-recovery file this window took over; deleted once the window autosaves/saves/closes cleanly */
  recoveryFile: string | null
  /** this window has written an autosave in this run */
  autosaved: boolean
  crashed: boolean
  /** in-flight first load (two comp:load calls must not build two documents) */
  loading: Promise<EditorDocument> | null
}

const windows = new Map<number, WindowState>()

function stateOf(win: BrowserWindow): WindowState {
  const id = win.webContents.id
  let s = windows.get(id)
  if (!s) {
    s = { target: null, doc: null, recoveryFile: null, autosaved: false, crashed: false, loading: null }
    windows.set(id, s)
    track(win, id)
  }
  return s
}

function track(win: BrowserWindow, id: number): void {
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') {
      const s = windows.get(id)
      if (s) s.crashed = true
    }
  })
  win.once('closed', () => {
    killJobsForWindow(id)
    const s = windows.get(id)
    windows.delete(id)
    if (s?.crashed) keepForRecovery(id)
    else {
      removeQuiet(autosavePath(id))
      if (s?.recoveryFile) removeQuiet(s.recoveryFile)
    }
  })
}

const PROJECT_FILTER: Electron.FileFilter = { name: 'Glintshot project', extensions: [PROJECT_EXT.slice(1)] }

/** Build a document from a project or media path. Throws a readable Error. */
async function documentFor(path: string): Promise<EditorDocument> {
  if (!existsSync(path)) throw new Error(`File not found: ${path}`)
  if (isProjectPath(path)) {
    const comp = readProject(path)
    addRecent(path, comp.name)
    return { comp, filePath: path, recovered: false }
  }
  if (!mediaKind(path)) throw new Error(`Unsupported file type: ${basename(path)}`)
  const comp = compositionForMedia(await importOne(path))
  allowComposition(comp)
  return { comp, filePath: null, recovered: false }
}

function emptyDocument(): EditorDocument {
  return { comp: createComposition(), filePath: null, recovered: false }
}

function loadDocument(win: BrowserWindow): Promise<EditorDocument> {
  const s = stateOf(win)
  if (!s.loading) s.loading = buildDocument(win, s).finally(() => { s.loading = null })
  return s.loading
}

async function buildDocument(win: BrowserWindow, s: WindowState): Promise<EditorDocument> {
  // a reload of a window that autosaved in this run: its autosave is newer than the stored document
  if (s.autosaved && existsSync(autosavePath(win.webContents.id))) {
    try {
      const a = readAutosave(autosavePath(win.webContents.id))
      s.doc = { comp: a.comp, filePath: a.filePath, recovered: true }
      return s.doc
    } catch { /* fall back to the stored document */ }
  }
  if (s.doc) return s.doc
  if (s.target) {
    const target = s.target
    s.target = null
    s.doc = await documentFor(target)
    return s.doc
  }
  for (let file = claimRecoveryFile(); file; file = claimRecoveryFile()) {
    try {
      const a = readAutosave(file)
      s.recoveryFile = file
      s.doc = { comp: a.comp, filePath: a.filePath, recovered: true }
      return s.doc
    } catch {
      removeQuiet(file) // unreadable leftover
    }
  }
  s.doc = emptyDocument()
  return s.doc
}

/** Drop the crash-recovery file once the window's state is persisted elsewhere. */
function releaseRecovery(s: WindowState): void {
  if (s.recoveryFile) {
    removeQuiet(s.recoveryFile)
    s.recoveryFile = null
  }
}

/**
 * Open a new multi-track editor window. `target`: a video/image/audio file, a .glint project, or nothing (empty
 * project, or a crash recovery). Resolves to false when the target does not exist or is not supported.
 */
export async function openVideoEditor(target?: string): Promise<boolean> {
  if (target && (!existsSync(target) || (!isProjectPath(target) && !mediaKind(target)))) return false
  const win = openVideoWindow()
  stateOf(win).target = target ?? null
  return true
}

const SAVE_FILTERS: Record<CompExportFormat, Electron.FileFilter> = {
  mp4: { name: 'MP4', extensions: ['mp4'] },
  mov: { name: 'QuickTime', extensions: ['mov'] },
  webm: { name: 'WebM', extensions: ['webm'] },
  gif: { name: 'GIF', extensions: ['gif'] }
}

async function saveDialog(win: BrowserWindow | null, opts: Electron.SaveDialogOptions): Promise<string | null> {
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  return r.canceled || !r.filePath ? null : r.filePath
}

async function openDialog(win: BrowserWindow | null, opts: Electron.OpenDialogOptions): Promise<string[]> {
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? [] : r.filePaths
}

const safeName = (name: string): string => name.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'Untitled'

function requireMedia(path: string): void {
  if (typeof path !== 'string' || !isMediaAllowed(path)) throw new Error('Media file was not opened in the editor')
}

export function registerComp(): void {
  collectRecoveryFiles()

  handle('comp:load', async (win) => (win ? loadDocument(win) : null))

  handle('comp:open', async (win, path) => {
    if (!win) return false
    let target = path
    if (!target) {
      const picked = await openDialog(win, {
        title: t('common:actions.open'), properties: ['openFile'],
        filters: [{ name: 'Glintshot project or media', extensions: [PROJECT_EXT.slice(1), ...MEDIA_FILTERS[0].extensions] }, PROJECT_FILTER, ...MEDIA_FILTERS]
      })
      target = picked[0]
    }
    if (!target) return false
    const doc = await documentFor(target)
    const s = stateOf(win)
    s.target = null
    s.doc = doc
    s.autosaved = false
    removeQuiet(autosavePath(win.webContents.id))
    releaseRecovery(s)
    send(win, 'comp:documentChanged', null)
    return true
  })

  handle('comp:importMedia', async (win, paths) => {
    let list = paths?.filter((p) => typeof p === 'string') ?? []
    if (list.length === 0) {
      list = await openDialog(win, { title: t('common:actions.open'), properties: ['openFile', 'multiSelections'], filters: MEDIA_FILTERS })
    }
    return list.length > 0 ? importMany(list) : []
  })

  handle('comp:save', async (win, comp, opts) => {
    let target = opts.saveAs || !opts.filePath ? null : opts.filePath
    if (!target) {
      const picked = await saveDialog(win, {
        title: t('common:actions.saveAs'),
        defaultPath: opts.filePath ?? join(getSettings().saveDir, `${safeName(comp.name)}${PROJECT_EXT}`),
        filters: [PROJECT_FILTER]
      })
      if (!picked) return null
      target = picked
    }
    target = withProjectExt(target)
    const saved = writeProject(target, comp)
    addRecent(target, saved.name)
    if (win) {
      const s = stateOf(win)
      s.doc = { comp: saved, filePath: target, recovered: false }
      s.autosaved = false
      removeQuiet(autosavePath(win.webContents.id))
      releaseRecovery(s)
    }
    return target
  })

  handle('comp:autosave', (win, comp) => {
    if (!win) return
    const s = stateOf(win)
    const filePath = s.doc?.filePath ?? null
    writeAutosave(win.webContents.id, comp, filePath)
    s.autosaved = true
    releaseRecovery(s)
  })

  handle('comp:discardAutosave', (win) => {
    if (!win) return
    const s = stateOf(win)
    removeQuiet(autosavePath(win.webContents.id))
    s.autosaved = false
    releaseRecovery(s)
    if (s.doc?.recovered) s.doc = { ...s.doc, recovered: false }
  })

  handle('comp:recent', () => listRecent())

  handle('comp:readCursor', (_w, path) => {
    try {
      requireMedia(path)
      return parseCursorTrack(JSON.parse(readFileSync(path, 'utf8')))
    } catch {
      return null
    }
  })

  handle('comp:waveform', (_w, path, buckets) => {
    requireMedia(path)
    return waveform(path, buckets)
  })

  handle('comp:extractAudio', (_w, path, startMs, durationMs) => {
    requireMedia(path)
    return extractAudio(path, startMs, durationMs)
  })

  handle('comp:pickOutput', async (win, defaultName, format) => {
    const filter = SAVE_FILTERS[format]
    if (!filter) throw new Error(`Unsupported format ${String(format)}`)
    const ext = `.${format}`
    const name = basename(defaultName || 'export')
    const picked = await saveDialog(win, {
      defaultPath: join(getSettings().saveDir, extname(name).toLowerCase() === ext ? name : `${name}${ext}`),
      filters: [filter]
    })
    if (!picked) return null
    return picked.toLowerCase().endsWith(ext) ? picked : picked + ext
  })

  handle('comp:exportBegin', (win, comp: Composition, opts) => exportBegin(win, comp, opts))
  handle('comp:exportFrame', (win, jobId, rgba) => exportFrame(win, jobId, rgba))
  handle('comp:exportEnd', (win, jobId) => exportEnd(win, jobId))
  handle('comp:exportCancel', (win, jobId) => exportCancel(win, jobId))
}
