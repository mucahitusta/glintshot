// Image editor window bridge. The capture flow calls openImageInEditor(); the editor window pulls the image with `editor:load`.
import { BrowserWindow, dialog, nativeImage, type NativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type { ImageFormat } from '../shared/types'
import { copyImage } from './clipboard'
import { handle } from './ipc'
import { addItem, nextOutputPath } from './library'
import { t } from './i18n-main'
import { openEditorWindow } from './windows'

interface PendingImage { dataUrl: string; path?: string; libraryId?: string }
/** Image per editor window (keyed by webContents id), so a new capture never replaces unsaved work in another window. */
const pending = new Map<number, PendingImage>()

export function openImageInEditor(img: NativeImage | string, meta: { path?: string; libraryId?: string } = {}): void {
  const image = typeof img === 'string' ? nativeImage.createFromPath(img) : img
  const win = openEditorWindow()
  const id = win.webContents.id
  pending.set(id, { dataUrl: image.toDataURL(), path: meta.path ?? (typeof img === 'string' ? img : undefined), libraryId: meta.libraryId })
  win.on('closed', () => pending.delete(id))
}

const MIME_FORMAT: Record<string, ImageFormat> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp' }
const EXT: Record<ImageFormat, string> = { png: 'png', jpg: 'jpg', webp: 'webp' }

function parseDataUrl(dataUrl: string): { buffer: Buffer; format: ImageFormat } | null {
  const m = /^data:([\w/+.-]+);base64,/i.exec(dataUrl)
  if (!m) return null
  const format = MIME_FORMAT[m[1].toLowerCase()]
  if (!format) return null
  return { buffer: Buffer.from(dataUrl.slice(m[0].length), 'base64'), format }
}

/** Width/height from a WebP header (VP8, VP8L or VP8X), or null if it is not a WebP. */
export function webpSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null
  const kind = buf.toString('ascii', 12, 16)
  if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
  if (kind === 'VP8L') {
    const b = buf.readUInt32LE(21)
    return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
  }
  if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
  return null
}

function imageSize(buf: Buffer, format: ImageFormat): { width: number; height: number } {
  if (format === 'webp') {
    const s = webpSize(buf)
    if (s) return s
  }
  const size = nativeImage.createFromBuffer(buf).getSize()
  return { width: size.width, height: size.height }
}

const IMAGE_FILTER = { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }

async function saveEditedImage(win: BrowserWindow | null, dataUrl: string, opts: { format?: ImageFormat; saveAs?: boolean; overwritePath?: string }): Promise<string | null> {
  const parsed = parseDataUrl(dataUrl)
  if (!parsed) throw new Error('Unsupported image data')
  const { buffer, format } = parsed
  const ext = EXT[format]
  let target: string
  if (opts.saveAs) {
    const base = opts.overwritePath ? join(dirname(opts.overwritePath), basename(opts.overwritePath, extname(opts.overwritePath))) : nextOutputPath(ext, 'edit').replace(/\.[^.]+$/, '')
    const options = {
      title: t('common:actions.saveAs'),
      defaultPath: `${base}.${ext}`,
      filters: [
        { name: ext.toUpperCase(), extensions: [ext] },
        ...(['png', 'jpg', 'webp'] as const).filter((e) => e !== ext).map((e) => ({ name: e.toUpperCase(), extensions: [e] }))
      ]
    }
    const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (res.canceled || !res.filePath) return null
    target = res.filePath
    if (!extname(target)) target = `${target}.${ext}`
  } else if (opts.overwritePath) {
    target = opts.overwritePath
    if (extname(target).toLowerCase().replace('jpeg', 'jpg') !== `.${ext}`) target = join(dirname(target), `${basename(target, extname(target))}.${ext}`)
  } else {
    target = nextOutputPath(ext, 'edit')
  }
  target = resolve(target)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, buffer)
  // The picked file name may carry another extension than the data we hold; the data wins for library metadata.
  const size = imageSize(buffer, format)
  addItem({ kind: 'image', path: target, width: size.width, height: size.height })
  return target
}

export function registerEditor(): void {
  handle('editor:load', (win) => (win ? pending.get(win.webContents.id) ?? null : null))

  handle('editor:save', (win, dataUrl, opts) => saveEditedImage(win, dataUrl, { format: opts.format, saveAs: opts.saveAs, overwritePath: opts.overwritePath }))

  handle('editor:copy', async (_win, dataUrl) => {
    const parsed = parseDataUrl(dataUrl)
    if (!parsed) throw new Error('Unsupported image data')
    const img = nativeImage.createFromBuffer(parsed.buffer)
    if (img.isEmpty()) throw new Error('Could not decode image')
    await copyImage(img)
  })

  handle('editor:openFile', async (win) => {
    const options = { title: t('common:actions.open'), properties: ['openFile' as const], filters: [IMAGE_FILTER] }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (res.canceled || res.filePaths.length === 0) return
    const path = res.filePaths[0]
    if (!existsSync(path)) return
    const img = nativeImage.createFromPath(path)
    if (img.isEmpty()) throw new Error('Could not read image')
    if (win) pending.set(win.webContents.id, { dataUrl: img.toDataURL(), path })
  })
}

