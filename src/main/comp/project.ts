// .glint project files, autosave/recovery and the recent-projects list.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { app } from 'electron'
import { parseComposition, serializeComposition, type Composition } from '../../shared/comp'
import type { RecentProject } from '../../shared/comp/io'
import { allowComposition, pathKey } from './access'

export const PROJECT_EXT = '.glint'
const RECENT_MAX = 10

/** Write a file atomically: temp file next to it, then rename over the target. */
export function writeAtomic(path: string, data: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmp, data)
    renameSync(tmp, path)
  } catch (e) {
    try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
    throw e
  }
}

export const removeQuiet = (path: string): void => {
  try { rmSync(path, { force: true }) } catch { /* best effort */ }
}

/** Asset paths that no longer exist are looked up next to the project file (moved project folders). */
function relinkAssets(comp: Composition, projectPath: string | null): Composition {
  if (!projectPath) return comp
  const dir = dirname(projectPath)
  const fix = (p: string): string => {
    if (existsSync(p)) return p
    const near = join(dir, basename(p.replace(/\\/g, '/')))
    return existsSync(near) ? near : p
  }
  const assets = Object.fromEntries(Object.entries(comp.assets).map(([id, a]) => [
    id, { ...a, path: fix(a.path), ...(a.cursorPath ? { cursorPath: fix(a.cursorPath) } : {}) }
  ]))
  return { ...comp, assets }
}

/** Read and validate a composition JSON file; allows all of its media for glint-media. */
export function readProject(path: string): Composition {
  let json: unknown
  try {
    json = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    throw new Error(`Cannot read project ${basename(path)}: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
  const comp = relinkAssets(parseComposition(json), path)
  allowComposition(comp)
  return comp
}

export function writeProject(path: string, comp: Composition): Composition {
  const saved = { ...comp, updatedAt: Date.now() }
  writeAtomic(path, serializeComposition(saved))
  return saved
}

export const withProjectExt = (p: string): string => (extname(p).toLowerCase() === PROJECT_EXT ? p : `${p}${PROJECT_EXT}`)
export const isProjectPath = (p: string): boolean => extname(p).toLowerCase() === PROJECT_EXT || p.toLowerCase().endsWith('.glint.json')

/* ------------------------------------------------------------------ recent projects */

const recentFile = (): string => join(app.getPath('userData'), 'recent-projects.json')

function readRecent(): RecentProject[] {
  try {
    const j = JSON.parse(readFileSync(recentFile(), 'utf8')) as unknown
    if (!Array.isArray(j)) return []
    return j.filter((r): r is RecentProject =>
      !!r && typeof r === 'object' && typeof (r as RecentProject).path === 'string' && typeof (r as RecentProject).name === 'string')
  } catch {
    return []
  }
}

export function listRecent(): RecentProject[] {
  return readRecent().filter((r) => existsSync(r.path)).slice(0, RECENT_MAX)
}

export function addRecent(path: string, name: string): void {
  const key = pathKey(path)
  const list = [{ path, name: name || basename(path, extname(path)), updatedAt: Date.now() }, ...readRecent().filter((r) => pathKey(r.path) !== key)]
  try { writeAtomic(recentFile(), JSON.stringify(list.slice(0, RECENT_MAX))) } catch { /* not critical */ }
}

/* ------------------------------------------------------------------ autosave & recovery */

interface AutosaveFile { version: 1; savedAt: number; filePath: string | null; comp: unknown }

const autosaveDir = (): string => join(app.getPath('userData'), 'autosave')
export const autosavePath = (windowId: number): string => join(autosaveDir(), `${windowId}.glint.json`)

export function writeAutosave(windowId: number, comp: Composition, filePath: string | null): void {
  const data: AutosaveFile = { version: 1, savedAt: Date.now(), filePath, comp }
  writeAtomic(autosavePath(windowId), JSON.stringify(data))
}

export function readAutosave(path: string): { comp: Composition; filePath: string | null } {
  const j = JSON.parse(readFileSync(path, 'utf8')) as Partial<AutosaveFile>
  const filePath = typeof j.filePath === 'string' ? j.filePath : null
  const comp = relinkAssets(parseComposition(j.comp), filePath)
  allowComposition(comp)
  return { comp, filePath }
}

/** Autosaves left by a previous run (crash), oldest first. Collected once at startup, before this run writes any. */
let pendingRecovery: string[] | null = null

/**
 * Move autosaves of a previous run out of the way (window ids restart at 1 every run, so this run could overwrite
 * them) and remember them for recovery. Call once at startup.
 */
export function collectRecoveryFiles(): void {
  pendingRecovery = []
  const dir = autosaveDir()
  let names: string[]
  try { names = readdirSync(dir) } catch { return }
  const stamp = Date.now()
  names.filter((n) => n.endsWith('.glint.json')).forEach((n, i) => {
    const from = join(dir, n)
    if (n.startsWith('recovered-')) { pendingRecovery?.push(from); return }
    const to = join(dir, `recovered-${stamp}-${i}.glint.json`)
    try { renameSync(from, to); pendingRecovery?.push(to) } catch { /* locked: skip */ }
  })
  pendingRecovery.sort()
}

/** Take the next crash-recovery file (or null). The caller deletes it once the document is safely autosaved again. */
export function claimRecoveryFile(): string | null {
  if (!pendingRecovery) collectRecoveryFiles()
  while (pendingRecovery && pendingRecovery.length > 0) {
    const p = pendingRecovery.pop() as string
    if (existsSync(p)) return p
  }
  return null
}

/** Keep an autosave of a window whose renderer crashed for the next recovery. */
export function keepForRecovery(windowId: number): void {
  const from = autosavePath(windowId)
  if (!existsSync(from)) return
  const to = join(autosaveDir(), `recovered-${Date.now()}-w${windowId}.glint.json`)
  try { renameSync(from, to); pendingRecovery?.push(to) } catch { /* ignore */ }
}
