// Electron 45 clipboard is async and Blob based. All clipboard writes go through here.
import { clipboard, ClipboardItem, type NativeImage } from 'electron'

export async function copyImage(img: NativeImage | Buffer): Promise<void> {
  const png = Buffer.isBuffer(img) ? img : img.toPNG()
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
}

export async function copyText(text: string): Promise<void> {
  await clipboard.writeText(text)
}
