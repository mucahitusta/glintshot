// A tiny ordered, subscribable registry used by the panel, inspector-section and other extension points.
import { useSyncExternalStore } from 'react'

export interface Registry<T extends { id: string; order: number }> {
  /** Add (or replace, by id) an item. Returns a function removing it. */
  register: (item: T) => () => void
  /** Items sorted by `order` (stable snapshot until the next change). */
  list: () => readonly T[]
  subscribe: (fn: () => void) => () => void
  /** React hook returning `list()` and re-rendering on changes. */
  useItems: () => readonly T[]
}

export function createRegistry<T extends { id: string; order: number }>(): Registry<T> {
  let items: readonly T[] = []
  const listeners = new Set<() => void>()
  const emit = (): void => { for (const fn of listeners) fn() }
  const subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }
  const list = (): readonly T[] => items
  return {
    register: (item) => {
      items = [...items.filter((x) => x.id !== item.id), item].sort((a, b) => a.order - b.order)
      emit()
      return () => {
        if (!items.includes(item)) return
        items = items.filter((x) => x !== item)
        emit()
      }
    },
    list,
    subscribe,
    useItems: () => useSyncExternalStore(subscribe, list)
  }
}
