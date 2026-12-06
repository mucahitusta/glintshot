// Shared domain types — the contract between main, preload and renderer.

export type Theme = 'system' | 'light' | 'dark'
export type ImageFormat = 'png' | 'jpg' | 'webp'
export type CaptureMode = 'region' | 'window' | 'fullscreen'
/** What happens after a capture finishes. */
export type CaptureIntent = 'copy' | 'copyPath' | 'edit' | 'save' | 'record'

export const LANGUAGES = [
  'en', 'tr', 'de', 'fr', 'es', 'pt-BR', 'it', 'ru', 'zh-CN', 'ja', 'ko', 'ar', 'hi', 'pl', 'nl', 'id'
] as const
export type Language = (typeof LANGUAGES)[number]
export const RTL_LANGUAGES: readonly Language[] = ['ar']

export type HotkeyAction =
  | 'captureRegionCopy'
  | 'captureRegionCopyPath'
  | 'captureRegionEdit'
  | 'captureRegionSave'
  | 'captureFullscreen'
  | 'captureWindow'
  | 'recordRegion'
  | 'recordFullscreen'
  | 'recordStop'
  | 'openApp'

export interface RecordingSettings {
  fps: 15 | 24 | 30 | 60
  microphone: boolean
  systemAudio: boolean
  countdownSeconds: 0 | 3 | 5
  showCursor: boolean
  format: 'mp4' | 'gif'
  /** 0..51 (x264 CRF). Lower = better. */
  quality: number
  /** Also record a camera into a separate `<name>.webcam.(webm|mp4)` file next to the recording. */
  webcam: WebcamSettings
}

export interface WebcamSettings {
  enabled: boolean
  /** MediaDeviceInfo.deviceId of the camera; null = system default */
  deviceId: string | null
}

export interface Settings {
  language: Language
  theme: Theme
  saveDir: string
  /** Tokens: {app} {date} {time} {yyyy} {MM} {dd} {HH} {mm} {ss} {mode} {counter} */
  fileNameTemplate: string
  imageFormat: ImageFormat
  /** 1..100, used for jpg/webp */
  imageQuality: number
  /** Accelerator strings (Electron format), '' = disabled */
  hotkeys: Record<HotkeyAction, string>
  launchAtStartup: boolean
  showNotifications: boolean
  playSound: boolean
  /** Always also save a copy to saveDir, even for copy-only intents */
  alwaysSaveToDisk: boolean
  recording: RecordingSettings
}

export interface LibraryItem {
  id: string
  kind: 'image' | 'video'
  path: string
  createdAt: number
  width: number
  height: number
  bytes: number
  durationMs?: number
  /** Video only: `<name>.cursor.json` sidecar (see `parseCursorTrack` in shared/recording) */
  cursorPath?: string
  /** Video only: separate webcam recording (`<name>.webcam.mp4` or `.webm`) */
  webcamPath?: string
}

export interface Rect { x: number; y: number; width: number; height: number }

/** A display as seen by the capture overlay. Bounds in DIP, scaleFactor to convert to pixels. */
export interface DisplayInfo {
  id: number
  bounds: Rect
  scaleFactor: number
}

export interface WindowSourceInfo {
  id: string
  name: string
  thumbnailDataUrl: string
  appIconDataUrl?: string
}

/** Sent to each overlay window when a capture session begins. */
export interface OverlaySession {
  sessionId: string
  mode: CaptureMode
  intent: CaptureIntent
  display: DisplayInfo
  /** Frozen screenshot of this display at native pixel size (data URL, png). Absent for record intent on platforms that cannot freeze. */
  screenshotDataUrl?: string
  windows?: WindowSourceInfo[]
}

export interface OverlayResult {
  sessionId: string
  displayId: number
  /** Selection in DIP, relative to the display's top-left */
  rect: Rect
  /** For window mode */
  windowSourceId?: string
  /** Overrides the session's intent (e.g. the overlay toolbar's Copy / Save / Edit buttons) */
  intent?: CaptureIntent
}

export interface SaveImageOptions {
  format?: ImageFormat
  quality?: number
  /** Ask the user for a path with a save dialog */
  saveAs?: boolean
  /** Overwrite this existing file */
  overwritePath?: string
}

export type RecorderState = 'idle' | 'countdown' | 'recording' | 'paused' | 'processing'

export interface RecorderStatus {
  state: RecorderState
  elapsedMs: number
  countdown?: number
  outputPath?: string
  error?: string
}

export interface RecordingRequest {
  /** desktopCapturer source id of the screen to record */
  displayId: number
  /** Crop region in DIP relative to the display; absent = full display */
  region?: Rect
}

export interface VideoProbe {
  durationMs: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
}

export interface ExportProgress {
  jobId: string
  /** 0..1 */
  progress: number
  done: boolean
  outputPath?: string
  error?: string
}
