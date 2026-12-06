// Typed IPC contract. `invoke` channels: [args, result]. `events` channels: payload sent main -> renderer.
import type {
  CaptureIntent, CaptureMode, LibraryItem, OverlayResult, OverlaySession, RecorderStatus,
  RecordingRequest, SaveImageOptions, Settings
} from './types'
import type { Composition } from './comp/types'
import type { CursorTrack } from './recording'
import type { CompExportOptions, CompExportProgress, EditorDocument, ExportSession, ImportedMedia, RecentProject } from './comp/io'

export interface InvokeMap {
  // app
  'app:info': [[], { version: string; platform: NodeJS.Platform; locale: string }]
  'app:openExternal': [[url: string], void]
  'app:pickFolder': [[defaultPath?: string], string | null]
  'app:pickVideo': [[], string | null]
  'app:showMainWindow': [[route?: string], void]
  'app:quit': [[], void]
  'app:copyText': [[text: string], void]
  // settings
  'settings:get': [[], Settings]
  'settings:set': [[patch: Partial<Settings>], Settings]
  'settings:reset': [[], Settings]
  /** Returns the list of accelerators that failed to register */
  'hotkeys:validate': [[accelerator: string], { ok: boolean; reason?: 'invalid' | 'taken' }]
  'hotkeys:suspend': [[suspend: boolean], void]
  // library
  'library:list': [[], LibraryItem[]]
  'library:remove': [[id: string, deleteFile: boolean], void]
  'library:reveal': [[id: string], void]
  'library:open': [[id: string], void]
  'library:copyImage': [[id: string], void]
  'library:copyPath': [[id: string], void]
  'library:thumbnail': [[id: string], string | null]
  'library:edit': [[id: string], void]
  // capture
  'capture:start': [[mode: CaptureMode, intent: CaptureIntent], void]
  'overlay:getSession': [[], OverlaySession | null]
  'overlay:finish': [[result: OverlayResult], void]
  'overlay:cancel': [[sessionId: string], void]
  /** Overlay -> main: the frozen screenshot is painted, the window can be shown */
  'overlay:ready': [[sessionId: string], void]
  // image editor
  'editor:load': [[], { dataUrl: string; path?: string; libraryId?: string } | null]
  'editor:save': [[pngDataUrl: string, opts: SaveImageOptions], string | null]
  'editor:copy': [[pngDataUrl: string], void]
  'editor:openFile': [[], void]
  // recorder
  'recorder:start': [[req: RecordingRequest], void]
  'recorder:stop': [[], void]
  'recorder:pause': [[], void]
  'recorder:resume': [[], void]
  'recorder:cancel': [[], void]
  'recorder:status': [[], RecorderStatus]
  /** Recorder window -> main: a chunk of webm data */
  'recorder:chunk': [[data: ArrayBuffer], void]
  'recorder:finished': [[error?: string], void]
  // video editor
  /** Open a NEW multi-track editor window for a media file or a .glint project (nothing: empty project / crash recovery). */
  'video:open': [[path?: string], void]
  // multi-track video editor (composition)
  /** The document this editor window should show (media opened from the library/recorder, a project, or a recovery). */
  'comp:load': [[], EditorDocument | null]
  /** Pick (dialog when no paths) and probe media files: video, image, audio. */
  'comp:importMedia': [[paths?: string[]], ImportedMedia[]]
  /** Open a .glint project or a media file in this editor window (dialog when no path). Then call comp:load. */
  'comp:open': [[path?: string], boolean]
  /** Save the project; returns the path or null when cancelled. */
  'comp:save': [[comp: Composition, opts: { saveAs: boolean; filePath: string | null }], string | null]
  'comp:autosave': [[comp: Composition], void]
  'comp:discardAutosave': [[], void]
  'comp:recent': [[], RecentProject[]]
  'comp:readCursor': [[path: string], CursorTrack | null]
  /** Peak levels (0..1) of a media file's audio in `buckets` equal slices. */
  'comp:waveform': [[path: string, buckets: number], number[]]
  /** 16 kHz mono float32 PCM of a time range of a media file (for transcription). */
  'comp:extractAudio': [[path: string, startMs: number, durationMs: number], ArrayBuffer]
  'comp:pickOutput': [[defaultName: string, format: CompExportOptions['format']], string | null]
  /** Start an export: main starts the encoder (with the mixed audio) and one decoder per visible video clip. */
  'comp:exportBegin': [[comp: Composition, opts: CompExportOptions], ExportSession]
  /** One composed RGBA frame (width*height*4). Resolves when the encoder accepted it (back-pressure). */
  'comp:exportFrame': [[jobId: string, rgba: ArrayBuffer], void]
  /** All frames pushed; resolves with the output path once ffmpeg finished. */
  'comp:exportEnd': [[jobId: string], string]
  'comp:exportCancel': [[jobId: string], void]
}

export interface EventMap {
  'settings:changed': Settings
  'library:changed': LibraryItem[]
  'recorder:status': RecorderStatus
  /** main -> hidden recorder window */
  'recorder:command': { type: 'start'; sourceId: string; fps: number; microphone: boolean; systemAudio: boolean } | { type: 'stop' | 'pause' | 'resume' | 'cancel' }
  'navigate': string
  'toast': { kind: 'success' | 'error' | 'info'; messageKey: string; params?: Record<string, string | number> }
  /** main -> pre-warmed overlay: a new session, or an update of the current one (frozen image / window list arrived) */
  'overlay:session': OverlaySession
  /** main -> overlay: the session (id) ended and the window was hidden; drop all state and render nothing */
  'overlay:reset': string
  'comp:exportProgress': CompExportProgress
  /** main -> editor window: a new document was opened into this window, call comp:load */
  'comp:documentChanged': null
}

export type InvokeChannel = keyof InvokeMap
export type EventChannel = keyof EventMap
export type InvokeArgs<C extends InvokeChannel> = InvokeMap[C][0]
export type InvokeResult<C extends InvokeChannel> = InvokeMap[C][1]

export const INVOKE_CHANNELS = [
  'app:info', 'app:openExternal', 'app:pickFolder', 'app:pickVideo', 'app:showMainWindow', 'app:quit', 'app:copyText',
  'settings:get', 'settings:set', 'settings:reset', 'hotkeys:validate', 'hotkeys:suspend',
  'library:list', 'library:remove', 'library:reveal', 'library:open', 'library:copyImage', 'library:copyPath', 'library:thumbnail', 'library:edit',
  'capture:start', 'overlay:getSession', 'overlay:finish', 'overlay:cancel', 'overlay:ready',
  'editor:load', 'editor:save', 'editor:copy', 'editor:openFile',
  'recorder:start', 'recorder:stop', 'recorder:pause', 'recorder:resume', 'recorder:cancel', 'recorder:status', 'recorder:chunk', 'recorder:finished',
  'video:open',
  'comp:load', 'comp:importMedia', 'comp:open', 'comp:save', 'comp:autosave', 'comp:discardAutosave', 'comp:recent',
  'comp:readCursor', 'comp:waveform', 'comp:extractAudio', 'comp:pickOutput',
  'comp:exportBegin', 'comp:exportFrame', 'comp:exportEnd', 'comp:exportCancel'
] as const satisfies readonly InvokeChannel[]

export const EVENT_CHANNELS = [
  'settings:changed', 'library:changed', 'recorder:status', 'recorder:command', 'navigate', 'toast',
  'overlay:session', 'overlay:reset', 'comp:exportProgress', 'comp:documentChanged'
] as const satisfies readonly EventChannel[]
