// Editor state: the project (with undo/redo history that coalesces drags) and the current selection.
import { create } from 'zustand'
import type { VideoProbe } from '@shared/types'
import type { VideoProject } from '@shared/video/project'

export type ItemKind = 'segment' | 'blur' | 'zoom' | 'text'
export interface Selection { kind: ItemKind; id: string }

const HISTORY_LIMIT = 200
const COALESCE_MS = 900

export function makeId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10)
}

export function createProject(path: string, probe: VideoProbe): VideoProject {
  const durationMs = Math.max(1, Math.round(probe.durationMs))
  return {
    version: 1,
    sourcePath: path,
    durationMs,
    width: probe.width,
    height: probe.height,
    fps: probe.fps > 0 ? probe.fps : 30,
    hasAudio: probe.hasAudio,
    segments: [{ id: makeId(), start: 0, end: durationMs, speed: 1 }],
    blurs: [], zooms: [], texts: [],
    fadeInMs: 0, fadeOutMs: 0, muted: false
  }
}

interface EditorState {
  fileUrl: string | null
  project: VideoProject | null
  past: VideoProject[]
  future: VideoProject[]
  selection: Selection | null
  lastKey: string | null
  lastAt: number
  load: (path: string, fileUrl: string, probe: VideoProbe) => void
  /**
   * Apply an edit. Edits sharing the same `key` within a short time (a drag, a slider scrub) collapse into a single
   * undo step.
   */
  update: (fn: (p: VideoProject) => VideoProject, key?: string) => void
  endGesture: () => void
  undo: () => void
  redo: () => void
  select: (s: Selection | null) => void
}

export const useEditor = create<EditorState>((set, get) => ({
  fileUrl: null, project: null, past: [], future: [], selection: null, lastKey: null, lastAt: 0,
  load: (path, fileUrl, probe) => set({
    fileUrl, project: createProject(path, probe), past: [], future: [], selection: null, lastKey: null, lastAt: 0
  }),
  update: (fn, key) => {
    const { project, past, lastKey, lastAt } = get()
    if (!project) return
    const next = fn(project)
    if (next === project) return
    const now = Date.now()
    const coalesce = key !== undefined && key === lastKey && now - lastAt < COALESCE_MS
    set({
      project: next,
      past: coalesce ? past : [...past, project].slice(-HISTORY_LIMIT),
      future: [],
      lastKey: key ?? null,
      lastAt: now
    })
  },
  endGesture: () => set({ lastKey: null }),
  undo: () => {
    const { project, past, future } = get()
    if (!project || past.length === 0) return
    const prev = past[past.length - 1]
    const sel = get().selection
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], lastKey: null, selection: sel && exists(prev, sel) ? sel : null })
  },
  redo: () => {
    const { project, past, future } = get()
    if (!project || future.length === 0) return
    const next = future[0]
    const sel = get().selection
    set({ project: next, past: [...past, project], future: future.slice(1), lastKey: null, selection: sel && exists(next, sel) ? sel : null })
  },
  select: (selection) => set({ selection })
}))

export function exists(p: VideoProject, s: Selection): boolean {
  switch (s.kind) {
    case 'segment': return p.segments.some((x) => x.id === s.id)
    case 'blur': return p.blurs.some((x) => x.id === s.id)
    case 'zoom': return p.zooms.some((x) => x.id === s.id)
    case 'text': return p.texts.some((x) => x.id === s.id)
  }
}

/** Unique key per drag gesture so each drag is one undo step. */
let gesture = 0
export const newGestureKey = (name: string): string => `${name}:${++gesture}`
