import { clampRectToImage, normalizeRect } from './geometry'
import type { Annotation, AnnotationProps, EditorDocument, Rect, StepAnnotation } from './types'
import { applyProps } from './props'

let counter = 0
export function createId(): string {
  counter = (counter + 1) % 1e9
  return `${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

export function createDocument(width: number, height: number): EditorDocument {
  return { width, height, annotations: [] }
}

export function isRectLike(a: Annotation): a is Extract<Annotation, { width: number; height: number }> {
  return 'width' in a && 'height' in a
}

export function hasPoints(a: Annotation): a is Extract<Annotation, { points: number[] }> {
  return 'points' in a
}

export function findAnnotation(doc: EditorDocument, id: string): Annotation | undefined {
  return doc.annotations.find((a) => a.id === id)
}

export function addAnnotation(doc: EditorDocument, a: Annotation): EditorDocument {
  return { ...doc, annotations: [...doc.annotations, a] }
}

export function removeAnnotations(doc: EditorDocument, ids: readonly string[]): EditorDocument {
  if (ids.length === 0) return doc
  const set = new Set(ids)
  const annotations = doc.annotations.filter((a) => !set.has(a.id))
  return annotations.length === doc.annotations.length ? doc : { ...doc, annotations }
}

export function updateAnnotation(doc: EditorDocument, id: string, fn: (a: Annotation) => Annotation): EditorDocument {
  let changed = false
  const annotations = doc.annotations.map((a) => {
    if (a.id !== id) return a
    const n = fn(a)
    if (n !== a) changed = true
    return n
  })
  return changed ? { ...doc, annotations } : doc
}

export function updateAnnotations(doc: EditorDocument, ids: readonly string[], fn: (a: Annotation) => Annotation): EditorDocument {
  const set = new Set(ids)
  let changed = false
  const annotations = doc.annotations.map((a) => {
    if (!set.has(a.id)) return a
    const n = fn(a)
    if (n !== a) changed = true
    return n
  })
  return changed ? { ...doc, annotations } : doc
}

export function setProps(doc: EditorDocument, ids: readonly string[], patch: Partial<AnnotationProps>): EditorDocument {
  return updateAnnotations(doc, ids, (a) => applyProps(a, patch))
}

/** Rect-shaped annotations are stored normalised (positive width/height). */
export function normalizeAnnotation(a: Annotation): Annotation {
  if (!isRectLike(a)) return a
  if (a.width >= 0 && a.height >= 0) return a
  return { ...a, ...normalizeRect(a) }
}

export function translateAnnotation(a: Annotation, dx: number, dy: number): Annotation {
  if (dx === 0 && dy === 0) return a
  if (hasPoints(a)) return { ...a, points: a.points.map((v, i) => v + (i % 2 === 0 ? dx : dy)) }
  return { ...a, x: a.x + dx, y: a.y + dy } as Annotation
}

export function translateAnnotations(doc: EditorDocument, ids: readonly string[], dx: number, dy: number): EditorDocument {
  return updateAnnotations(doc, ids, (a) => translateAnnotation(a, dx, dy))
}

/** Keep annotation coordinates sane: move into the image so a nudge never loses an annotation entirely. */
export function nudge(doc: EditorDocument, ids: readonly string[], dx: number, dy: number): EditorDocument {
  return translateAnnotations(doc, ids, dx, dy)
}

// ---------- z-order ----------

export function bringForward(doc: EditorDocument, ids: readonly string[]): EditorDocument {
  const set = new Set(ids)
  const list = [...doc.annotations]
  let moved = false
  for (let i = list.length - 2; i >= 0; i--) {
    if (set.has(list[i].id) && !set.has(list[i + 1].id)) {
      ;[list[i], list[i + 1]] = [list[i + 1], list[i]]
      moved = true
    }
  }
  return moved ? { ...doc, annotations: list } : doc
}

export function sendBackward(doc: EditorDocument, ids: readonly string[]): EditorDocument {
  const set = new Set(ids)
  const list = [...doc.annotations]
  let moved = false
  for (let i = 1; i < list.length; i++) {
    if (set.has(list[i].id) && !set.has(list[i - 1].id)) {
      ;[list[i], list[i - 1]] = [list[i - 1], list[i]]
      moved = true
    }
  }
  return moved ? { ...doc, annotations: list } : doc
}

export function bringToFront(doc: EditorDocument, ids: readonly string[]): EditorDocument {
  const set = new Set(ids)
  const keep = doc.annotations.filter((a) => !set.has(a.id))
  const top = doc.annotations.filter((a) => set.has(a.id))
  const list = [...keep, ...top]
  return list.every((a, i) => a === doc.annotations[i]) ? doc : { ...doc, annotations: list }
}

export function sendToBack(doc: EditorDocument, ids: readonly string[]): EditorDocument {
  const set = new Set(ids)
  const keep = doc.annotations.filter((a) => !set.has(a.id))
  const bottom = doc.annotations.filter((a) => set.has(a.id))
  const list = [...bottom, ...keep]
  return list.every((a, i) => a === doc.annotations[i]) ? doc : { ...doc, annotations: list }
}

// ---------- steps ----------

/** Smallest positive step number not already in use (fills gaps left by deletions). */
export function nextStepNumber(doc: EditorDocument): number {
  const used = new Set<number>()
  for (const a of doc.annotations) if (a.type === 'step') used.add(a.number)
  let n = 1
  while (used.has(n)) n++
  return n
}

/** Renumber all steps 1..n in z-order. */
export function renumberSteps(doc: EditorDocument): EditorDocument {
  let n = 0
  let changed = false
  const annotations = doc.annotations.map((a) => {
    if (a.type !== 'step') return a
    n++
    if (a.number === n) return a
    changed = true
    return { ...a, number: n } as StepAnnotation
  })
  return changed ? { ...doc, annotations } : doc
}

// ---------- duplicate ----------

export const DUPLICATE_OFFSET = 16

/** Duplicate annotations, offset down-right, placed above the originals. Steps take fresh numbers. */
export function duplicateAnnotations(
  doc: EditorDocument, ids: readonly string[], offset = DUPLICATE_OFFSET, idGen: () => string = createId
): { doc: EditorDocument; ids: string[] } {
  const set = new Set(ids)
  const copies: Annotation[] = []
  let working = doc
  for (const a of doc.annotations) {
    if (!set.has(a.id)) continue
    let copy = translateAnnotation({ ...a, id: idGen() } as Annotation, offset, offset)
    if (copy === a) copy = { ...a, id: idGen() } as Annotation
    if (copy.type === 'step') {
      copy = { ...copy, number: nextStepNumber({ ...working, annotations: [...working.annotations, ...copies] }) }
    }
    copies.push(copy)
  }
  if (copies.length === 0) return { doc, ids: [] }
  working = { ...doc, annotations: [...doc.annotations, ...copies] }
  return { doc: working, ids: copies.map((c) => c.id) }
}

// ---------- crop ----------

/** Set (or clear) the non-destructive crop. A crop covering the whole image clears it. */
export function setCrop(doc: EditorDocument, rect: Rect | null | undefined): EditorDocument {
  if (!rect) return doc.crop ? { width: doc.width, height: doc.height, annotations: doc.annotations } : doc
  const c = clampRectToImage(rect, doc.width, doc.height)
  if (c.x === 0 && c.y === 0 && c.width === doc.width && c.height === doc.height) return setCrop(doc, null)
  const cur = doc.crop
  if (cur && cur.x === c.x && cur.y === c.y && cur.width === c.width && cur.height === c.height) return doc
  return { ...doc, crop: c }
}

/** Ids of annotations that intersect a rect (axis-aligned bounds) — used for marquee selection. */
export function annotationBounds(a: Annotation): Rect {
  if (hasPoints(a)) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < a.points.length; i += 2) {
      minX = Math.min(minX, a.points[i]); maxX = Math.max(maxX, a.points[i])
      minY = Math.min(minY, a.points[i + 1]); maxY = Math.max(maxY, a.points[i + 1])
    }
    const pad = a.strokeWidth / 2
    return { x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2 }
  }
  if (a.type === 'step') return { x: a.x - a.size / 2, y: a.y - a.size / 2, width: a.size, height: a.size }
  if (a.type === 'text') {
    const lines = a.text.split('\n')
    const w = Math.max(...lines.map((l) => l.length), 1) * a.fontSize * 0.55
    return { x: a.x, y: a.y, width: w, height: lines.length * a.fontSize * 1.25 }
  }
  return { x: a.x, y: a.y, width: a.width, height: a.height }
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

export function idsInRect(doc: EditorDocument, rect: Rect): string[] {
  const r = normalizeRect(rect)
  return doc.annotations.filter((a) => rectsIntersect(annotationBounds(a), r)).map((a) => a.id)
}
