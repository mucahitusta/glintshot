// i18next setup. Locale files: ./locales/<lang>/<namespace>.json, bundled eagerly.
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { LANGUAGES, RTL_LANGUAGES, type Language } from '@shared/types'

export const NAMESPACES = ['common', 'home', 'library', 'settings', 'capture', 'editor', 'recorder', 'video', 'vtimeline', 'vinspect', 'vpanels', 'vsubs'] as const
export type Namespace = (typeof NAMESPACES)[number]

const files = import.meta.glob('./locales/*/*.json', { eager: true, import: 'default' }) as Record<string, Record<string, unknown>>

const resources: Record<string, Record<string, Record<string, unknown>>> = {}
for (const [path, data] of Object.entries(files)) {
  const m = /\.\/locales\/([^/]+)\/([^/]+)\.json$/.exec(path)
  if (!m) continue
  ;(resources[m[1]] ??= {})[m[2]] = data
}

/** Native names shown in the language picker. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  en: 'English', tr: 'Türkçe', de: 'Deutsch', fr: 'Français', es: 'Español', 'pt-BR': 'Português (Brasil)',
  it: 'Italiano', ru: 'Русский', 'zh-CN': '简体中文', ja: '日本語', ko: '한국어', ar: 'العربية', hi: 'हिन्दी',
  pl: 'Polski', nl: 'Nederlands', id: 'Bahasa Indonesia'
}

export function applyLanguage(lang: Language): void {
  void i18n.changeLanguage(lang)
  document.documentElement.lang = lang
  document.documentElement.dir = RTL_LANGUAGES.includes(lang) ? 'rtl' : 'ltr'
}

void i18n.use(initReactI18next).init({
  resources,
  lng: 'en',
  fallbackLng: 'en',
  supportedLngs: [...LANGUAGES],
  ns: [...NAMESPACES],
  defaultNS: 'common',
  interpolation: { escapeValue: false },
  returnNull: false
})

export default i18n
