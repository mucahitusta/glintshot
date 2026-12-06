import type { Annotation, AnnotationProps, AnnotationType, PropKey, Tool } from './types'

export const DEFAULT_COLOR = '#F04438'
export const HIGHLIGHT_COLOR = '#FACC15'
export const STROKE_PRESETS = [2, 4, 6, 10] as const

const COMMON: AnnotationProps = {
  color: DEFAULT_COLOR, strokeWidth: 4, fill: 'none', opacity: 1, shadow: false, head: 'filled',
  fontSize: 28, bold: true, background: false, strength: 14, blockSize: 12, size: 36, dim: 0.6
}

/** Per-type starting values for new annotations. */
export function defaultProps(type: AnnotationType): AnnotationProps {
  switch (type) {
    case 'highlighter': return { ...COMMON, color: HIGHLIGHT_COLOR, strokeWidth: 22, opacity: 0.55 }
    case 'pen': return { ...COMMON, strokeWidth: 4 }
    case 'text': return { ...COMMON }
    case 'step': return { ...COMMON }
    default: return { ...COMMON }
  }
}

export type PropCaps = Record<PropKey, boolean>

const NONE: PropCaps = {
  color: false, strokeWidth: false, fill: false, opacity: false, shadow: false, head: false, fontSize: false,
  bold: false, background: false, strength: false, blockSize: false, size: false, dim: false
}

const CAPS: Record<AnnotationType, PropCaps> = {
  rect: { ...NONE, color: true, strokeWidth: true, fill: true, opacity: true, shadow: true },
  ellipse: { ...NONE, color: true, strokeWidth: true, fill: true, opacity: true, shadow: true },
  arrow: { ...NONE, color: true, strokeWidth: true, opacity: true, shadow: true, head: true },
  line: { ...NONE, color: true, strokeWidth: true, opacity: true, shadow: true },
  pen: { ...NONE, color: true, strokeWidth: true, opacity: true, shadow: true },
  highlighter: { ...NONE, color: true, strokeWidth: true, opacity: true },
  text: { ...NONE, color: true, opacity: true, shadow: true, fontSize: true, bold: true, background: true },
  step: { ...NONE, color: true, opacity: true, shadow: true, size: true },
  blur: { ...NONE, strength: true },
  pixelate: { ...NONE, blockSize: true },
  spotlight: { ...NONE, dim: true }
}

export function capsFor(type: AnnotationType): PropCaps {
  return CAPS[type]
}

/** Union of capabilities across several annotation types. */
export function capsForTypes(types: readonly AnnotationType[]): PropCaps {
  const out = { ...NONE }
  for (const t of types) for (const k of Object.keys(CAPS[t]) as PropKey[]) if (CAPS[t][k]) out[k] = true
  return out
}

/** The annotation type a drawing tool creates (null for select / crop). */
export function toolAnnotationType(tool: Tool): AnnotationType | null {
  return tool === 'select' || tool === 'crop' ? null : tool
}

/** Read the adjustable properties an annotation actually has. */
export function propsOf(a: Annotation): Partial<AnnotationProps> {
  const out: Partial<AnnotationProps> = {}
  for (const k of Object.keys(CAPS[a.type]) as PropKey[]) {
    if (!CAPS[a.type][k]) continue
    const v = (a as unknown as Record<string, unknown>)[k]
    if (v !== undefined) (out as Record<string, unknown>)[k] = v
  }
  return out
}

/** Apply only the properties relevant to this annotation; returns the same object when nothing changes. */
export function applyProps(a: Annotation, patch: Partial<AnnotationProps>): Annotation {
  const caps = CAPS[a.type]
  const next: Record<string, unknown> = { ...a }
  let changed = false
  for (const k of Object.keys(patch) as PropKey[]) {
    if (!caps[k] || patch[k] === undefined) continue
    if (next[k] !== patch[k]) { next[k] = patch[k]; changed = true }
  }
  return changed ? (next as unknown as Annotation) : a
}
