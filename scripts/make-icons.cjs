// Renders resources/logo.svg to the PNG icons the app and electron-builder need.
// Usage: electron scripts/make-icons.cjs
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const svg = readFileSync(join(root, 'resources/logo.svg'), 'utf8')
// Tray template for macOS: white glyph only, no background.
const traySvg = svg.replace(/<rect[^>]*\/>/, '').replace(/#fff/g, '#000')

const targets = [
  { svg, size: 1024, out: 'build/icon.png' },
  { svg, size: 256, out: 'resources/icon.png' },
  { svg, size: 32, out: 'resources/tray.png' },
  { svg, size: 64, out: 'resources/tray@2x.png' },
  { svg: traySvg, size: 16, out: 'resources/trayTemplate.png' },
  { svg: traySvg, size: 32, out: 'resources/trayTemplate@2x.png' }
]

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<canvas></canvas>')
  for (const t of targets) {
    const src = 'data:image/svg+xml;base64,' + Buffer.from(t.svg).toString('base64')
    const dataUrl = await win.webContents.executeJavaScript(`new Promise((res, rej) => {
      const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = ${t.size};
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, ${t.size}, ${t.size}); res(c.toDataURL('image/png')) };
      img.onerror = rej; img.src = ${JSON.stringify(src)} })`)
    mkdirSync(join(root, t.out, '..'), { recursive: true })
    writeFileSync(join(root, t.out), Buffer.from(dataUrl.split(',')[1], 'base64'))
  }
  app.quit()
})
