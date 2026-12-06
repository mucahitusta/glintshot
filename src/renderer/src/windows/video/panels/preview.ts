// Live mini previews of the panel cards: one shared IntersectionObserver renders a card lazily when it scrolls into
// view, and one shared requestAnimationFrame loop animates the hovered/focused card(s).
import { useEffect, useRef, useState } from 'react'

/** Paints a preview: `elapsed` ms since the animation started, or null for the static frame. */
export type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number, elapsed: number | null) => void

/* ------------------------------------------------------------------ shared rAF loop */

interface Running { paint: () => void }
const running = new Set<Running>()
let raf = 0

function tick(): void {
  for (const r of running) r.paint()
  raf = running.size ? requestAnimationFrame(tick) : 0
}

function startLoop(r: Running): () => void {
  running.add(r)
  if (!raf) raf = requestAnimationFrame(tick)
  return () => { running.delete(r) }
}

/* ------------------------------------------------------------------ shared visibility observer */

const watchers = new Map<Element, (visible: boolean) => void>()
let observer: IntersectionObserver | null = null

function observe(el: Element, fn: (visible: boolean) => void): () => void {
  observer ??= new IntersectionObserver((entries) => {
    for (const e of entries) watchers.get(e.target)?.(e.isIntersecting)
  }, { rootMargin: '120px 0px' })
  watchers.set(el, fn)
  observer.observe(el)
  return () => {
    watchers.delete(el)
    observer?.unobserve(el)
  }
}

/* ------------------------------------------------------------------ hook */

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.filter = 'none'
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  return ctx
}

/**
 * Drive a preview canvas: paints the static frame once it is visible (and again when `paint` changes), and animates
 * while `animate` is true. Returns the ref to attach to the canvas.
 */
export function useLivePreview(paint: Painter, animate: boolean): React.RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    return el ? observe(el, setVisible) : undefined
  }, [])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !visible) return
    const draw = (elapsed: number | null): void => {
      const ctx = context(canvas)
      if (ctx) paint(ctx, canvas.width, canvas.height, elapsed)
    }
    if (!animate) { draw(null); return }
    const t0 = performance.now()
    const stop = startLoop({ paint: () => draw(performance.now() - t0) })
    return () => { stop(); draw(null) }
  }, [paint, animate, visible])

  return ref
}

/** Hover/focus flag for a card: spread the returned handlers on it. */
export function useHot(): [boolean, { onPointerEnter: () => void; onPointerLeave: () => void; onFocus: () => void; onBlur: () => void }] {
  const [hot, setHot] = useState(false)
  const [handlers] = useState(() => ({
    onPointerEnter: () => setHot(true), onPointerLeave: () => setHot(false), onFocus: () => setHot(true), onBlur: () => setHot(false)
  }))
  return [hot, handlers]
}
