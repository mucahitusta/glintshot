// Offscreen mini compositions for card previews, drawn with the real compositor (no media sources).
import { evaluate } from '@shared/comp/evaluate'
import { createComposition } from '@shared/comp/factory'
import type { Background, Composition, Ms } from '@shared/comp/types'
import { drawFrame, type FrameSources } from '../compositor'

export const PREVIEW_W = 1920
export const PREVIEW_H = 1080
const NO_SOURCES: FrameSources = { layer: () => null, backgroundImage: () => null }

/** An empty 1080p preview composition, transparent unless `background` is given. */
export function previewComp(background?: Partial<Background>): Composition {
  const base = createComposition({ id: 'panel-preview', width: PREVIEW_W, height: PREVIEW_H, now: 0 })
  return { ...base, background: { ...base.background, kind: 'color', color: 'rgba(0,0,0,0)', ...background } }
}

/** Id of the first overlay track of a preview composition. */
export const previewOverlay = (comp: Composition): string => comp.tracks.find((tr) => tr.kind === 'overlay')?.id ?? ''

/** Draw `comp` at time `t` scaled to a canvas `w` px wide. */
export function paintComp(ctx: CanvasRenderingContext2D, comp: Composition, t: Ms, w: number): void {
  drawFrame(ctx, evaluate(comp, t), NO_SOURCES, { scale: w / comp.width })
}
