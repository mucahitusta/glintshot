import { create } from 'zustand'
import { useEffect } from 'react'
import type { Settings } from '@shared/types'
import { invoke, on } from './api'

interface SettingsState {
  settings: Settings | null
  loaded: boolean
  load: () => Promise<void>
  update: (patch: Partial<Settings>) => Promise<void>
}

let subscribed = false

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: null,
  loaded: false,
  load: async () => {
    if (!subscribed) {
      subscribed = true
      on('settings:changed', (s) => set({ settings: s, loaded: true }))
    }
    if (get().loaded) return
    try {
      const s = await invoke('settings:get')
      set({ settings: s, loaded: true })
    } catch {
      // keep the previous state; callers fall back to defaults
    }
  },
  update: async (patch) => {
    const cur = get().settings
    if (cur) set({ settings: { ...cur, ...patch } }) // optimistic
    try {
      const next = await invoke('settings:set', patch)
      set({ settings: next, loaded: true })
    } catch {
      try { set({ settings: await invoke('settings:get') }) } catch { /* ignore */ }
    }
  }
}))

/** Live settings (null until the first load completes) and a patch updater. */
export function useSettings(): { settings: Settings | null; update: (patch: Partial<Settings>) => Promise<void> } {
  const settings = useSettingsStore((s) => s.settings)
  const update = useSettingsStore((s) => s.update)
  useEffect(() => { void useSettingsStore.getState().load() }, [])
  return { settings, update }
}
