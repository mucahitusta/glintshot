// Text templates: ready-made, animated title/lower-third/callout groups built from text and shape clips.
import { constant } from './animate'
import { createShapeClip, createTextClip } from './factory'
import { addClip, addTrack, fitsOnTrack, nextTrack } from './ops'
import { clipEnd } from './timing'
import {
  BRAND_ACCENT, canPlace,
  type Clip, type Composition, type Ms, type ShapeClip, type ShapeKind, type TextAnimation, type TextClip, type TextStyle
} from './types'

export type TemplateCategory = 'title' | 'lowerThird' | 'callout' | 'social' | 'caption'

export interface TextTemplate {
  id: string
  /** i18n key */
  nameKey: string
  category: TemplateCategory
  /** Clips bottom -> top, all on `trackId` (use applyTemplate to stack them on overlay tracks). */
  build(start: Ms, trackId: string, text?: string): Clip[]
}

const WHITE = '#FFFFFF'
const INK = '#111216'
const SOFT = 'rgba(255,255,255,0.78)'
const SHADOW = { color: 'rgba(0,0,0,0.35)', blur: 16, x: 0, y: 4 }

const anim = (kind: TextAnimation['kind'], durationMs: Ms): TextAnimation => ({ kind, durationMs })

interface TextOpts { x: number; y: number; duration: Ms; style: Partial<TextStyle>; animIn: TextAnimation; animOut: TextAnimation; delay?: Ms }

function text(templateId: string, value: string, start: Ms, trackId: string, o: TextOpts): TextClip {
  const c = createTextClip(value, start + (o.delay ?? 0), trackId, { fontFamily: 'Inter', ...o.style })
  return {
    ...c, duration: o.duration - (o.delay ?? 0), templateId, animIn: o.animIn, animOut: o.animOut,
    transform: { ...c.transform, x: constant(o.x), y: constant(o.y) }
  }
}

interface ShapeOpts { x: number; y: number; width: number; height: number; duration: Ms; fill?: string | null; stroke?: string | null; strokeWidth?: number; radius?: number }

function shape(kind: ShapeKind, start: Ms, trackId: string, o: ShapeOpts): ShapeClip {
  const c = createShapeClip(kind, start, trackId, {
    width: o.width, height: o.height, fill: o.fill, stroke: o.stroke, strokeWidth: o.strokeWidth, radius: o.radius, duration: o.duration
  })
  return {
    ...c, transform: { ...c.transform, x: constant(o.x), y: constant(o.y) },
    transitionIn: { kind: 'crossfade', durationMs: 300 }, transitionOut: { kind: 'crossfade', durationMs: 300 }
  }
}

