import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const alias = { '@shared': resolve(__dirname, 'src/shared') }

// onnxruntime-web is a dependency of @huggingface/transformers (not hoisted by pnpm): its .wasm runtime is bundled
// from here (imported with ?url by the Whisper worker) instead of being fetched from a CDN.
const ortDist = resolve(realpathSync(resolve(__dirname, 'node_modules/@huggingface/transformers')), '../../onnxruntime-web/dist')

export default defineConfig({
  main: { resolve: { alias } },
  preload: { resolve: { alias } },
  renderer: {
    resolve: { alias: { ...alias, '@renderer': resolve(__dirname, 'src/renderer/src'), '@ort-dist': ortDist } },
    plugins: [react()],
    worker: { format: 'es' }
  }
})
