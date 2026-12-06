import { Crop, Droplets, Ellipse, Focus, Grid3x3, Hash, Highlighter, Minus, MousePointer2, MoveUpRight, Pencil, Square, Type, type LucideIcon } from 'lucide-react'
import type { Tool } from '@shared/editor'

export interface ToolDef { tool: Tool; key: string; icon: LucideIcon }

export const TOOLS: ToolDef[] = [
  { tool: 'select', key: 'V', icon: MousePointer2 },
  { tool: 'rect', key: 'R', icon: Square },
  { tool: 'ellipse', key: 'E', icon: Ellipse },
  { tool: 'arrow', key: 'A', icon: MoveUpRight },
  { tool: 'line', key: 'L', icon: Minus },
  { tool: 'pen', key: 'P', icon: Pencil },
  { tool: 'highlighter', key: 'H', icon: Highlighter },
  { tool: 'text', key: 'T', icon: Type },
  { tool: 'step', key: 'N', icon: Hash },
  { tool: 'blur', key: 'B', icon: Droplets },
  { tool: 'pixelate', key: 'X', icon: Grid3x3 },
  { tool: 'spotlight', key: 'S', icon: Focus },
  { tool: 'crop', key: 'C', icon: Crop }
]

export const TOOL_BY_KEY: Record<string, Tool> = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.tool]))

export const ZOOM_STEPS = [0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8]

export function nextZoom(current: number, dir: 1 | -1): number {
  if (dir === 1) return ZOOM_STEPS.find((z) => z > current * 1.01) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
  return [...ZOOM_STEPS].reverse().find((z) => z < current * 0.99) ?? ZOOM_STEPS[0]
}