export const TEXT_TEMPLATES: readonly TextTemplate[] = [
  {
    id: 'bigTitle', nameKey: 'templates.bigTitle', category: 'title',
    build: (s, tr, t) => [text('bigTitle', t ?? 'Big Title', s, tr, {
      x: 0.5, y: 0.5, duration: 4000, style: { fontSize: 128, fontWeight: 800, letterSpacing: -2, shadow: SHADOW },
      animIn: anim('scaleIn', 600), animOut: anim('fade', 400)
    })]
  },
  {
    id: 'titleSubtitle', nameKey: 'templates.titleSubtitle', category: 'title',
    build: (s, tr, t) => [
      text('titleSubtitle', t ?? 'Your Title Here', s, tr, {
        x: 0.5, y: 0.46, duration: 4500, style: { fontSize: 96, fontWeight: 800, shadow: SHADOW },
        animIn: anim('slideUp', 600), animOut: anim('fade', 400)
      }),
      text('titleSubtitle', 'A short supporting line', s, tr, {
        x: 0.5, y: 0.57, duration: 4500, delay: 200, style: { fontSize: 40, fontWeight: 500, color: SOFT, shadow: SHADOW },
        animIn: anim('slideUp', 600), animOut: anim('fade', 400)
      })
    ]
  },
  {
    id: 'minimalTitle', nameKey: 'templates.minimalTitle', category: 'title',
    build: (s, tr, t) => [text('minimalTitle', t ?? 'Minimal', s, tr, {
      x: 0.5, y: 0.5, duration: 3500, style: { fontSize: 64, fontWeight: 500, letterSpacing: 2, shadow: null },
      animIn: anim('fade', 600), animOut: anim('fade', 600)
    })]
  },
  {
    id: 'cinematicTitle', nameKey: 'templates.cinematicTitle', category: 'title',
    build: (s, tr, t) => [text('cinematicTitle', (t ?? 'Cinematic').toUpperCase(), s, tr, {
      x: 0.5, y: 0.5, duration: 5000, style: { fontSize: 84, fontWeight: 300, letterSpacing: 28, shadow: SHADOW },
      animIn: anim('blurIn', 1200), animOut: anim('fade', 900)
    })]
  },
  {
    id: 'lowerThird', nameKey: 'templates.lowerThird', category: 'lowerThird',
    build: (s, tr, t) => [
      shape('rect', s, tr, { x: 0.075, y: 0.83, width: 0.006, height: 0.1, duration: 5000, fill: BRAND_ACCENT, radius: 3 }),
      text('lowerThird', t ?? 'Jane Doe', s, tr, {
        x: 0.09, y: 0.807, duration: 5000, style: { fontSize: 48, fontWeight: 700, align: 'left', shadow: SHADOW },
        animIn: anim('slideRight', 500), animOut: anim('fade', 400)
      }),
      text('lowerThird', 'Product Designer', s, tr, {
        x: 0.09, y: 0.857, duration: 5000, delay: 150, style: { fontSize: 32, fontWeight: 500, color: SOFT, align: 'left', shadow: SHADOW },
        animIn: anim('slideRight', 500), animOut: anim('fade', 400)
      })
    ]
  },
  {
    id: 'lowerThirdBoxed', nameKey: 'templates.lowerThirdBoxed', category: 'lowerThird',
    build: (s, tr, t) => [
      shape('rect', s, tr, { x: 0.21, y: 0.84, width: 0.3, height: 0.1, duration: 5000, fill: INK, radius: 14 }),
      shape('rect', s, tr, { x: 0.068, y: 0.84, width: 0.008, height: 0.06, duration: 5000, fill: BRAND_ACCENT, radius: 4 }),
      text('lowerThirdBoxed', t ?? 'Jane Doe · Designer', s, tr, {
        x: 0.085, y: 0.84, duration: 5000, style: { fontSize: 40, fontWeight: 600, align: 'left', shadow: null, maxWidth: 0.26 },
        animIn: anim('wipe', 600), animOut: anim('fade', 300)
      })
    ]
  },
  {
    id: 'calloutArrow', nameKey: 'templates.calloutArrow', category: 'callout',
    build: (s, tr, t) => [
      shape('arrow', s, tr, { x: 0.56, y: 0.42, width: 0.1, height: -0.1, duration: 4000, stroke: BRAND_ACCENT, strokeWidth: 8 }),
      text('calloutArrow', t ?? 'Click here', s, tr, {
        x: 0.5, y: 0.52, duration: 4000, delay: 150,
        style: { fontSize: 40, fontWeight: 700, background: BRAND_ACCENT, backgroundPadding: 16, backgroundRadius: 12, shadow: null },
        animIn: anim('pop', 450), animOut: anim('fade', 300)
      })
    ]
  },
  {
    id: 'tag', nameKey: 'templates.tag', category: 'callout',
    build: (s, tr, t) => [text('tag', t ?? 'NEW', s, tr, {
      x: 0.5, y: 0.5, duration: 3000,
      style: { fontSize: 34, fontWeight: 700, letterSpacing: 3, background: BRAND_ACCENT, backgroundPadding: 14, backgroundRadius: 999, shadow: null },
      animIn: anim('pop', 400), animOut: anim('scaleIn', 300)
    })]
  },
  {
    id: 'quote', nameKey: 'templates.quote', category: 'social',
    build: (s, tr, t) => [
      text('quote', `“${t ?? 'Simplicity is the ultimate sophistication.'}”`, s, tr, {
        x: 0.5, y: 0.47, duration: 6000, style: { fontSize: 60, fontWeight: 500, italic: true, maxWidth: 0.7, lineHeight: 1.3, shadow: SHADOW },
        animIn: anim('fade', 800), animOut: anim('fade', 600)
      }),
      shape('rect', s + 300, tr, { x: 0.5, y: 0.62, width: 0.06, height: 0.006, duration: 5700, fill: BRAND_ACCENT, radius: 3 })
    ]
  },
  {
    id: 'chapterCard', nameKey: 'templates.chapterCard', category: 'title',
    build: (s, tr, t) => [
      shape('rect', s, tr, { x: 0.5, y: 0.5, width: 1, height: 1, duration: 3500, fill: INK, radius: 0 }),
      text('chapterCard', 'CHAPTER 1', s, tr, {
        x: 0.5, y: 0.43, duration: 3500, delay: 150, style: { fontSize: 30, fontWeight: 700, letterSpacing: 8, color: BRAND_ACCENT, shadow: null },
        animIn: anim('fade', 500), animOut: anim('fade', 300)
      }),
      text('chapterCard', t ?? 'Getting Started', s, tr, {
        x: 0.5, y: 0.52, duration: 3500, delay: 300, style: { fontSize: 88, fontWeight: 800, shadow: null },
        animIn: anim('slideUp', 600), animOut: anim('fade', 300)
      })
    ]
  },
  {
    id: 'endCard', nameKey: 'templates.endCard', category: 'social',
    build: (s, tr, t) => [
      text('endCard', t ?? 'Thanks for watching', s, tr, {
        x: 0.5, y: 0.42, duration: 6000, style: { fontSize: 80, fontWeight: 800, shadow: SHADOW },
        animIn: anim('slideUp', 600), animOut: anim('fade', 500)
      }),
      shape('rect', s + 400, tr, { x: 0.5, y: 0.56, width: 0.18, height: 0.085, duration: 5600, fill: BRAND_ACCENT, radius: 999 }),
      text('endCard', 'Subscribe', s, tr, {
        x: 0.5, y: 0.56, duration: 6000, delay: 400, style: { fontSize: 40, fontWeight: 700, shadow: null },
        animIn: anim('pop', 500), animOut: anim('fade', 400)
      })
    ]
  },
  {
    id: 'stepBadge', nameKey: 'templates.stepBadge', category: 'callout',
    build: (s, tr, t) => [
      shape('ellipse', s, tr, { x: 0.1, y: 0.15, width: 0.05, height: 0.0889, duration: 4000, fill: BRAND_ACCENT }),
      text('stepBadge', t ?? '1', s, tr, {
        x: 0.1, y: 0.15, duration: 4000, style: { fontSize: 52, fontWeight: 800, shadow: null },
        animIn: anim('pop', 450), animOut: anim('fade', 300)
      })
    ]
  },
  {
    id: 'countdown', nameKey: 'templates.countdown', category: 'social',
    build: (s, tr, t) => {
      const from = Math.max(1, Math.min(10, Math.round(Number(t ?? '3')) || 3))
      return Array.from({ length: from }, (_, i) => text('countdown', String(from - i), s + i * 1000, tr, {
        x: 0.5, y: 0.5, duration: 1000, style: { fontSize: 320, fontWeight: 800, shadow: SHADOW },
        animIn: anim('pop', 350), animOut: anim('fade', 250)
      }))
    }
  },
  {
    id: 'captionBar', nameKey: 'templates.captionBar', category: 'caption',
    build: (s, tr, t) => [
      shape('rect', s, tr, { x: 0.5, y: 0.9, width: 1, height: 0.12, duration: 5000, fill: 'rgba(17,18,22,0.82)', radius: 0 }),
      text('captionBar', t ?? 'Your caption goes here', s, tr, {
        x: 0.5, y: 0.9, duration: 5000, style: { fontSize: 40, fontWeight: 600, shadow: null, maxWidth: 0.9 },
        animIn: anim('fade', 300), animOut: anim('fade', 300)
      })
    ]
  },
  {
    id: 'highlightBox', nameKey: 'templates.highlightBox', category: 'callout',
    build: (s, tr) => [{
      ...shape('rect', s, tr, { x: 0.5, y: 0.5, width: 0.3, height: 0.2, duration: 3000, fill: null, stroke: BRAND_ACCENT, strokeWidth: 6, radius: 12 }),
      transitionIn: { kind: 'zoomOut', durationMs: 350 }
    }]
  },
  {
    id: 'socialHandle', nameKey: 'templates.socialHandle', category: 'social',
    build: (s, tr, t) => [text('socialHandle', t ?? '@glintshot', s, tr, {
      x: 0.5, y: 0.88, duration: 4000,
      style: { fontSize: 40, fontWeight: 700, color: INK, background: WHITE, backgroundPadding: 14, backgroundRadius: 12, shadow: SHADOW },
      animIn: anim('slideUp', 500), animOut: anim('slideDown', 400)
    })]
  }
]

