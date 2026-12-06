// Collapsible inspector card. Collapsed state is remembered per card id for the window's lifetime.
import { useId, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { create } from 'zustand'
import s from './inspector.module.css'

interface CollapseState { closed: Record<string, boolean>; toggle: (id: string) => void }
const useCollapse = create<CollapseState>((set) => ({
  closed: {},
  toggle: (id) => set((st) => ({ closed: { ...st.closed, [id]: !st.closed[id] } }))
}))

export function Card({ id, title, children }: { id: string; title: string; children: ReactNode }): React.JSX.Element {
  const open = !useCollapse((st) => st.closed[id])
  const toggle = useCollapse((st) => st.toggle)
  const bodyId = useId()
  return (
    <section className={s.card}>
      <button type="button" className={s.cardHead} aria-expanded={open} aria-controls={bodyId} onClick={() => toggle(id)}>
        <ChevronRight size={14} className={`${s.chev} ${open ? s.chevOpen : ''}`} aria-hidden="true" />
        {title}
      </button>
      {open && <div id={bodyId} className={s.cardBody}>{children}</div>}
    </section>
  )
}
