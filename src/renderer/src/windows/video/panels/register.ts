// Registers the Text, Elements, Transitions and Effects side panels (imported once by extensions.ts).
import { Blend, Shapes, Sparkles, Type } from 'lucide-react'
import { registerPanel } from '../panels'
import { EffectsPanel } from './EffectsPanel'
import { ElementsPanel } from './ElementsPanel'
import { TextPanel } from './TextPanel'
import { TransitionsPanel } from './TransitionsPanel'

// labelKey is resolved in the 'video' namespace; the ns prefix points it at vpanels.json
registerPanel({ id: 'text', icon: Type, labelKey: 'vpanels:panels.text', component: TextPanel, order: 10 })
registerPanel({ id: 'elements', icon: Shapes, labelKey: 'vpanels:panels.elements', component: ElementsPanel, order: 20 })
registerPanel({ id: 'transitions', icon: Blend, labelKey: 'vpanels:panels.transitions', component: TransitionsPanel, order: 30 })
registerPanel({ id: 'effects', icon: Sparkles, labelKey: 'vpanels:panels.effects', component: EffectsPanel, order: 40 })
