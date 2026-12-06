import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type Konva from 'konva'
import { Layer, Rect as KRect, Stage } from 'react-konva'
import { effectiveBounds, type EditorDocument } from '@shared/editor'
import type { ImageFormat } from '@shared/types'
import { Scene } from './Scene'

const MIME: Record<ImageFormat, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }
const MAX_SIDE = 16384

/**
 * Render the document at the source image's native resolution (crop applied) into a data URL.
 * Uses an off-screen Konva stage built from the same Scene as the live canvas, so output matches what the user sees.
 * `quality` is 0..100 and applies to jpg/webp. JPEG is flattened on white.
 */
export async function renderDocument(image: HTMLImageElement, doc: EditorDocument, format: ImageFormat, quality: number): Promise<string> {
  const b = effectiveBounds(doc)
  if (b.width > MAX_SIDE || b.height > MAX_SIDE) throw new Error('Image is too large to export')
  try { await Promise.all([document.fonts.load('400 20px Inter'), document.fonts.load('700 20px Inter')]) } catch { /* fall back to system fonts */ }

  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-100000px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none'
  document.body.appendChild(host)
  const root = createRoot(host)
  let stage: Konva.Stage | null = null
  try {
    flushSync(() => {
      root.render(
        <Stage ref={(s) => { stage = s }} width={b.width} height={b.height} listening={false}>
          {format === 'jpg' && (
            <Layer listening={false}>
              <KRect width={b.width} height={b.height} fill="#ffffff" />
            </Layer>
          )}
          <Scene doc={doc} image={image} interactive={false} offset={{ x: b.x, y: b.y }} />
        </Stage>
      )
    })
    const st = stage as Konva.Stage | null
    if (!st) throw new Error('Could not create the export stage')
    st.draw()
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const url = st.toDataURL({ pixelRatio: 1, mimeType: MIME[format], quality: Math.max(0.01, Math.min(1, quality / 100)) })
    if (!url.startsWith(`data:${MIME[format]}`)) throw new Error(`Could not encode ${format}`)
    return url
  } finally {
    root.unmount()
    host.remove()
  }
}
