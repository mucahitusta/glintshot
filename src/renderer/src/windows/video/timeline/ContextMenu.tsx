// A small accessible context menu (role="menu"): opened through openMenu() in state.ts, keyboard navigable
// (arrows, Home/End, Enter/Space, Escape), closed on outside click, scroll, blur or after choosing an item.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { setTl, useTl, type MenuItem } from './state'
import css from './timeline.module.css'

const close = (): void => setTl({ menu: null })

export function ContextMenu(): React.JSX.Element | null {
  const menu = useTl((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    if (!menu) { setPos(null); return }
    const el = ref.current
    const w = el?.offsetWidth ?? 200
    const h = el?.offsetHeight ?? 200
    setPos({
      x: Math.max(4, Math.min(menu.x, window.innerWidth - w - 4)),
      y: Math.max(4, menu.y + h > window.innerHeight - 4 ? menu.y - h : menu.y)
    })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const first = ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    first?.focus()
    const onDown = (e: PointerEvent): void => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return
      close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      prev?.focus()
    }
  }, [menu])

  if (!menu) return null

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    let next = -1
    if (e.key === 'ArrowDown') next = (i + 1) % items.length
    else if (e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    else if (e.key === 'Tab') { e.preventDefault(); return }
    if (next < 0) { e.stopPropagation(); return }
    e.preventDefault()
    e.stopPropagation()
    items[next]?.focus()
  }

  const choose = (it: MenuItem): void => {
    close()
    it.onSelect()
  }

  return (
    <div
      ref={ref} role="menu" aria-label={menu.label} className={css.menu} onKeyDown={onKeyDown}
      style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((it, i) => it === 'separator'
        ? <div key={`sep${i}`} role="separator" className={css.menuSep} />
        : (
          <button
            key={it.id} type="button" disabled={it.disabled}
            role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.checked}
            className={`${css.menuItem} ${it.danger ? css.menuDanger : ''}`}
            onClick={() => choose(it)}
          >
            <span className={css.menuCheck} aria-hidden="true">{it.checked ? <Check size={14} strokeWidth={2} /> : null}</span>
            <span className={css.menuLabel}>{it.label}</span>
            {it.hint && <span className={css.menuHint}>{it.hint}</span>}
          </button>
        ))}
    </div>
  )
}
