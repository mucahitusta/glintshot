import { useCallback, useEffect, useState } from 'react'

function read(): string {
  const h = window.location.hash.replace(/^#/, '')
  return h.startsWith('/') ? h : `/${h}`
}

export function normalizeRoute(route: string): string {
  const r = route.replace(/^#/, '')
  return r.startsWith('/') ? r : `/${r}`
}

/** Tiny hash router for the main window: returns the current path ('/', '/library', '/settings/hotkeys'). */
export function useRoute(): [string, (route: string) => void] {
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onHash = (): void => setRoute(read())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((r: string) => { window.location.hash = normalizeRoute(r) }, [])
  return [route, go]
}
