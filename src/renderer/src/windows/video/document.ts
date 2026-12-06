// Document lifecycle: load from main, save / save as, autosave, media import and placing assets on the timeline.
import { createAudioClip, createImageClip, createVideoClip } from '@shared/comp/factory'
import { addAsset, addClip, addTrack, newClipIds, nextTrack, updateClip } from '@shared/comp/ops'
import { constant } from '@shared/comp/animate'
import { DEFAULT_IMAGE_MS, type Clip, type Composition, type MediaAsset, type Ms, type TrackKind } from '@shared/comp/types'
import type { ImportedMedia } from '@shared/comp/io'
import { toast } from '@renderer/ui'
import i18n from '../../i18n'
import { invoke } from '../../lib/api'
import { useEditor } from './store'

const AUTOSAVE_MS = 3000

/** dataTransfer type carrying a media asset id (media panel -> viewer / timeline) */
export const ASSET_DRAG_TYPE = 'application/x-glint-asset'
/** Readable message of an IPC error (Electron prefixes "Error invoking remote method ..."). */
export function errorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const t = (key: string, opts?: Record<string, unknown>): string => i18n.t(key, { ns: 'video', ...opts })

/** Load the document main has for this window (a new empty composition when there is none). */
export async function loadDocument(): Promise<void> {
  try {
    const doc = await invoke('comp:load')
    useEditor.getState().load(doc)
  } catch (e) {
    useEditor.getState().load(null)
    toast('error', t('errors.loadWithReason', { message: errorMessage(e) }))
  }
}

/** Save (or save as). Resolves to true when the project was written. */
export async function saveDocument(saveAs = false): Promise<boolean> {
  const st = useEditor.getState()
  const comp: Composition = { ...st.comp, updatedAt: Date.now() }
  try {
    const path = await invoke('comp:save', comp, { saveAs, filePath: st.filePath })
    if (!path) return false
    // keep edits made while the dialog was open marked as unsaved
    if (useEditor.getState().comp === st.comp) useEditor.getState().markSaved(path)
    else useEditor.setState({ filePath: path, recovered: false })
    clearAutosaveTimer()
    toast('success', t('toast.saved'))
    return true
  } catch {
    toast('error', t('errors.save'))
    return false
  }
}

/** Open a project (dialog when no path) into this window. */
export async function openProject(path?: string): Promise<void> {
  try {
    const ok = await invoke('comp:open', path)
    if (ok) await loadDocument()
  } catch {
    toast('error', t('errors.open'))
  }
}

/** Rename the project (one undo step per typing burst). */
export function renameProject(name: string): void {
  const st = useEditor.getState()
  const trimmed = name.trim()
  if (!trimmed || trimmed === st.comp.name) return
  st.commit({ ...st.comp, name: trimmed }, { coalesceKey: 'rename' })
}

/* ------------------------------------------------------------------ autosave */

let autosaveTimer = 0
function clearAutosaveTimer(): void {
  if (autosaveTimer) window.clearTimeout(autosaveTimer)
  autosaveTimer = 0
}

/** Debounced autosave (3 s after the last change while dirty). Returns the unsubscribe function. */
export function startAutosave(): () => void {
  const unsub = useEditor.subscribe((s, prev) => {
    if (s.comp === prev.comp || !s.dirty) return
    clearAutosaveTimer()
    autosaveTimer = window.setTimeout(() => {
      autosaveTimer = 0
      const cur = useEditor.getState()
      if (cur.dirty) invoke('comp:autosave', cur.comp).catch(() => undefined)
    }, AUTOSAVE_MS)
  })
  return () => { unsub(); clearAutosaveTimer() }
}

/** The user acknowledged a recovered document: hide the banner and drop the autosave it came from. */
export async function dismissRecovered(): Promise<void> {
  useEditor.getState().dismissRecovered()
  await invoke('comp:discardAutosave').catch(() => undefined)
}

/** Forget the autosave (the user chose not to keep the changes). */
export async function discardAutosave(): Promise<void> {
  clearAutosaveTimer()
  await invoke('comp:discardAutosave').catch(() => undefined)
}

/* ------------------------------------------------------------------ placing media */

const WEBCAM_TRANSFORM = { x: 0.84, y: 0.8, scale: 0.28 }

function trackFor(comp: Composition, kind: TrackKind): { comp: Composition; trackId: string } {
  const existing = comp.tracks.find((tr) => tr.kind === kind && !tr.locked)
  if (existing) return { comp, trackId: existing.id }
  const fresh = nextTrack(comp, kind)
  return { comp: addTrack(comp, fresh), trackId: fresh.id }
}

