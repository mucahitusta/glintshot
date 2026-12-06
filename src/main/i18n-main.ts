/// <reference types="vite/client" />
// Tiny main-process translator. Reads the same locale JSON files as the renderer (bundled at build time).
import { getSettings } from './settings'

type Dict = { [key: string]: string | Dict }

const common = import.meta.glob('../renderer/src/i18n/locales/*/common.json', { eager: true, import: 'default' }) as Record<string, Dict>
const capture = import.meta.glob('../renderer/src/i18n/locales/*/capture.json', { eager: true, import: 'default' }) as Record<string, Dict>

const recorder = import.meta.glob('../renderer/src/i18n/locales/*/recorder.json', { eager: true, import: 'default' }) as Record<string, Dict>

const catalog: Record<string, Record<string, Dict>> = {}
for (const [ns, files] of [['common', common], ['capture', capture], ['recorder', recorder]] as const) {
  for (const [path, data] of Object.entries(files)) {
    const lang = /locales\/([^/]+)\//.exec(path)?.[1]
    if (lang) (catalog[lang] ??= {})[ns] = data
  }
}

function lookup(lang: string, ns: string, path: string): string | undefined {
  let node: string | Dict | undefined = catalog[lang]?.[ns]
  for (const part of path.split('.')) {
    if (node === undefined || typeof node === 'string') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

/** Translate `'ns:path.to.key'` (namespace defaults to `capture`) using the user's language, falling back to English. */
export function t(key: string, params: Record<string, string | number> = {}): string {
  const sep = key.indexOf(':')
  const ns = sep > 0 ? key.slice(0, sep) : 'capture'
  const path = sep > 0 ? key.slice(sep + 1) : key
  const text = lookup(getSettings().language, ns, path) ?? lookup('en', ns, path) ?? path
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name: string) => (name in params ? String(params[name]) : m))
}
