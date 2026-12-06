import { create } from 'zustand'
import {
  addAnnotation, bringForward, bringToFront, canRedo, canUndo, capsFor, clampRectToImage, commit, createHistory, defaultProps,
  duplicateAnnotations, effectiveBounds, fitZoom, removeAnnotations, redo as redoHistory, sendBackward, sendToBack, setCrop, setProps,
  toolAnnotationType, translateAnnotations, undo as undoHistory, createDocument, type Annotation, type AnnotationProps, type AnnotationType,
  type EditorDocument, type History, type Rect, type Tool
} from '@shared/editor'

export const MIN_ZOOM = 0.05
export const MAX_ZOOM = 8

export interface View { zoom: number; x: number; y: number }
export interface TextEdit { id?: string; x: number; y: number }
export interface SourceInfo { path?: string; libraryId?: string; fileName: string }
export type ArrangeOp = 'forward' | 'backward' | 'front' | 'back'

const ALL_TYPES: AnnotationType[] = ['rect', 'ellipse', 'arrow', 'line', 'pen', 'highlighter', 'text', 'step', 'blur', 'pixelate', 'spotlight']
const initialDefaults = (): Record<AnnotationType, AnnotationProps> =>
  Object.fromEntries(ALL_TYPES.map((t) => [t, defaultProps(t)])) as Record<AnnotationType, AnnotationProps>

interface EditorStore {
  image: HTMLImageElement | null
  source: SourceInfo | null
  history: History
  savedRevision: number
  /** Transient document shown while dragging handles; never recorded in history. */
  preview: EditorDocument | null
  tool: Tool
  selected: string[]
  defaults: Record<AnnotationType, AnnotationProps>
  view: View
  viewport: { width: number; height: number }
  autoFit: boolean
  cropDraft: Rect | null
  textEdit: TextEdit | null

  load: (image: HTMLImageElement, source: SourceInfo) => void
  clear: () => void
  setTool: (tool: Tool) => void
  setSelected: (ids: string[]) => void
  commitDoc: (doc: EditorDocument, coalesceKey?: string) => void
  setPreview: (doc: EditorDocument | null) => void
  addAnnotation: (a: Annotation) => void
  deleteSelected: () => void
  duplicateSelected: () => void
  nudgeSelected: (dx: number, dy: number) => void
  arrange: (op: ArrangeOp) => void
  setProps: (patch: Partial<AnnotationProps>) => void
  undo: () => void
  redo: () => void
  markSaved: () => void
  setCropDraft: (r: Rect | null) => void
  applyCrop: () => void
  cancelCrop: () => void
  removeCrop: () => void
  setTextEdit: (t: TextEdit | null) => void
  setViewport: (w: number, h: number) => void
  setView: (v: View, manual?: boolean) => void
  zoomAt: (zoom: number, anchor?: { x: number; y: number }) => void
  fit: () => void
}

const emptyDoc = createDocument(1, 1)

function viewBounds(s: Pick<EditorStore, 'history' | 'tool'>): Rect {
  const doc = s.history.present
  return s.tool === 'crop' ? { x: 0, y: 0, width: doc.width, height: doc.height } : effectiveBounds(doc)
}

function fittedView(bounds: Rect, viewport: { width: number; height: number }): View {
  const zoom = fitZoom(bounds, viewport, 56, 1)
  return { zoom, x: (viewport.width - bounds.width * zoom) / 2 - bounds.x * zoom, y: (viewport.height - bounds.height * zoom) / 2 - bounds.y * zoom }
}

function pruneSelection(selected: string[], doc: EditorDocument): string[] {
  const live = new Set(doc.annotations.map((a) => a.id))
  const next = selected.filter((id) => live.has(id))
  return next.length === selected.length ? selected : next
}

