// Building blocks shared by the left panels: helper line, search box, inline hint.
import { Info, Search } from 'lucide-react'
import { Input } from '@renderer/ui'
import p from './panels.module.css'

export function Helper({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <p className={p.helper}>{children}</p>
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }): React.JSX.Element {
  return (
    <Input
      className={p.search} type="search" compact value={value} onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange('') } }}
      placeholder={placeholder} aria-label={placeholder} leadingIcon={<Search size={16} />}
    />
  )
}

export function Hint({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className={p.hint} role="status"><Info size={14} strokeWidth={2} />{children}</div>
}

/** Case-insensitive match of `query` against any of `fields`. */
export function matches(query: string, ...fields: string[]): boolean {
  const q = query.trim().toLowerCase()
  return !q || fields.some((f) => f.toLowerCase().includes(q))
}