/** Look up a template by id. */
export const findTemplate = (id: string): TextTemplate | undefined => TEXT_TEMPLATES.find((t) => t.id === id)

const overlaps = (a: Clip, b: Clip): boolean => a.start < clipEnd(b) && b.start < clipEnd(a)

/**
 * Build a template and stack its clips on overlay tracks starting at `trackId` (each clip goes above the template
 * clips it overlaps in time; new overlay tracks are created when needed).
 */
export function applyTemplate(comp: Composition, templateId: string, start: Ms, trackId: string, text?: string): Composition {
  const tpl = findTemplate(templateId)
  const base = comp.tracks.find((t) => t.id === trackId) ?? comp.tracks.find((t) => t.kind === 'overlay')
  if (!tpl || !base) return comp
  let out = comp
  const placed: { clip: Clip; trackId: string }[] = []
  for (const raw of tpl.build(start, base.id, text)) {
    const floor = placed
      .filter((p) => overlaps(p.clip, raw))
      .reduce((m, p) => Math.max(m, out.tracks.findIndex((t) => t.id === p.trackId) + 1), out.tracks.findIndex((t) => t.id === base.id))
    let target = out.tracks.find((t, i) => i >= floor && !t.locked && canPlace(t.kind, raw.type) && fitsOnTrack(t, { ...raw, trackId: t.id }))
    if (!target) {
      target = nextTrack(out, 'overlay')
      out = addTrack(out, target, floor)
    }
    const clip = { ...raw, trackId: target.id }
    out = addClip(out, clip)
    placed.push({ clip, trackId: target.id })
  }
  return out
}
