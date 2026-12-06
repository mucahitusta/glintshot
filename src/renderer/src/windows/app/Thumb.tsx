import { useEffect, useRef, useState } from 'react'
import { Film, Image as ImageIcon } from 'lucide-react'
import type { LibraryItem } from '@shared/types'
import { invoke } from '../../lib/api'
import { Skeleton } from '../../ui'
import { formatDuration } from './format'

const cache = new Map<string, string | null>()

/** Lazily loads a library thumbnail when scrolled into view. */
export default function Thumb({ item }: { item: LibraryItem }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const key = `${item.id}:${item.bytes}`
  const [src, setSrc] = useState<string | null | undefined>(cache.get(key))

  useEffect(() => {
    if (cache.has(key)) { setSrc(cache.get(key)); return }
    const el = ref.current
    if (!el) return
    let cancelled = false
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      io.disconnect()
      invoke('library:thumbnail', item.id)
        .then((d) => { cache.set(key, d); if (!cancelled) setSrc(d) })
        .catch(() => { if (!cancelled) setSrc(null) })
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => { cancelled = true; io.disconnect() }
  }, [key, item.id])

  return (
    <div className="thumb" ref={ref}>
      {src ? <img src={src} alt="" draggable={false} />
        : src === undefined ? <Skeleton width="100%" height="100%" style={{ borderRadius: 0 }} />
          : item.kind === 'video' ? <Film size={28} strokeWidth={1.5} /> : <ImageIcon size={28} strokeWidth={1.5} />}
      {item.kind === 'video' && item.durationMs !== undefined && <span className="thumb__dur">{formatDuration(item.durationMs)}</span>}
    </div>
  )
}
