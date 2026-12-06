import type { GlintBridge } from './index'

declare global {
  interface Window {
    glint: GlintBridge
  }
}

export {}
