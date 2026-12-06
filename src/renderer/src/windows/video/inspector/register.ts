// Registers the inspector sections (imported once from extensions.ts). Headings use 'vinspect:' keys.
import type { Clip } from '@shared/comp/types'
import { registerInspectorSection } from '../inspector'
import { CropSection } from './sections/CropSection'
import { EffectsSection } from './sections/EffectsSection'
import { RegionSection } from './sections/RegionSection'
import { ShapeSection } from './sections/ShapeSection'
import { SpeedAudioSection } from './sections/SpeedAudioSection'
import { SubtitleSection } from './sections/SubtitleSection'
import { TextAnimSection } from './sections/TextAnimSection'
import { TextLookSection } from './sections/TextLookSection'
import { TextSection } from './sections/TextSection'
import { TransformSection } from './sections/TransformSection'
import { TransitionsSection } from './sections/TransitionsSection'

const visual = (c: Clip): boolean => c.type === 'video' || c.type === 'image' || c.type === 'text' || c.type === 'shape'
const is = (...types: Clip['type'][]) => (c: Clip): boolean => types.includes(c.type)

let done = false

export function registerInspector(): void {
  if (done) return
  done = true
  const add = (id: string, order: number, appliesTo: (c: Clip) => boolean, component: Parameters<typeof registerInspectorSection>[0]['component']): void => {
    registerInspectorSection({ id, labelKey: `vinspect:sections.${id}`, order, appliesTo, component })
  }
  add('text', 5, is('text'), TextSection)
  add('shape', 5, is('shape'), ShapeSection)
  add('region', 5, is('region'), RegionSection)
  add('subtitle', 5, is('subtitle'), SubtitleSection)
  add('transform', 10, visual, TransformSection)
  add('textLook', 12, is('text'), TextLookSection)
  add('textAnim', 14, is('text'), TextAnimSection)
  add('crop', 20, is('video', 'image'), CropSection)
  add('speedAudio', 30, is('video', 'audio'), SpeedAudioSection)
  add('effects', 40, visual, EffectsSection)
  add('transitions', 50, visual, TransitionsSection)
}

registerInspector()