function clipFor(asset: MediaAsset, start: Ms, trackId: string): Clip {
  if (asset.kind === 'video') return createVideoClip(asset, start, trackId)
  if (asset.kind === 'image') return createImageClip(asset, start, trackId)
  return createAudioClip(asset, start, trackId)
}

/** Place `asset` at `start` on the first track of the right kind (video/image -> video, audio -> audio). */
function place(comp: Composition, asset: MediaAsset, start: Ms): Composition {
  const withAsset = comp.assets[asset.id] ? comp : addAsset(comp, asset)
  const r = trackFor(withAsset, asset.kind === 'audio' ? 'audio' : 'video')
  return addClip(r.comp, clipFor(asset, start, r.trackId))
}

/** Place a webcam sidecar on a new overlay track of its own, as a small picture-in-picture in the corner. */
function placeWebcam(comp: Composition, cam: MediaAsset, start: Ms): Composition {
  const withAsset = comp.assets[cam.id] ? comp : addAsset(comp, cam)
  const fresh = { ...nextTrack(withAsset, 'overlay'), name: t('media.webcamTrack') }
  const withTrack = addTrack(withAsset, fresh)
  const clip = createVideoClip(cam, start, fresh.id)
  const added = addClip(withTrack, clip)
  const id = newClipIds(withTrack, added)[0]
  if (!id) return added
  return updateClip(added, id, {
    transform: {
      ...clip.transform, x: constant(WEBCAM_TRANSFORM.x), y: constant(WEBCAM_TRANSFORM.y), scale: constant(WEBCAM_TRANSFORM.scale)
    },
    cornerRadius: 24
  })
}

/** Add assets of the composition (by id) at `start` (default: the playhead) and select the new clips. */
export function addAssetsToTimeline(assetIds: readonly string[], start?: Ms): void {
  const st = useEditor.getState()
  let at = start ?? st.playhead
  let next = st.comp
  for (const id of assetIds) {
    const asset = next.assets[id]
    if (!asset) continue
    next = place(next, asset, at)
    at += asset.kind === 'image' ? DEFAULT_IMAGE_MS : Math.max(0, asset.durationMs)
  }
  commitWithSelection(st.comp, next)
}

function commitWithSelection(before: Composition, next: Composition): void {
  if (next === before) return
  const st = useEditor.getState()
  st.commit(next)
  const ids = newClipIds(before, next)
  if (ids.length) st.select(ids)
}

/** Add imported media to the composition's assets; with `placeAt` they are also put on the timeline there. */
export function addImported(items: readonly ImportedMedia[], placeAt?: Ms): void {
  if (items.length === 0) return
  const st = useEditor.getState()
  let next = st.comp
  let at = placeAt ?? 0
  for (const it of items) {
    if (placeAt === undefined) {
      next = addAsset(next, it.asset)
      if (it.webcam) next = addAsset(next, it.webcam)
      continue
    }
    next = place(next, it.asset, at)
    if (it.webcam) next = placeWebcam(next, it.webcam, at)
    // sequence several dropped files one after another
    at += it.asset.kind === 'image' ? DEFAULT_IMAGE_MS : Math.max(0, it.asset.durationMs)
  }
  if (placeAt === undefined) { if (next !== st.comp) st.commit(next) } else commitWithSelection(st.comp, next)
}

/** True when the composition has no clip on any track. */
export const isEmptyComp = (comp: Composition): boolean => comp.tracks.every((tr) => tr.clips.length === 0)

/**
 * Import media (dialog when no paths). With `place` the files are put on the timeline at the playhead (or at 0 when
 * the composition is empty); otherwise they only join the media bin.
 */
export async function importMedia(paths?: string[], opts: { place?: boolean } = {}): Promise<void> {
  try {
    const items = await invoke('comp:importMedia', paths)
    if (items.length === 0) {
      if (paths && paths.length) toast('error', t('errors.unsupported'))
      return
    }
    const st = useEditor.getState()
    const placeAt = opts.place ? (isEmptyComp(st.comp) ? 0 : st.playhead) : undefined
    addImported(items, placeAt)
  } catch {
    toast('error', t('errors.import'))
  }
}

const PROJECT_EXT = /\.glint$/i

/** Handle files dropped from the OS: a project opens, media is imported (and placed when `place`). */
export async function dropFiles(files: FileList, opts: { place: boolean }): Promise<void> {
  const paths: string[] = []
  for (const f of Array.from(files)) {
    const p = window.glint.pathForFile(f)
    if (p) paths.push(p)
  }
  if (paths.length === 0) return
  const project = paths.find((p) => PROJECT_EXT.test(p))
  if (project) { await openProject(project); return }
  await importMedia(paths, opts)
}
