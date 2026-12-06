// Registers the built-in panels and inspector sections. Feature modules (text, transitions, effects, audio,
// subtitles, keyframes...) add their own `register*` calls in a module imported here, so VideoEditor stays unchanged.
import { FolderOpen } from 'lucide-react'
import { ClipSection } from './ClipSection'
import { registerInspectorSection } from './inspector'
import './inspector/register'
import { MediaPanel } from './MediaPanel'
import { registerPanel } from './panels'
import './panels/register'
import './subs/register'
import './timeline/shortcuts'

let done = false

/** Idempotent: registers the built-in extensions once per window. */
export function registerBuiltins(): void {
  if (done) return
  done = true
  registerPanel({ id: 'media', icon: FolderOpen, labelKey: 'panels.media', component: MediaPanel, order: 0 })
  registerInspectorSection({
    id: 'clip', labelKey: 'inspector.clip', order: 0, component: ClipSection,
    appliesTo: () => true
  })
}
