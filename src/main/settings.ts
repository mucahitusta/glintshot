import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { defaultSettings } from '../shared/defaults'
import { LANGUAGES, type Language, type Settings } from '../shared/types'
import { broadcast, handle } from './ipc'

const file = (): string => join(app.getPath('userData'), 'settings.json')
let current: Settings | null = null
const listeners = new Set<(s: Settings, prev: Settings) => void>()

function systemLanguage(): Language {
  const loc = app.getLocale()
  const exact = LANGUAGES.find((l) => l.toLowerCase() === loc.toLowerCase())
  if (exact) return exact
  const base = loc.split('-')[0]
  if (base === 'pt') return 'pt-BR'
  if (base === 'zh') return 'zh-CN'
  return LANGUAGES.find((l) => l === base) ?? 'en'
}

function defaults(): Settings {
  return defaultSettings(join(app.getPath('pictures'), 'Glintshot'), process.platform, systemLanguage())
}

/** Deep-merge known keys only, so old/corrupt files can't inject garbage. */
function merge(base: Settings, patch: Partial<Settings>): Settings {
  const out: Settings = { ...base }
  for (const key of Object.keys(base) as (keyof Settings)[]) {
    const v = patch[key]
    if (v === undefined || v === null) continue
    const b = base[key]
    if (typeof b === 'object' && !Array.isArray(b) && typeof v === 'object') {
      ;(out as unknown as Record<string, unknown>)[key] = { ...(b as object), ...(v as object) }
    } else if (typeof v === typeof b) {
      ;(out as unknown as Record<string, unknown>)[key] = v
    }
  }
  if (!LANGUAGES.includes(out.language)) out.language = base.language
  return out
}

let firstRun = false

/** True when this launch found no settings file (fresh install or new profile). */
export function isFirstRun(): boolean {
  getSettings()
  return firstRun
}

export function getSettings(): Settings {
  if (current) return current
  const d = defaults()
  firstRun = !existsSync(file())
  try {
    current = existsSync(file()) ? merge(d, JSON.parse(readFileSync(file(), 'utf8'))) : d
  } catch {
    current = d
  }
  return current
}

function persist(s: Settings): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const tmp = `${file()}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2))
  renameSync(tmp, file())
}

export function setSettings(patch: Partial<Settings>): Settings {
  const prev = getSettings()
  const next = merge(prev, patch)
  current = next
  persist(next)
  for (const l of listeners) l(next, prev)
  broadcast('settings:changed', next)
  return next
}

export function onSettingsChanged(fn: (s: Settings, prev: Settings) => void): void {
  listeners.add(fn)
}

export function ensureSaveDir(): string {
  const dir = getSettings().saveDir
  mkdirSync(dir, { recursive: true })
  return dir
}

export function registerSettingsIpc(): void {
  handle('settings:get', () => getSettings())
  handle('settings:set', (_w, patch) => setSettings(patch))
  handle('settings:reset', () => {
    const prev = getSettings()
    current = defaults()
    persist(current)
    for (const l of listeners) l(current, prev)
    broadcast('settings:changed', current)
    return current
  })
}
