// Video editor plumbing: the glint-media:// (local media, Range support) and glint-frames:// (export decoder streams)
// protocols, and `video:open`. The editor backend itself lives in ./comp.ts.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { openVideoEditor } from './comp'
import { isMediaAllowed } from './comp/access'
import { framesResponse } from './comp/export'
import { handle } from './ipc'

export { mediaUrl } from './comp/access'

// Must run before app ready, hence module top level. Both schemes in ONE call (a second call replaces the first).
// bypassCSP: the renderer's CSP does not list these schemes for img/connect; both only serve allow-listed content.
// corsEnabled + Access-Control-Allow-Origin: media drawn into canvases must not taint them (export reads pixels back).
protocol.registerSchemesAsPrivileged([
  { scheme: 'glint-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
  { scheme: 'glint-frames', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } }
])

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.gif': 'image/gif', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.json': 'application/json'
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges' }

function mediaResponse(request: Request): Response {
  let path: string
  try {
    path = decodeURIComponent(new URL(request.url).pathname.slice(1))
  } catch {
    return new Response('Bad request', { status: 400, headers: CORS })
  }
  if (!isMediaAllowed(path) || !existsSync(path)) return new Response('Not found', { status: 404, headers: CORS })
  let size: number
  try {
    const st = statSync(path)
    if (!st.isFile()) return new Response('Not found', { status: 404, headers: CORS })
    size = st.size
  } catch {
    return new Response('Not found', { status: 404, headers: CORS })
  }
  const headers: Record<string, string> = {
    ...CORS,
    'Content-Type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes'
  }
  const range = request.headers.get('range')
  let start = 0
  let end = size - 1
  let status = 200
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (!m || (m[1] === '' && m[2] === '')) return new Response(null, { status: 416, headers: { ...CORS, 'Content-Range': `bytes */${size}` } })
    if (m[1] === '') {
      start = Math.max(0, size - Number(m[2]))
    } else {
      start = Number(m[1])
      if (m[2] !== '') end = Math.min(end, Number(m[2]))
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { ...CORS, 'Content-Range': `bytes */${size}` } })
    status = 206
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  }
  headers['Content-Length'] = String(size === 0 ? 0 : end - start + 1)
  if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers })
  const stream = Readable.toWeb(createReadStream(path, { start, end })) as unknown as ReadableStream
  return new Response(stream, { status, headers })
}

/**
 * Open a new editor window for a video/image/audio file or a .glint project (nothing: an empty project or a crash
 * recovery). Kept under this name for the recorder notification, the tray and the CLI.
 */
export const openVideoInEditor = (path?: string): Promise<boolean> => openVideoEditor(path)

export function registerVideo(): void {
  protocol.handle('glint-media', (request) => mediaResponse(request))
  protocol.handle('glint-frames', (request) => framesResponse(request))

  handle('video:open', async (_w, path) => { await openVideoEditor(path) })
}
