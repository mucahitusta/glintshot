// v1 project -> v2 composition conversion, plus validated JSON (de)serialization of compositions.
import type { VideoProject } from '../video/project'
import { clampSpeed, sourceToOutputTime } from '../video/filtergraph'
import { clipOutputSpan } from '../video/timeline'
import { constant } from './animate'
import {
  createComposition, createRegionClip, createTextClip, createVideoClip, defaultAudioSettings, defaultBackground,
  defaultCamera, defaultFrameStyle, defaultSubtitleStyle, defaultTextStyle, defaultTransform, fullRect
} from './factory'
import { newId } from './ids'
import { addAsset, addClip, setCameraKeyframe } from './ops'
import {
  EASINGS, EFFECT_KINDS, TEXT_ANIMS, TRANSITION_KINDS,
  type Animated, type AudioSettings, type Background, type Camera, type Clip, type ClipBase, type Composition,
  type Effect, type FrameStyle, type Keyframe, type Marker, type MediaAsset, type Ms, type Rect, type SubtitleStyle,
  type TextAnimation, type TextStyle, type Track, type TrackKind, type Transform, type Transition
} from './types'

/* ------------------------------------------------------------------ v1 -> v2 */

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

/**
 * Convert a v1 single-clip project: segments become back-to-back video clips, fades become dipBlack transitions,
 * texts/blurs become overlay clips at output time, zooms become camera keyframes.
 */
export function fromV1(project: VideoProject, asset: Partial<MediaAsset> = {}): Composition {
  const media: MediaAsset = {
    id: asset.id ?? newId(), kind: 'video', path: asset.path ?? project.sourcePath, name: asset.name ?? baseName(project.sourcePath),
    durationMs: asset.durationMs ?? project.durationMs, width: asset.width ?? project.width, height: asset.height ?? project.height,
    fps: asset.fps ?? project.fps, hasAudio: asset.hasAudio ?? project.hasAudio,
    ...(asset.cursorPath ? { cursorPath: asset.cursorPath } : {})
  }
  let comp = addAsset(createComposition({ name: media.name, width: project.width, height: project.height, fps: project.fps || 30 }), media)
  const videoTrack = comp.tracks.find((t) => t.kind === 'video')
  const overlay = comp.tracks.find((t) => t.kind === 'overlay')
  if (!videoTrack || !overlay) return comp

  // segments -> back-to-back clips
  const segs = project.segments.filter((s) => s.end > s.start)
  let acc = 0
  segs.forEach((s, i) => {
    const speed = clampSpeed(s.speed)
    const duration = (s.end - s.start) / speed
    const half = duration / 2
    const clip = {
      ...createVideoClip(media, acc, videoTrack.id), in: Math.max(0, s.start), speed, duration, muted: project.muted,
      transitionIn: i === 0 && project.fadeInMs > 0 ? { kind: 'dipBlack' as const, durationMs: Math.min(project.fadeInMs, half) } : null,
      transitionOut: i === segs.length - 1 && project.fadeOutMs > 0 ? { kind: 'dipBlack' as const, durationMs: Math.min(project.fadeOutMs, half) } : null
    }
    comp = addClip(comp, clip)
    acc += duration
  })

  const span = (start: Ms, end: Ms): { start: Ms; end: Ms } | null => {
    const a = sourceToOutputTime(project, start)
    const b = sourceToOutputTime(project, end)
    if (a !== null && b !== null && b > a) return { start: a, end: b }
    return clipOutputSpan(project, start, end)
  }

  for (const t of project.texts) {
    const sp = span(t.start, t.end)
    if (!sp) continue
    const style: Partial<TextStyle> = { fontSize: t.fontSize, color: t.color, background: t.background, backgroundPadding: 8, align: 'left', shadow: null, fontWeight: 600 }
    const c = createTextClip(t.text, sp.start, overlay.id, style)
    const y = t.y + (t.fontSize * (style.lineHeight ?? defaultTextStyle().lineHeight)) / 2 / 1080
    comp = addClip(comp, {
      ...c, duration: sp.end - sp.start, animIn: { kind: 'none', durationMs: 0 }, animOut: { kind: 'none', durationMs: 0 },
      transform: { ...c.transform, x: constant(t.x), y: constant(y) }
    })
  }

  for (const b of project.blurs) {
    const sp = span(b.start, b.end)
    if (!sp) continue
    comp = addClip(comp, { ...createRegionClip(b.kind, sp.start, overlay.id, b.rect, sp.end - sp.start), strength: b.strength })
  }

  for (const z of project.zooms) {
    const sp = span(z.start, z.end)
    if (!sp || z.end <= z.start) continue
    const target = Math.min(8, Math.max(1, 1 / Math.max(Math.min(1, Math.max(0.05, z.rect.width)), Math.min(1, Math.max(0.05, z.rect.height)))))
    const cx = z.rect.x + z.rect.width / 2
    const cy = z.rect.y + z.rect.height / 2
    const len = sp.end - sp.start
    const e = Math.min(Math.max(10, z.easeMs), len / 2)
    const keys: [Ms, number, number, number][] = [[sp.start, 1, 0.5, 0.5], [sp.start + e, target, cx, cy], [sp.end - e, target, cx, cy], [sp.end, 1, 0.5, 0.5]]
    for (const [t, s, x, y] of keys) {
      comp = setCameraKeyframe(comp, 'scale', t, s, 'linear')
      comp = setCameraKeyframe(comp, 'x', t, x, 'linear')
      comp = setCameraKeyframe(comp, 'y', t, y, 'linear')
    }
  }
  return comp
}

