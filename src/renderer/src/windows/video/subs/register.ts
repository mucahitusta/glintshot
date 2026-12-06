// Registers the Audio and Subtitles side panels (imported once from extensions.ts).
import { AudioLines, Captions } from 'lucide-react'
import { registerPanel } from '../panels'
import { AudioPanel } from '../audio/AudioPanel'
import { SubtitlesPanel } from './SubtitlesPanel'

let done = false

export function registerSubsAndAudio(): void {
  if (done) return
  done = true
  registerPanel({ id: 'audio', icon: AudioLines, labelKey: 'vsubs:panel.audio', component: AudioPanel, order: 50 })
  registerPanel({ id: 'subtitles', icon: Captions, labelKey: 'vsubs:panel.subtitles', component: SubtitlesPanel, order: 60 })
}

registerSubsAndAudio()
