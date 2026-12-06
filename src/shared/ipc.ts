// Typed IPC contract. `invoke` channels: [args, result]. `events` channels: payload sent main -> renderer.
import type {
  CaptureIntent, CaptureMode, ExportProgress, LibraryItem, OverlayResult, OverlaySession, RecorderStatus,
  RecordingRequest, SaveImageOptions, Settings, VideoProbe
} from './types'
import type { ExportOptions, VideoProject } from './video/project'

export interface InvokeMap {
  // app
  'app:info': [[], { version: string; platform: NodeJS.Platform; locale: string }]
  'app:openExternal': [[url: string], void]
  'app:pickFolder': [[defaultPath?: string], string | null]
  'app:pickVideo': [[], string | null]
  'app:showMainWindow': [[route?: string], void]
  'app:quit': [[], void]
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
  'video:open': [[path?: string], void]
  'video:load': [[], { path: string; fileUrl: string; probe: VideoProbe } | null]
  'video:export': [[project: VideoProject, opts: ExportOptions, textImages: { id: string; pngDataUrl: string }[]], string /* jobId */]
  'video:cancelExport': [[jobId: string], void]
  'video:pickOutput': [[defaultName: string, format: ExportOptions['format']], string | null]
}

export interface EventMap {
  'settings:changed': Settings
  'library:changed': LibraryItem[]
  'recorder:status': RecorderStatus
  /** main -> hidden recorder window */
  'recorder:command': { type: 'start'; sourceId: string; fps: number; microphone: boolean; systemAudio: boolean } | { type: 'stop' | 'pause' | 'resume' | 'cancel' }
  'video:exportProgress': ExportProgress
  'navigate': string
  'toast': { kind: 'success' | 'error' | 'info'; messageKey: string; params?: Record<string, string | number> }
}

export type InvokeChannel = keyof InvokeMap
export type EventChannel = keyof EventMap
export type InvokeArgs<C extends InvokeChannel> = InvokeMap[C][0]
export type InvokeResult<C extends InvokeChannel> = InvokeMap[C][1]

export const INVOKE_CHANNELS = [
  'app:info', 'app:openExternal', 'app:pickFolder', 'app:pickVideo', 'app:showMainWindow', 'app:quit',
  'settings:get', 'settings:set', 'settings:reset', 'hotkeys:validate', 'hotkeys:suspend',
  'library:list', 'library:remove', 'library:reveal', 'library:open', 'library:copyImage', 'library:copyPath', 'library:thumbnail', 'library:edit',
  'capture:start', 'overlay:getSession', 'overlay:finish', 'overlay:cancel', 'overlay:ready',
  'editor:load', 'editor:save', 'editor:copy', 'editor:openFile',
  'recorder:start', 'recorder:stop', 'recorder:pause', 'recorder:resume', 'recorder:cancel', 'recorder:status', 'recorder:chunk', 'recorder:finished',
  'video:open', 'video:load', 'video:export', 'video:cancelExport', 'video:pickOutput'
] as const satisfies readonly InvokeChannel[]

export const EVENT_CHANNELS = [
  'settings:changed', 'library:changed', 'recorder:status', 'recorder:command', 'video:exportProgress', 'navigate', 'toast'
] as const satisfies readonly EventChannel[]
