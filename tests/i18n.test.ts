import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '@shared/types'

const root = join(__dirname, '../src/renderer/src/i18n/locales')
const namespaces = readdirSync(join(root, 'en')).filter((f) => f.endsWith('.json'))

function flatten(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {}
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const key = prefix ? `${prefix}.${k}` : k
      if (typeof v === 'string') out[key] = v
      else Object.assign(out, flatten(v, key))
    }
  }
  return out
}

const load = (lang: string, ns: string): Record<string, string> => {
  const p = join(root, lang, ns)
  return existsSync(p) ? flatten(JSON.parse(readFileSync(p, 'utf8'))) : {}
}

/** Plural suffixes differ per language (e.g. ru has _few/_many, ja only _other). Compare plural keys by their base. */
const PLURAL = /_(zero|one|two|few|many|other)$/
const base = (k: string): string => k.replace(PLURAL, '')
const placeholders = (s: string): string[] => (s.match(/\{\{\s*\w+\s*\}\}/g) ?? []).map((p) => p.replace(/\s/g, '')).sort()

describe('locales', () => {
  it('has all 16 languages', () => {
    for (const lang of LANGUAGES) expect(existsSync(join(root, lang)), lang).toBe(true)
  })

  for (const ns of namespaces) {
    const en = load('en', ns)
    const enBases = new Set(Object.keys(en).map(base))
    for (const lang of LANGUAGES) {
      if (lang === 'en') continue
      it(`${lang}/${ns} has every key of en with the same placeholders`, () => {
        const tr = load(lang, ns)
        const trBases = new Set(Object.keys(tr).map(base))
        const missing = [...enBases].filter((k) => !trBases.has(k))
        expect(missing, `missing in ${lang}/${ns}`).toEqual([])
        const extra = [...trBases].filter((k) => !enBases.has(k))
        expect(extra, `extra in ${lang}/${ns}`).toEqual([])
        for (const [k, v] of Object.entries(tr)) {
          const enValue = en[k] ?? en[`${base(k)}_other`] ?? en[base(k)]
          if (enValue === undefined) continue
          // Singular/dual/zero forms may spell the number out ("one item", "two items"), so {{count}} is optional there.
          const countOptional = /_(zero|one|two)$/.test(k)
          const expected = placeholders(enValue).filter((p) => !(countOptional && p === '{{count}}'))
          const actual = placeholders(v).filter((p) => !(countOptional && p === '{{count}}'))
          expect(actual, `${lang}/${ns}:${k}`).toEqual(expected)
          expect(v.trim().length, `${lang}/${ns}:${k} empty`).toBeGreaterThan(0)
        }
      })
    }
  }
})
