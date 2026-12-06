import { app, nativeImage, shell, type NativeImage } from 'electron'
import { copyImage, copyText } from './clipboard'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { renderFileName } from '../shared/filename'
import type { ImageFormat, LibraryItem } from '../shared/types'
import { openImageInEditor } from './editor'
import { broadcast, handle } from './ipc'
import { ensureSaveDir, getSettings } from './settings'

const MAX_ITEMS = 1000
const file = (): string => join(app.getPath('userData'), 'library.json')
let items: LibraryItem[] | null = null

function load(): LibraryItem[] {
  if (items) return items
  try {
    items = existsSync(file()) ? (JSON.parse(readFileSync(file(), 'utf8')) as LibraryItem[]) : []
  } catch {
    items = []
  }
  return items
}

function persist(): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const tmp = `${file()}.tmp`
  writeFileSync(tmp, JSON.stringify(load()))
  renameSync(tmp, file())
  broadcast('library:changed', listItems())
}

/** Items whose file still exists, newest first. */
export function listItems(): LibraryItem[] {
  return load().filter((i) => existsSync(i.path)).sort((a, b) => b.createdAt - a.createdAt)
}

export function getItem(id: string): LibraryItem | undefined {
  return load().find((i) => i.id === id)
}

export function addItem(item: Omit<LibraryItem, 'id' | 'createdAt' | 'bytes'> & { createdAt?: number }): LibraryItem {
  const full: LibraryItem = {
    id: randomUUID(),
    createdAt: item.createdAt ?? Date.now(),
    bytes: existsSync(item.path) ? statSync(item.path).size : 0,
    ...item
  }
  const list = load()
  const existing = list.findIndex((i) => i.path === full.path)
  if (existing >= 0) list.splice(existing, 1)
  list.push(full)
  if (list.length > MAX_ITEMS) list.splice(0, list.length - MAX_ITEMS)
  persist()
  return full
}

/** A unique path in the save dir for a new file, rendered from the filename template. */
export function nextOutputPath(ext: string, mode = 'capture'): string {
  const dir = ensureSaveDir()
  const base = renderFileName(getSettings().fileNameTemplate, { date: new Date(), mode })
  let candidate = join(dir, `${base}.${ext}`)
  for (let n = 2; existsSync(candidate); n++) candidate = join(dir, `${base} (${n}).${ext}`)
  return candidate
}

export function encodeImage(img: NativeImage, format: ImageFormat, quality: number): Buffer {
  if (format === 'jpg') return img.toJPEG(Math.max(1, Math.min(100, quality)))
  // Electron has no WebP encoder in main; WebP is encoded in the renderer (editor) and passed as PNG fallback here.
  return img.toPNG()
}

/** Write an image to disk with the user's format settings and register it in the library. */
export function saveImageToLibrary(img: NativeImage, opts: { path?: string; format?: ImageFormat; quality?: number; mode?: string } = {}): LibraryItem {
  const s = getSettings()
  let format = opts.format ?? s.imageFormat
  if (format === 'webp') format = 'png'
  const path = opts.path ?? nextOutputPath(format, opts.mode)
  const realFormat: ImageFormat = opts.path ? (extname(path).toLowerCase() === '.jpg' || extname(path).toLowerCase() === '.jpeg' ? 'jpg' : 'png') : format
  writeFileSync(path, encodeImage(img, realFormat, opts.quality ?? s.imageQuality))
  const size = img.getSize()
  return addItem({ kind: 'image', path, width: size.width, height: size.height })
}

export function removeItem(id: string, deleteFile: boolean): void {
  const list = load()
  const idx = list.findIndex((i) => i.id === id)
  if (idx < 0) return
  const [item] = list.splice(idx, 1)
  if (deleteFile) {
    // Recording sidecars (cursor track, webcam) go with the video.
    for (const p of [item.path, item.cursorPath, item.webcamPath]) {
      if (!p || !existsSync(p)) continue
      try { unlinkSync(p) } catch { /* file locked or already gone */ }
    }
  }
  persist()
}

export function registerLibraryIpc(): void {
  handle('library:list', () => listItems())
  handle('library:remove', (_w, id, deleteFile) => removeItem(id, deleteFile))
  handle('library:reveal', (_w, id) => { const i = getItem(id); if (i) shell.showItemInFolder(i.path) })
  handle('library:open', async (_w, id) => { const i = getItem(id); if (i) await shell.openPath(i.path) })
  handle('library:copyImage', async (_w, id) => {
    const i = getItem(id)
    if (i?.kind === 'image') await copyImage(nativeImage.createFromPath(i.path))
  })
  handle('library:edit', (_w, id) => {
    const i = getItem(id)
    if (i?.kind === 'image') openImageInEditor(i.path, { path: i.path, libraryId: i.id })
  })
  handle('library:copyPath', async (_w, id) => { const i = getItem(id); if (i) await copyText(i.path) })
  handle('library:thumbnail', async (_w, id) => {
    const i = getItem(id)
    if (!i || !existsSync(i.path)) return null
    try {
      const thumb = await nativeImage.createThumbnailFromPath(i.path, { width: 480, height: 300 })
      if (!thumb.isEmpty()) return thumb.toDataURL()
    } catch { /* not supported on this platform/file type */ }
    if (i.kind === 'image') return nativeImage.createFromPath(i.path).resize({ width: 480, quality: 'good' }).toDataURL()
    return null
  })
}
