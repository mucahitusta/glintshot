import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppWindow, Check, Circle, Copy, Mic, Pencil, Save, Volume2, X } from 'lucide-react'
import type { CaptureIntent, OverlaySession, Rect, WindowSourceInfo } from '@shared/types'
import { invoke, on } from '@renderer/lib/api'
import { useSettings } from '@renderer/lib/settingsStore'
import { useThemeAndLanguage } from '@renderer/lib/useThemeAndLanguage'
import styles from './Overlay.module.css'

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const HANDLES: { id: Handle; x: number; y: number; cursor: string }[] = [
  { id: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { id: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
  { id: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { id: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
  { id: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
  { id: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
  { id: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { id: 'w', x: 0, y: 0.5, cursor: 'ew-resize' }
]

const MIN_DRAG = 3
const ZOOM = 8
const CELLS = 15
const LOUPE = ZOOM * CELLS

interface Drag {
  kind: 'new' | 'move' | 'resize'
  handle?: Handle
  startX: number
  startY: number
  start: Rect
  moved: boolean
}

interface Pointer { x: number; y: number; hex: string }

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

function insideRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
}

/** Same session: keep what the update does not carry (the pull and the pushes may arrive in any order). */
function mergeSession(cur: OverlaySession | null, next: OverlaySession): OverlaySession {
  if (!cur || cur.sessionId !== next.sessionId) return next
  return { ...next, screenshotDataUrl: next.screenshotDataUrl ?? cur.screenshotDataUrl, windows: next.windows ?? cur.windows }
}

/**
 * The window is pre-warmed and reused: main pushes each new session ('overlay:session', also used for updates such as
 * the frozen image arriving after the overlay is shown) and resets it when the capture ends ('overlay:reset').
 * The session view is keyed by session id, so every new session starts from a fully fresh state.
 */
export default function Overlay(): React.JSX.Element {
  useThemeAndLanguage()
  const [session, setSession] = useState<OverlaySession | null>(null)

  // Transparent page so live (record) overlays show the desktop.
  useEffect(() => {
    const root = document.documentElement
    root.style.background = 'transparent'
    document.body.style.cssText = 'margin:0;background:transparent;overflow:hidden'
  }, [])

  useEffect(() => {
    let cancelled = false
    const apply = (next: OverlaySession): void => setSession((cur) => mergeSession(cur, next))
    const offSession = on('overlay:session', apply)
    const offReset = on('overlay:reset', (id) => setSession((cur) => (cur && cur.sessionId !== id ? cur : null)))
    void invoke('overlay:getSession').then((s) => { if (!cancelled && s) apply(s) }).catch(() => undefined)
    return () => { cancelled = true; offSession(); offReset() }
  }, [])

  if (!session) return <div className={styles.root} />
  return <SessionView key={session.sessionId} session={session} />
}

function SessionView({ session }: { session: OverlaySession }): React.JSX.Element {
  const { t } = useTranslation('capture')
  const { settings, update } = useSettings()

  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [sel, setSel] = useState<Rect | null>(null)
  const [dragging, setDragging] = useState(false)
  const [pointer, setPointer] = useState<Pointer | null>(null)
  const [overToolbar, setOverToolbar] = useState(false)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tbSize, setTbSize] = useState({ w: 380, h: 46 })

  const dragRef = useRef<Drag | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const sampleRef = useRef<CanvasRenderingContext2D | null>(null)
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const loupeRef = useRef<HTMLCanvasElement | null>(null)
  const finishedRef = useRef(false)

  useEffect(() => {
    const onResize = (): void => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // After the next frame; the timer covers a hidden window that does not produce frames.
  const signalReady = useCallback((id: string) => {
    let sent = false
    const fire = (): void => {
      if (sent) return
      sent = true
      void invoke('overlay:ready', id).catch(() => undefined)
    }
    requestAnimationFrame(fire)
    setTimeout(fire, 100)
  }, [])

  // Overlays without a frozen image (live, or show-first before the image arrives) are ready once the session is known.
  useEffect(() => {
    if (!session.screenshotDataUrl) signalReady(session.sessionId)
  }, [session, signalReady])

  const onImageLoad = useCallback(async (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget
    try { await img.decode() } catch { /* already decoded */ }
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (ctx) {
      ctx.drawImage(img, 0, 0)
      sampleRef.current = ctx
      sampleCanvasRef.current = canvas
    }
    signalReady(session.sessionId)
  }, [session, signalReady])

  const scale = useCallback((): { x: number; y: number } => {
    const img = imgRef.current
    if (img && img.naturalWidth > 0) return { x: img.naturalWidth / vp.w, y: img.naturalHeight / vp.h }
    const sf = session.display.scaleFactor || window.devicePixelRatio
    return { x: sf, y: sf }
  }, [vp, session])

  const sampleHex = useCallback((x: number, y: number): string => {
    const ctx = sampleRef.current
    const canvas = sampleCanvasRef.current
    if (!ctx || !canvas) return ''
    const s = scale()
    const px = clamp(Math.floor(x * s.x), 0, canvas.width - 1)
    const py = clamp(Math.floor(y * s.y), 0, canvas.height - 1)
    const d = ctx.getImageData(px, py, 1, 1).data
    return `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`
  }, [scale])

  const finish = useCallback((intent?: CaptureIntent, windowSourceId?: string) => {
    if (finishedRef.current) return
    const rect = windowSourceId ? { x: 0, y: 0, width: vp.w, height: vp.h } : sel
    if (!rect) return
    finishedRef.current = true
    setBusy(true)
    void invoke('overlay:finish', {
      sessionId: session.sessionId,
      displayId: session.display.id,
      rect,
      windowSourceId,
      intent
    }).catch(() => { finishedRef.current = false; setBusy(false) })
  }, [session, sel, vp])

  const cancel = useCallback(() => {
    void invoke('overlay:cancel', session.sessionId).catch(() => undefined)
  }, [session])

  // Loupe drawing
  useEffect(() => {
    const canvas = loupeRef.current
    const src = sampleCanvasRef.current
    if (!canvas || !src || !pointer) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const s = scale()
    const cx = clamp(Math.floor(pointer.x * s.x), 0, src.width - 1)
    const cy = clamp(Math.floor(pointer.y * s.y), 0, src.height - 1)
    const half = (CELLS - 1) / 2
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, LOUPE, LOUPE)
    ctx.drawImage(src, cx - half, cy - half, CELLS, CELLS, 0, 0, LOUPE, LOUPE)
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 1; i < CELLS; i++) {
      ctx.moveTo(i * ZOOM + 0.5, 0); ctx.lineTo(i * ZOOM + 0.5, LOUPE)
      ctx.moveTo(0, i * ZOOM + 0.5); ctx.lineTo(LOUPE, i * ZOOM + 0.5)
    }
    ctx.stroke()
    const c = half * ZOOM
    ctx.lineWidth = 2
    ctx.strokeStyle = '#000'
    ctx.strokeRect(c - 1, c - 1, ZOOM + 2, ZOOM + 2)
    ctx.lineWidth = 1
    ctx.strokeStyle = '#fff'
    ctx.strokeRect(c + 0.5, c + 0.5, ZOOM - 1, ZOOM - 1)
  }, [pointer, scale])

  // Keyboard: Enter confirms, arrows nudge. (Esc is handled in the main process.)
  useEffect(() => {
    if (session.mode === 'window') return
    const onKey = (e: KeyboardEvent): void => {
      if (busy) return
      if (e.key === 'Enter') {
        if (sel) { e.preventDefault(); finish() }
        return
      }
      const d = e.shiftKey ? 10 : 1
      const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0
      const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0
      if (!sel || (dx === 0 && dy === 0)) return
      e.preventDefault()
      setSel({
        ...sel,
        x: clamp(sel.x + dx, 0, vp.w - sel.width),
        y: clamp(sel.y + dy, 0, vp.h - sel.height)
      })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [session, sel, busy, finish, vp])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || busy) return
    const x = Math.round(e.clientX)
    const y = Math.round(e.clientY)
    const handle = (e.target as HTMLElement).dataset.handle as Handle | undefined
    let kind: Drag['kind'] = 'new'
    if (sel && handle) kind = 'resize'
    else if (sel && insideRect(sel, x, y)) kind = 'move'
    dragRef.current = { kind, handle, startX: x, startY: y, start: sel ?? { x, y, width: 0, height: 0 }, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
    setTouched(true)
    setDragging(true)
    if (kind === 'new') setSel(null)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const x = clamp(Math.round(e.clientX), 0, vp.w)
    const y = clamp(Math.round(e.clientY), 0, vp.h)
    setPointer({ x, y, hex: sampleHex(x, y) })
    const d = dragRef.current
    if (!d) return
    const dx = x - d.startX
    const dy = y - d.startY
    if (!d.moved && Math.hypot(dx, dy) < MIN_DRAG) return
    d.moved = true
    if (d.kind === 'new') {
      setSel({ x: Math.min(d.startX, x), y: Math.min(d.startY, y), width: Math.abs(x - d.startX), height: Math.abs(y - d.startY) })
    } else if (d.kind === 'move') {
      setSel({
        ...d.start,
        x: clamp(d.start.x + dx, 0, vp.w - d.start.width),
        y: clamp(d.start.y + dy, 0, vp.h - d.start.height)
      })
    } else if (d.handle) {
      let l = d.start.x
      let top = d.start.y
      let r = d.start.x + d.start.width
      let b = d.start.y + d.start.height
      if (d.handle.includes('w')) l = clamp(l + dx, 0, vp.w)
      if (d.handle.includes('e')) r = clamp(r + dx, 0, vp.w)
      if (d.handle.includes('n')) top = clamp(top + dy, 0, vp.h)
      if (d.handle.includes('s')) b = clamp(b + dy, 0, vp.h)
      setSel({ x: Math.min(l, r), y: Math.min(top, b), width: Math.abs(r - l), height: Math.abs(b - top) })
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    const d = dragRef.current
    dragRef.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (!d) return
    if (d.kind === 'new') {
      if (!d.moved) {
        // A plain click selects the whole display.
        setSel({ x: 0, y: 0, width: vp.w, height: vp.h })
      } else {
        setSel((cur) => (cur && cur.width >= 4 && cur.height >= 4 ? cur : null))
      }
    }
  }

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (sel && insideRect(sel, e.clientX, e.clientY)) finish()
  }

  const onContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault()
    if (sel) setSel(null)
    else cancel()
  }

  const setRecording = (key: 'microphone' | 'systemAudio'): void => {
    if (!settings) return
    void update({ recording: { ...settings.recording, [key]: !settings.recording[key] } })
  }

  const isRecord = session.intent === 'record'
  const rootStyle: React.CSSProperties = { cursor: busy ? 'default' : undefined }

  if (session.mode === 'window') {
    return (
      <div className={styles.root} style={rootStyle}>
        {session.screenshotDataUrl && (
          <img ref={imgRef} className={styles.shot} src={session.screenshotDataUrl} alt="" draggable={false} onLoad={onImageLoad} />
        )}
        <WindowPicker windows={session.windows ?? NO_WINDOWS} loading={session.windows === undefined} disabled={busy} onPick={(id) => finish(undefined, id)} />
      </div>
    )
  }

  const s = scale()
  const showSel = sel !== null && sel.width > 0 && sel.height > 0
  const committed = showSel && !dragging
  const rtl = document.documentElement.dir === 'rtl'

  let toolbarPos: { left: number; top: number } | null = null
  if (committed && sel) {
    const gap = 10
    let top = sel.y + sel.height + gap
    if (top + tbSize.h > vp.h - 8) top = sel.y - tbSize.h - gap
    if (top < 8) top = clamp(sel.y + sel.height - tbSize.h - gap, 8, vp.h - tbSize.h - 8)
    const left = rtl ? sel.x : sel.x + sel.width - tbSize.w
    toolbarPos = { left: clamp(left, 8, Math.max(8, vp.w - tbSize.w - 8)), top }
  }

  let loupePos: { left: number; top: number } | null = null
  if (pointer && session.screenshotDataUrl && !overToolbar && !busy) {
    const off = 22
    const h = LOUPE + 36
    loupePos = {
      left: pointer.x + off + LOUPE > vp.w ? pointer.x - off - LOUPE : pointer.x + off,
      top: pointer.y + off + h > vp.h ? pointer.y - off - h : pointer.y + off
    }
  }

  const readoutText = sel ? `${Math.round(sel.width * s.x)} × ${Math.round(sel.height * s.y)}` : ''

  return (
    <div
      className={styles.root}
      style={rootStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      {session.screenshotDataUrl && (
        <img ref={imgRef} className={styles.shot} src={session.screenshotDataUrl} alt="" draggable={false} onLoad={onImageLoad} />
      )}
      {!showSel && <div className={styles.dim} />}
      {showSel && sel && (
        <>
          {/* Four panels dim everything outside the selection (a huge box-shadow spread is not reliable on every GPU). */}
          <div className={styles.dim} style={{ inset: 'auto', left: 0, top: 0, width: '100%', height: sel.y }} />
          <div className={styles.dim} style={{ inset: 'auto', left: 0, top: sel.y + sel.height, width: '100%', bottom: 0 }} />
          <div className={styles.dim} style={{ inset: 'auto', left: 0, top: sel.y, width: sel.x, height: sel.height }} />
          <div className={styles.dim} style={{ inset: 'auto', left: sel.x + sel.width, right: 0, top: sel.y, height: sel.height }} />
        </>
      )}
      {showSel && sel && (
        <div
          className={`${styles.selection} ${committed ? styles.selectionMove : ''}`}
          style={{ left: sel.x, top: sel.y, width: sel.width, height: sel.height }}
          role="img"
          aria-label={t('overlay.selection')}
        >
          {committed &&
            HANDLES.map((h) => (
              <div
                key={h.id}
                className={styles.handle}
                data-handle={h.id}
                style={{ left: `${h.x * 100}%`, top: `${h.y * 100}%`, cursor: h.cursor }}
              />
            ))}
        </div>
      )}
      {showSel && sel && (
        <div className={styles.readout} style={{ left: sel.x, top: sel.y >= 28 ? sel.y - 26 : sel.y + 6 }}>
          {readoutText}
        </div>
      )}

      <div className={`${styles.hint} ${touched || showSel ? styles.hintHidden : ''}`}>
        <div className={styles.hintTitle}>{t(isRecord ? 'overlay.hintRecord' : 'overlay.hintRegion')}</div>
        <div className={styles.hintSub}>{t('overlay.hintEsc')}</div>
      </div>

      {toolbarPos && (
        <div
          ref={(el) => {
            if (el && (el.offsetWidth !== tbSize.w || el.offsetHeight !== tbSize.h)) setTbSize({ w: el.offsetWidth, h: el.offsetHeight })
          }}
          className={styles.toolbar}
          style={toolbarPos}
          role="toolbar"
          aria-label={t('overlay.toolbar')}
          data-toolbar
          onPointerDown={(e) => e.stopPropagation()}
          onPointerEnter={() => setOverToolbar(true)}
          onPointerLeave={() => setOverToolbar(false)}
          onDoubleClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation() }}
        >
          {isRecord ? (
            <>
              <button
                type="button"
                className={`${styles.btn} ${styles.toggle}`}
                aria-pressed={settings?.recording.microphone ?? false}
                title={t('actions.microphone')}
                onClick={() => setRecording('microphone')}
              >
                <Mic size={16} strokeWidth={1.75} />
                {t('actions.microphone')}
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.toggle}`}
                aria-pressed={settings?.recording.systemAudio ?? false}
                title={t('actions.systemAudio')}
                onClick={() => setRecording('systemAudio')}
              >
                <Volume2 size={16} strokeWidth={1.75} />
                {t('actions.systemAudio')}
              </button>
              <span className={styles.sep} />
              <button type="button" className={`${styles.btn} ${styles.primary}`} onClick={() => finish()} title={`${t('actions.startRecording')} (Enter)`}>
                <Circle size={14} strokeWidth={1.75} fill="currentColor" />
                {t('actions.startRecording')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className={`${styles.btn} ${styles.primary}`} onClick={() => finish()} title={`${t('actions.confirm')} (Enter)`}>
                <Check size={16} strokeWidth={1.75} />
                {t('actions.confirm')}
              </button>
              <span className={styles.sep} />
              <button type="button" className={styles.btn} onClick={() => finish('copy')} title={t('actions.copy')}>
                <Copy size={16} strokeWidth={1.75} />
                {t('actions.copy')}
              </button>
              <button type="button" className={styles.btn} onClick={() => finish('save')} title={t('actions.save')}>
                <Save size={16} strokeWidth={1.75} />
                {t('actions.save')}
              </button>
              <button type="button" className={styles.btn} onClick={() => finish('edit')} title={t('actions.edit')}>
                <Pencil size={16} strokeWidth={1.75} />
                {t('actions.edit')}
              </button>
            </>
          )}
          <span className={styles.sep} />
          <button type="button" className={styles.btn} onClick={cancel} title={`${t('actions.cancel')} (Esc)`} aria-label={t('actions.cancel')}>
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
      )}

      {loupePos && pointer && (
        <div className={styles.loupe} style={loupePos} aria-label={t('overlay.pickColor')}>
          <canvas ref={loupeRef} className={styles.loupeCanvas} width={LOUPE} height={LOUPE} />
          <div className={styles.loupeLabel}>
            <span className={styles.swatch} style={{ background: pointer.hex || 'transparent' }} />
            {pointer.hex}
          </div>
        </div>
      )}
    </div>
  )
}

/** `windows` is undefined while the list is still loading (show-first flow). */
const NO_WINDOWS: WindowSourceInfo[] = []

function WindowPicker({ windows, loading, disabled, onPick }: {
  windows: WindowSourceInfo[]
  loading?: boolean
  disabled: boolean
  onPick: (id: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('capture')
  const [active, setActive] = useState(0)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    cardRefs.current[active]?.focus({ preventScroll: false })
  }, [active, windows.length])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (disabled || windows.length === 0) return
      const grid = gridRef.current
      const cols = grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length) : 1
      const last = windows.length - 1
      let next: number
      if (e.key === 'ArrowRight') next = active + 1
      else if (e.key === 'ArrowLeft') next = active - 1
      else if (e.key === 'ArrowDown') next = active + cols
      else if (e.key === 'ArrowUp') next = active - cols
      else if (e.key === 'Home') next = 0
      else if (e.key === 'End') next = last
      else if (e.key === 'Enter') {
        e.preventDefault()
        onPick(windows[active].id)
        return
      } else return
      e.preventDefault()
      setActive(clamp(next, 0, last))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, windows, disabled, onPick])

  return (
    <div className={styles.picker} onContextMenu={(e) => e.preventDefault()}>
      <div className={styles.pickerTitle}>{t('overlay.hintWindow')}</div>
      <div className={styles.pickerSub}>{t('overlay.hintWindowKeys')}</div>
      {loading ? null : windows.length === 0 ? (
        <div className={styles.empty}>{t('overlay.noWindows')}</div>
      ) : (
        <div ref={gridRef} className={styles.grid} role="listbox">
          {windows.map((w, i) => (
            <button
              key={w.id}
              ref={(el) => { cardRefs.current[i] = el }}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`${styles.card} ${i === active ? styles.cardActive : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => { if (!disabled) onPick(w.id) }}
            >
              <span className={styles.thumb}>
                <img src={w.thumbnailDataUrl} alt="" draggable={false} />
              </span>
              <span className={styles.cardMeta}>
                {w.appIconDataUrl ? (
                  <img className={styles.appIcon} src={w.appIconDataUrl} alt="" draggable={false} />
                ) : (
                  <AppWindow size={18} strokeWidth={1.75} />
                )}
                <span className={styles.cardName}>{w.name || t('overlay.untitledWindow')}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