export const useEditor = create<EditorStore>((set, get) => ({
  image: null,
  source: null,
  history: createHistory(emptyDoc),
  savedRevision: 0,
  preview: null,
  tool: 'select',
  selected: [],
  defaults: initialDefaults(),
  view: { zoom: 1, x: 0, y: 0 },
  viewport: { width: 0, height: 0 },
  autoFit: true,
  cropDraft: null,
  textEdit: null,

  load: (image, source) => {
    const history = createHistory(createDocument(image.naturalWidth, image.naturalHeight))
    const { viewport } = get()
    set({
      image, source, history, savedRevision: history.revision, preview: null, tool: 'select', selected: [], cropDraft: null, textEdit: null, autoFit: true,
      view: fittedView(effectiveBounds(history.present), viewport)
    })
  },
  clear: () => set({ image: null, source: null, history: createHistory(emptyDoc), preview: null, selected: [], cropDraft: null, textEdit: null }),

  setTool: (tool) => {
    const s = get()
    if (s.tool === tool) return
    const next: Partial<EditorStore> = { tool, textEdit: null }
    if (tool !== 'select') next.selected = []
    if (tool === 'crop') {
      const doc = s.history.present
      next.cropDraft = doc.crop ?? { x: 0, y: 0, width: doc.width, height: doc.height }
    } else {
      next.cropDraft = null
    }
    set(next)
    const after = get()
    if (after.autoFit || s.tool === 'crop' || tool === 'crop') {
      set({ view: fittedView(viewBounds(after), after.viewport), autoFit: true })
    }
  },
  setSelected: (ids) => set({ selected: ids }),

  commitDoc: (doc, coalesceKey) => {
    const s = get()
    const history = commit(s.history, doc, { coalesceKey })
    if (history === s.history) return
    set({ history, preview: null, selected: pruneSelection(s.selected, doc) })
  },
  setPreview: (doc) => set({ preview: doc }),

  addAnnotation: (a) => {
    const s = get()
    s.commitDoc(addAnnotation(s.history.present, a))
    set({ selected: [a.id] })
  },
  deleteSelected: () => {
    const s = get()
    if (s.selected.length === 0) return
    s.commitDoc(removeAnnotations(s.history.present, s.selected))
    set({ selected: [] })
  },
  duplicateSelected: () => {
    const s = get()
    if (s.selected.length === 0) return
    const out = duplicateAnnotations(s.history.present, s.selected)
    if (out.ids.length === 0) return
    s.commitDoc(out.doc)
    set({ selected: out.ids })
  },
  nudgeSelected: (dx, dy) => {
    const s = get()
    if (s.selected.length === 0) return
    s.commitDoc(translateAnnotations(s.history.present, s.selected, dx, dy), 'nudge')
  },
  arrange: (op) => {
    const s = get()
    const fn = { forward: bringForward, backward: sendBackward, front: bringToFront, back: sendToBack }[op]
    s.commitDoc(fn(s.history.present, s.selected))
  },
  setProps: (patch) => {
    const s = get()
    const doc = s.history.present
    const types = new Set<AnnotationType>()
    for (const id of s.selected) {
      const a = doc.annotations.find((x) => x.id === id)
      if (a) types.add(a.type)
    }
    const tt = toolAnnotationType(s.tool)
    if (types.size === 0 && tt) types.add(tt)
    const defaults = { ...s.defaults }
    for (const t of types) {
      const caps = capsFor(t)
      const filtered: Partial<AnnotationProps> = {}
      for (const k of Object.keys(patch) as Array<keyof AnnotationProps>) if (caps[k]) (filtered as Record<string, unknown>)[k] = patch[k]
      defaults[t] = { ...defaults[t], ...filtered }
    }
    set({ defaults })
    if (s.selected.length > 0) s.commitDoc(setProps(doc, s.selected, patch), `props:${Object.keys(patch).sort().join(',')}`)
  },

  undo: () => {
    const s = get()
    if (!canUndo(s.history)) return
    const history = undoHistory(s.history)
    set({ history, preview: null, selected: pruneSelection(s.selected, history.present), textEdit: null })
    refit(get, set)
  },
  redo: () => {
    const s = get()
    if (!canRedo(s.history)) return
    const history = redoHistory(s.history)
    set({ history, preview: null, selected: pruneSelection(s.selected, history.present), textEdit: null })
    refit(get, set)
  },
  markSaved: () => set((s) => ({ savedRevision: s.history.revision })),

  setCropDraft: (r) => set({ cropDraft: r }),
  applyCrop: () => {
    const s = get()
    const doc = s.history.present
    const draft = s.cropDraft
    if (draft) s.commitDoc(setCrop(doc, clampRectToImage(draft, doc.width, doc.height)))
    set({ tool: 'select', cropDraft: null })
    refit(get, set, true)
  },
  cancelCrop: () => {
    set({ tool: 'select', cropDraft: null })
    refit(get, set, true)
  },
  removeCrop: () => {
    const s = get()
    s.commitDoc(setCrop(s.history.present, null))
    if (s.tool === 'crop') {
      const doc = get().history.present
      set({ cropDraft: { x: 0, y: 0, width: doc.width, height: doc.height } })
    } else refit(get, set, true)
  },
  setTextEdit: (t) => set({ textEdit: t }),

  setViewport: (width, height) => {
    const s = get()
    if (s.viewport.width === width && s.viewport.height === height) return
    set({ viewport: { width, height } })
    if (s.autoFit && s.image) set({ view: fittedView(viewBounds(get()), { width, height }) })
  },
  setView: (view, manual = true) => set({ view, autoFit: manual ? false : get().autoFit }),
  zoomAt: (zoom, anchor) => {
    const { view, viewport } = get()
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
    const a = anchor ?? { x: viewport.width / 2, y: viewport.height / 2 }
    const k = z / view.zoom
    set({ view: { zoom: z, x: a.x - (a.x - view.x) * k, y: a.y - (a.y - view.y) * k }, autoFit: false })
  },
  fit: () => {
    const s = get()
    set({ view: fittedView(viewBounds(s), s.viewport), autoFit: true })
  }
}))

function refit(get: () => EditorStore, set: (p: Partial<EditorStore>) => void, force = false): void {
  const s = get()
  if (force || s.autoFit) set({ view: fittedView(viewBounds(s), s.viewport), autoFit: true })
}

export const isDirty = (s: Pick<EditorStore, 'history' | 'savedRevision'>): boolean => s.history.revision !== s.savedRevision
export const currentDoc = (s: Pick<EditorStore, 'history' | 'preview'>): EditorDocument => s.preview ?? s.history.present
