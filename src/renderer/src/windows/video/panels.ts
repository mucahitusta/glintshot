// Left side panel registry. Each panel gets a tab in the vertical icon bar; the active one (store.activePanel) is
// rendered in the side panel. Register from a module imported by extensions.ts.
import type { ComponentType } from 'react'
import { createRegistry } from './registry'

export interface PanelIconProps { size?: number; strokeWidth?: number }

export interface PanelDef {
  /** unique id, also the value of store.activePanel */
  id: string
  /** tab icon (lucide-react icons fit) */
  icon: ComponentType<PanelIconProps>
  /** i18n key in the 'video' namespace for the tab tooltip and the panel title */
  labelKey: string
  /** panel body; it fills the side panel below the title */
  component: ComponentType
  /** tab position, ascending (Media is 0) */
  order: number
}

const panels = createRegistry<PanelDef>()

/** Register a side panel. Returns a function removing it. */
export const registerPanel = (def: PanelDef): (() => void) => panels.register(def)
/** Registered panels in tab order. */
export const listPanels = panels.list
/** React hook: registered panels in tab order. */
export const usePanels = panels.useItems