/* ------------------------------------------------------------------ validation helpers */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : def)
const str = (v: unknown, def: string): string => (typeof v === 'string' ? v : def)
const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def)
const nstr = (v: unknown, def: string | null): string | null => (typeof v === 'string' ? v : v === null ? null : def)
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def)
const objOr = (v: unknown): Obj => (isObj(v) ? v : {})

function fail(path: string, msg: string): never {
  throw new Error(`Invalid composition at ${path}: ${msg}`)
}

function reqId(o: Obj, path: string): string {
  if (typeof o.id !== 'string' || !o.id) fail(`${path}.id`, 'expected a non-empty string')
  return o.id
}

function reqNum(o: Obj, key: string, path: string): number {
  const v = o[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${path}.${key}`, 'expected a finite number')
  return v
}

function keyframe(v: unknown, path: string): Keyframe {
  if (!isObj(v)) fail(path, 'expected a keyframe object')
  return { id: str(v.id, '') || newId(), t: reqNum(v, 't', path), value: reqNum(v, 'value', path), easing: oneOf(v.easing, EASINGS, 'linear') }
}

function animated(v: unknown, def: number, path: string): Animated {
  if (typeof v === 'number' && Number.isFinite(v)) return constant(v)
  if (!isObj(v)) return constant(def)
  const kfs = Array.isArray(v.keyframes) ? v.keyframes.map((k, i) => keyframe(k, `${path}.keyframes[${i}]`)) : []
  return { value: num(v.value, def), keyframes: kfs.sort((a, b) => a.t - b.t) }
}

function transform(v: unknown, path: string): Transform {
  const o = objOr(v)
  const d = defaultTransform()
  return {
    x: animated(o.x, d.x.value, `${path}.x`), y: animated(o.y, d.y.value, `${path}.y`), scale: animated(o.scale, 1, `${path}.scale`),
    rotation: animated(o.rotation, 0, `${path}.rotation`), opacity: animated(o.opacity, 1, `${path}.opacity`)
  }
}

function rect(v: unknown, def: Rect): Rect {
  const o = objOr(v)
  return { x: num(o.x, def.x), y: num(o.y, def.y), width: num(o.width, def.width), height: num(o.height, def.height) }
}

function transition(v: unknown): Transition | null {
  if (!isObj(v) || !TRANSITION_KINDS.includes(v.kind as Transition['kind'])) return null
  return { kind: v.kind as Transition['kind'], durationMs: Math.max(0, num(v.durationMs, 500)) }
}

function effect(v: unknown, path: string): Effect {
  if (!isObj(v)) fail(path, 'expected an effect object')
  if (!EFFECT_KINDS.includes(v.kind as Effect['kind'])) fail(`${path}.kind`, `unknown effect "${String(v.kind)}"`)
  return { id: str(v.id, '') || newId(), kind: v.kind as Effect['kind'], amount: animated(v.amount, 0, `${path}.amount`), enabled: bool(v.enabled, true) }
}

function textStyle(v: unknown, def: TextStyle = defaultTextStyle()): TextStyle {
  const o = objOr(v)
  const sh = o.shadow
  return {
    fontFamily: str(o.fontFamily, def.fontFamily), fontSize: num(o.fontSize, def.fontSize), fontWeight: num(o.fontWeight, def.fontWeight),
    italic: bool(o.italic, def.italic), color: str(o.color, def.color), align: oneOf(o.align, ['left', 'center', 'right'] as const, def.align),
    lineHeight: num(o.lineHeight, def.lineHeight), letterSpacing: num(o.letterSpacing, def.letterSpacing),
    background: nstr(o.background, def.background), backgroundPadding: num(o.backgroundPadding, def.backgroundPadding),
    backgroundRadius: num(o.backgroundRadius, def.backgroundRadius), stroke: nstr(o.stroke, def.stroke),
    strokeWidth: num(o.strokeWidth, def.strokeWidth),
    shadow: sh === null ? null : isObj(sh)
      ? { color: str(sh.color, 'rgba(0,0,0,0.35)'), blur: num(sh.blur, 12), x: num(sh.x, 0), y: num(sh.y, 4) }
      : def.shadow,
    maxWidth: num(o.maxWidth, def.maxWidth)
  }
}

const textAnim = (v: unknown, def: TextAnimation): TextAnimation => {
  const o = objOr(v)
  return { kind: oneOf(o.kind, TEXT_ANIMS, def.kind), durationMs: Math.max(0, num(o.durationMs, def.durationMs)) }
}

function clip(v: unknown, trackId: string, path: string): Clip {
  if (!isObj(v)) fail(path, 'expected a clip object')
  const base: ClipBase = {
    id: reqId(v, path), trackId, start: Math.max(0, reqNum(v, 'start', path)), duration: Math.max(1, reqNum(v, 'duration', path)),
    ...(typeof v.name === 'string' ? { name: v.name } : {}),
    transform: transform(v.transform, `${path}.transform`),
    effects: Array.isArray(v.effects) ? v.effects.map((e, i) => effect(e, `${path}.effects[${i}]`)) : [],
    transitionIn: transition(v.transitionIn), transitionOut: transition(v.transitionOut)
  }
  const assetId = (): string => {
    if (typeof v.assetId !== 'string' || !v.assetId) fail(`${path}.assetId`, 'expected a non-empty string')
    return v.assetId
  }
  switch (v.type) {
    case 'video':
      return {
        ...base, type: 'video', assetId: assetId(), in: Math.max(0, num(v.in, 0)), speed: num(v.speed, 1),
        volume: animated(v.volume, 1, `${path}.volume`), muted: bool(v.muted, false), fadeInMs: num(v.fadeInMs, 0),
        fadeOutMs: num(v.fadeOutMs, 0), crop: rect(v.crop, fullRect()), cornerRadius: num(v.cornerRadius, 0)
      }
    case 'image':
      return { ...base, type: 'image', assetId: assetId(), crop: rect(v.crop, fullRect()), cornerRadius: num(v.cornerRadius, 0) }
    case 'audio':
      return {
        ...base, type: 'audio', assetId: assetId(), in: Math.max(0, num(v.in, 0)), speed: num(v.speed, 1),
        volume: animated(v.volume, 1, `${path}.volume`), muted: bool(v.muted, false), fadeInMs: num(v.fadeInMs, 0), fadeOutMs: num(v.fadeOutMs, 0)
      }
    case 'text':
      return {
        ...base, type: 'text', text: str(v.text, ''), style: textStyle(v.style), templateId: nstr(v.templateId, null),
        animIn: textAnim(v.animIn, { kind: 'fade', durationMs: 400 }), animOut: textAnim(v.animOut, { kind: 'fade', durationMs: 400 })
      }
    case 'shape':
      return {
        ...base, type: 'shape', shape: oneOf(v.shape, ['rect', 'ellipse', 'line', 'arrow'] as const, 'rect'),
        width: num(v.width, 0.3), height: num(v.height, 0.2), fill: nstr(v.fill, null), stroke: nstr(v.stroke, null),
        strokeWidth: num(v.strokeWidth, 0), radius: num(v.radius, 0)
      }
    case 'region': {
      const r = objOr(v.rect)
      return {
        ...base, type: 'region', effect: oneOf(v.effect, ['blur', 'pixelate', 'spotlight', 'magnify'] as const, 'blur'),
        rect: {
          x: animated(r.x, 0.3, `${path}.rect.x`), y: animated(r.y, 0.35, `${path}.rect.y`),
          width: animated(r.width, 0.4, `${path}.rect.width`), height: animated(r.height, 0.3, `${path}.rect.height`)
        },
        strength: num(v.strength, 50)
      }
    }
    case 'subtitle':
      return { ...base, type: 'subtitle', text: str(v.text, '') }
    default:
      return fail(`${path}.type`, `unknown clip type "${String(v.type)}"`)
  }
}

function track(v: unknown, path: string): Track {
  if (!isObj(v)) fail(path, 'expected a track object')
  const id = reqId(v, path)
  const kind = v.kind as TrackKind
  if (!['video', 'overlay', 'audio', 'subtitle'].includes(kind)) fail(`${path}.kind`, `unknown track kind "${String(v.kind)}"`)
  if (v.clips !== undefined && !Array.isArray(v.clips)) fail(`${path}.clips`, 'expected an array')
  const clips = (Array.isArray(v.clips) ? v.clips : []).map((c, i) => clip(c, id, `${path}.clips[${i}]`))
  return {
    id, kind, name: str(v.name, kind), hidden: bool(v.hidden, false), locked: bool(v.locked, false), muted: bool(v.muted, false),
    solo: bool(v.solo, false), volume: num(v.volume, 1), clips: clips.sort((a, b) => a.start - b.start)
  }
}

function asset(v: unknown, key: string): MediaAsset {
  const path = `assets.${key}`
  if (!isObj(v)) fail(path, 'expected an asset object')
  if (typeof v.path !== 'string' || !v.path) fail(`${path}.path`, 'expected a non-empty string')
  return {
    id: str(v.id, key) || key, kind: oneOf(v.kind, ['video', 'image', 'audio'] as const, 'video'), path: v.path,
    name: str(v.name, baseName(v.path)), durationMs: num(v.durationMs, 0), width: num(v.width, 0), height: num(v.height, 0),
    fps: num(v.fps, 0), hasAudio: bool(v.hasAudio, false), ...(typeof v.cursorPath === 'string' ? { cursorPath: v.cursorPath } : {})
  }
}

function background(v: unknown): Background {
  const d = defaultBackground()
  const o = objOr(v)
  const g = objOr(o.gradient)
  return {
    kind: oneOf(o.kind, ['color', 'gradient', 'image', 'blur'] as const, d.kind), color: str(o.color, d.color),
    gradient: { from: str(g.from, d.gradient.from), to: str(g.to, d.gradient.to), angle: num(g.angle, d.gradient.angle) },
    imagePath: nstr(o.imagePath, d.imagePath), blurAmount: num(o.blurAmount, d.blurAmount)
  }
}

function frame(v: unknown): FrameStyle {
  const d = defaultFrameStyle()
  const o = objOr(v)
  return { padding: num(o.padding, d.padding), cornerRadius: num(o.cornerRadius, d.cornerRadius), shadow: num(o.shadow, d.shadow), inset: bool(o.inset, d.inset) }
}

function camera(v: unknown): Camera {
  const d = defaultCamera()
  const o = objOr(v)
  return { x: animated(o.x, d.x.value, 'camera.x'), y: animated(o.y, d.y.value, 'camera.y'), scale: animated(o.scale, 1, 'camera.scale') }
}

function subtitleStyle(v: unknown): SubtitleStyle {
  const d = defaultSubtitleStyle()
  const o = objOr(v)
  return { ...textStyle(o, d), position: oneOf(o.position, ['bottom', 'top'] as const, d.position), marginY: num(o.marginY, d.marginY) }
}

function audioSettings(v: unknown): AudioSettings {
  const d = defaultAudioSettings()
  const o = objOr(v)
  const k = objOr(o.ducking)
  return {
    masterVolume: num(o.masterVolume, d.masterVolume),
    ducking: {
      enabled: bool(k.enabled, d.ducking.enabled), amountDb: num(k.amountDb, d.ducking.amountDb),
      musicTrackIds: Array.isArray(k.musicTrackIds) ? k.musicTrackIds.filter((x): x is string => typeof x === 'string') : [],
      attackMs: num(k.attackMs, d.ducking.attackMs), releaseMs: num(k.releaseMs, d.ducking.releaseMs)
    }
  }
}

function marker(v: unknown, i: number): Marker {
  if (!isObj(v)) fail(`markers[${i}]`, 'expected a marker object')
  return { id: str(v.id, '') || newId(), t: reqNum(v, 't', `markers[${i}]`), label: str(v.label, ''), color: str(v.color, '#3034FF') }
}

/* ------------------------------------------------------------------ public (de)serialization */

/** Validate parsed JSON as a v2 composition, filling defaults for missing optional fields. Throws a descriptive Error. */
export function parseComposition(json: unknown): Composition {
  if (!isObj(json)) fail('root', 'expected an object')
  if (json.version !== 2) fail('version', `expected 2, got ${JSON.stringify(json.version)}`)
  if (!Array.isArray(json.tracks)) fail('tracks', 'expected an array')
  const tracks = json.tracks.map((t, i) => track(t, `tracks[${i}]`))
  const ids = new Set<string>()
  for (const t of tracks) {
    if (ids.has(t.id)) fail('tracks', `duplicate track id "${t.id}"`)
    ids.add(t.id)
  }
  const assets: Record<string, MediaAsset> = {}
  for (const [k, a] of Object.entries(objOr(json.assets))) {
    const parsed = asset(a, k)
    assets[parsed.id] = parsed
  }
  const now = Date.now()
  const width = num(json.width, 1920)
  const height = num(json.height, 1080)
  if (width <= 0 || height <= 0) fail('width/height', 'expected positive numbers')
  return {
    version: 2, id: str(json.id, '') || newId(), name: str(json.name, 'Untitled'), width, height, fps: num(json.fps, 30) > 0 ? num(json.fps, 30) : 30,
    background: background(json.background), frame: frame(json.frame), camera: camera(json.camera), tracks, assets,
    markers: Array.isArray(json.markers) ? json.markers.map(marker).sort((a, b) => a.t - b.t) : [],
    subtitleStyle: subtitleStyle(json.subtitleStyle), audio: audioSettings(json.audio),
    createdAt: num(json.createdAt, now), updatedAt: num(json.updatedAt, now)
  }
}

/** JSON text for a composition (round-trips through parseComposition). */
export function serializeComposition(comp: Composition): string {
  return JSON.stringify(comp)
}

