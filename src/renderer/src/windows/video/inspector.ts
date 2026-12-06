// Inspector section registry. The right-hand inspector shows, for the single selected clip, every registered section
// whose `appliesTo` accepts it, in `order`. Register from a module imported by extensions.ts.
import type { ComponentType } from 'react'
import type { Clip, Composition, Track } from '@shared/comp/types'
import { createRegistry } from './registry'

export interface InspectorSectionProps {
  clip: Clip
  track: Track
  comp: Composition
  /** playhead relative to the clip start, clamped into the clip (where keyframes are written) */
  relT: number
}

export interface InspectorSection {
  id: string
  /** i18n key in the 'video' namespace for the section heading */
  labelKey: string
  /** ascending; the built-in Clip section is 0 */
  order: number
  appliesTo: (clip: Clip) => boolean
  component: ComponentType<InspectorSectionProps>
}

const sections = createRegistry<InspectorSection>()

/** Register an inspector section. Returns a function removing it. */
export const registerInspectorSection = (s: InspectorSection): (() => void) => sections.register(s)
/** Registered sections in order. */
export const listInspectorSections = sections.list
/** React hook: registered sections in order. */
export const useInspectorSections = sections.useItems
