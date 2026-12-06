import { useEffect } from 'react'
import { applyLanguage } from '../i18n'
import { useSettings } from './settingsStore'

/** Applies data-theme (resolving 'system') and the UI language. Call once in every window root. */
export function useThemeAndLanguage(): void {
  const { settings } = useSettings()
  const theme = settings?.theme ?? 'system'
  const language = settings?.language

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches)
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
    }
    apply()
    if (theme !== 'system') return
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  useEffect(() => {
    if (language) applyLanguage(language)
  }, [language])
}
