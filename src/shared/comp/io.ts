// Types shared by the video editor window and the main process (IPC payloads). No runtime code.
import type { Composition, MediaAsset, Ms } from './types'

export type CompExportFormat = 'mp4' | 'webm' | 'mov' | 'gif'

export interface CompExportOptions {
  format: CompExportFormat
  /** output size in px (even numbers); the composition is scaled to fit */
  width: number
  height: number
  fps: number
  /** 0..100, higher is better (mapped to crf / gif colours by main) */
  quality: number
  /** export only this range of the timeline (null = everything) */
  range: { start: Ms; end: Ms } | null
  outputPath: string
}

/** One decoded video stream for an export: frames of `clipId` at the export fps, RGBA, width*height*4 bytes each. */
export interface ExportDecoder {
  clipId: string
  /** fetch() this; the body streams raw RGBA frames back to back */
  url: string
  width: number
  height: number
  /** number of frames the stream will deliver */
  frames: number
}

export interface ExportSession {
  jobId: string
  /** total frames the renderer must push */
  frames: number
  width: number
  height: number
  fps: number
  decoders: ExportDecoder[]
}

export interface CompExportProgress {
  jobId: string
  phase: 'render' | 'finalize' | 'done' | 'error' | 'cancelled'
  /** frames written so far */
  frame: number
  frames: number
  outputPath?: string
  error?: string
}

export interface ImportedMedia {
  asset: MediaAsset
  /** webcam recording that belongs to a screen recording (sidecar), imported as its own asset */
  webcam?: MediaAsset
}

/** What the editor window shows when it opens. */
export interface EditorDocument {
  comp: Composition
  /** .glint project file, null for an unsaved project */
  filePath: string | null
  /** true when restored from an autosave after a crash */
  recovered: boolean
}

export interface RecentProject { path: string; name: string; updatedAt: number }
