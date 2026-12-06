import { describe, expect, it } from 'vitest'
import {
  addAnnotation, applyProps, arrowPolygon, bringForward, bringToFront, canRedo, canUndo, capsFor, clampRectToImage, commit, contrastColor,
  createDocument, createHistory, duplicateAnnotations, effectiveBounds, fitZoom, idsInRect, makeArrow, makeBlur, makeRect, makeStep,
  nextStepNumber, normalizeAnnotation, normalizeRect, rectFromPoints, redo, removeAnnotations, renumberSteps, sendBackward, sendToBack,
  setCrop, snapAngle, toCropSpace, translateAnnotations, undo, updateAnnotation, type EditorDocument
} from '@shared/editor'

const doc0 = (): EditorDocument => createDocument(1000, 800)
const ids = (d: EditorDocument): string[] => d.annotations.map((a) => a.id)
let n = 0
const gen = (): string => `id${++n}`

describe('rect normalization', () => {
  it('flips negative width / height', () => {
    expect(normalizeRect({ x: 100, y: 100, width: -40, height: -10 })).toEqual({ x: 60, y: 90, width: 40, height: 10 })
    expect(normalizeRect({ x: 5, y: 5, width: 10, height: 10 })).toEqual({ x: 5, y: 5, width: 10, height: 10 })
  })
  it('builds rects from drag points, optionally square', () => {
    expect(rectFromPoints({ x: 50, y: 50 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, width: 40, height: 30 })
    expect(rectFromPoints({ x: 50, y: 50 }, { x: 10, y: 45 }, { square: true })).toEqual({ x: 10, y: 10, width: 40, height: 40 })
  })
  it('normalizes annotations with negative size', () => {
    const r = { ...makeRect({ x: 0, y: 0, width: 10, height: 10 }), x: 50, y: 50, width: -20, height: -30 }
    const out = normalizeAnnotation(r)
    expect(out).toMatchObject({ x: 30, y: 20, width: 20, height: 30 })
  })
  it('factories normalize their input rect', () => {
    expect(makeBlur({ x: 20, y: 20, width: -10, height: -10 })).toMatchObject({ x: 10, y: 10, width: 10, height: 10 })
  })
})

describe('snapAngle', () => {
  it('snaps to multiples of 45 degrees keeping length', () => {
    const p = snapAngle({ x: 0, y: 0 }, { x: 100, y: 10 })
    expect(p.x).toBeCloseTo(Math.hypot(100, 10), 5)
    expect(p.y).toBeCloseTo(0, 5)
    const d = snapAngle({ x: 0, y: 0 }, { x: 50, y: 60 })
    expect(d.x).toBeCloseTo(d.y, 5)
  })
})

describe('history', () => {
  it('undoes and redoes', () => {
    let h = createHistory(doc0())
    h = commit(h, addAnnotation(h.present, makeRect({ x: 0, y: 0, width: 10, height: 10 }, undefined, 'a')))
    h = commit(h, addAnnotation(h.present, makeRect({ x: 0, y: 0, width: 10, height: 10 }, undefined, 'b')))
    expect(ids(h.present)).toEqual(['a', 'b'])
    h = undo(h)
    expect(ids(h.present)).toEqual(['a'])
    h = undo(h)
    expect(ids(h.present)).toEqual([])
    expect(canUndo(h)).toBe(false)
    expect(undo(h)).toBe(h)
    h = redo(h)
    h = redo(h)
    expect(ids(h.present)).toEqual(['a', 'b'])
    expect(canRedo(h)).toBe(false)
  })

  it('truncates the redo branch on a new commit', () => {
    let h = createHistory(doc0())
    h = commit(h, addAnnotation(h.present, makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, 'a')))
    h = commit(h, addAnnotation(h.present, makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, 'b')))
    h = undo(h)
    expect(canRedo(h)).toBe(true)
    h = commit(h, addAnnotation(h.present, makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, 'c')))
    expect(canRedo(h)).toBe(false)
    expect(ids(h.present)).toEqual(['a', 'c'])
    h = undo(h)
    expect(ids(h.present)).toEqual(['a'])
  })

  it('ignores identical documents', () => {
    const h = createHistory(doc0())
    expect(commit(h, h.present)).toBe(h)
  })

  it('coalesces repeated edits with the same key inside the window', () => {
    let h = createHistory(addAnnotation(doc0(), makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, 'a')))
    const move = (dx: number, now: number): void => {
      h = commit(h, translateAnnotations(h.present, ['a'], dx, 0), { coalesceKey: 'nudge', now })
    }
    move(1, 1000)
    move(1, 1100)
    move(1, 1200)
    expect(h.past.length).toBe(1)
    expect(h.present.annotations[0]).toMatchObject({ x: 3 })
    h = undo(h)
    expect(h.present.annotations[0]).toMatchObject({ x: 0 })
  })

  it('does not coalesce across keys or after the window elapses', () => {
    let h = createHistory(addAnnotation(doc0(), makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, 'a')))
    h = commit(h, translateAnnotations(h.present, ['a'], 1, 0), { coalesceKey: 'k1', now: 0 })
    h = commit(h, translateAnnotations(h.present, ['a'], 1, 0), { coalesceKey: 'k2', now: 10 })
    h = commit(h, translateAnnotations(h.present, ['a'], 1, 0), { coalesceKey: 'k2', now: 5000 })
    expect(h.past.length).toBe(3)
  })

  it('does not coalesce into a state that has a redo branch', () => {
    let h = createHistory(addAnnotation(doc0(), makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, 'a')))
    h = commit(h, translateAnnotations(h.present, ['a'], 1, 0), { coalesceKey: 'k', now: 0 })
    h = commit(h, translateAnnotations(h.present, ['a'], 1, 0), { coalesceKey: 'k', now: 10 })
    h = undo(h)
    h = commit(h, translateAnnotations(h.present, ['a'], 5, 0), { coalesceKey: 'k', now: 20 })
    expect(canRedo(h)).toBe(false)
    expect(h.present.annotations[0]).toMatchObject({ x: 5 })
  })
})

describe('step numbering', () => {
  it('starts at 1 and increments', () => {
    let d = doc0()
    d = addAnnotation(d, makeStep(d, 10, 10, undefined, 's1'))
    d = addAnnotation(d, makeStep(d, 20, 20, undefined, 's2'))
    d = addAnnotation(d, makeStep(d, 30, 30, undefined, 's3'))
    expect(d.annotations.map((a) => (a.type === 'step' ? a.number : 0))).toEqual([1, 2, 3])
    expect(nextStepNumber(d)).toBe(4)
  })
  it('fills gaps after deletions and can renumber', () => {
    let d = doc0()
    for (let i = 0; i < 4; i++) d = addAnnotation(d, makeStep(d, i, i, undefined, `s${i + 1}`))
    d = removeAnnotations(d, ['s2'])
    expect(nextStepNumber(d)).toBe(2)
    d = removeAnnotations(d, ['s4'])
    expect(nextStepNumber(d)).toBe(2)
    d = renumberSteps(d)
    expect(d.annotations.map((a) => (a.type === 'step' ? a.number : 0))).toEqual([1, 2])
    expect(nextStepNumber(d)).toBe(3)
  })
  it('ignores non-step annotations', () => {
    const d = addAnnotation(doc0(), makeRect({ x: 0, y: 0, width: 5, height: 5 }))
    expect(nextStepNumber(d)).toBe(1)
  })
})

describe('z-order', () => {
  const base = (): EditorDocument => {
    let d = doc0()
    for (const id of ['a', 'b', 'c', 'd']) d = addAnnotation(d, makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, id))
    return d
  }
  it('brings forward / sends backward by one step', () => {
    expect(ids(bringForward(base(), ['b']))).toEqual(['a', 'c', 'b', 'd'])
    expect(ids(sendBackward(base(), ['c']))).toEqual(['a', 'c', 'b', 'd'])
  })
  it('is a no-op at the extremes', () => {
    const d = base()
    expect(bringForward(d, ['d'])).toBe(d)
    expect(sendBackward(d, ['a'])).toBe(d)
    expect(bringToFront(d, ['d'])).toBe(d)
    expect(sendToBack(d, ['a'])).toBe(d)
  })
  it('handles multi-selection and front/back', () => {
    expect(ids(bringForward(base(), ['a', 'b']))).toEqual(['c', 'a', 'b', 'd'])
    expect(ids(bringToFront(base(), ['a', 'c']))).toEqual(['b', 'd', 'a', 'c'])
    expect(ids(sendToBack(base(), ['b', 'd']))).toEqual(['b', 'd', 'a', 'c'])
  })
})

describe('duplicate', () => {
  it('offsets copies, keeps originals and selects new ids', () => {
    let d = addAnnotation(doc0(), makeRect({ x: 10, y: 20, width: 30, height: 40 }, undefined, 'r'))
    d = addAnnotation(d, makeArrow([0, 0, 50, 50], undefined, 'ar'))
    const out = duplicateAnnotations(d, ['r', 'ar'], 16, gen)
    expect(out.doc.annotations).toHaveLength(4)
    expect(out.ids).toHaveLength(2)
    const [r2, a2] = out.ids.map((id) => out.doc.annotations.find((x) => x.id === id)!)
    expect(r2).toMatchObject({ type: 'rect', x: 26, y: 36 })
    expect(a2).toMatchObject({ type: 'arrow', points: [16, 16, 66, 66] })
    expect(out.doc.annotations[0]).toMatchObject({ x: 10, y: 20 })
  })
  it('gives duplicated steps fresh numbers', () => {
    let d = doc0()
    d = addAnnotation(d, makeStep(d, 5, 5, undefined, 's1'))
    d = addAnnotation(d, makeStep(d, 5, 5, undefined, 's2'))
    const out = duplicateAnnotations(d, ['s1'], 16, gen)
    const copy = out.doc.annotations.find((a) => a.id === out.ids[0])
    expect(copy).toMatchObject({ type: 'step', number: 3 })
  })
  it('returns the same document when nothing matches', () => {
    const d = doc0()
    expect(duplicateAnnotations(d, ['nope']).doc).toBe(d)
  })
})

describe('crop', () => {
  it('clamps to the image and rounds', () => {
    expect(clampRectToImage({ x: -10, y: 20.4, width: 2000, height: 100.6 }, 1000, 800)).toEqual({ x: 0, y: 20, width: 1000, height: 101 })
    expect(clampRectToImage({ x: 990, y: 790, width: 100, height: 100 }, 1000, 800)).toEqual({ x: 900, y: 700, width: 100, height: 100 })
    expect(clampRectToImage({ x: 10, y: 10, width: 1, height: 1 }, 1000, 800)).toMatchObject({ width: 8, height: 8 })
  })
  it('sets, replaces and clears the crop', () => {
    let d = setCrop(doc0(), { x: 100, y: 50, width: 400, height: 300 })
    expect(d.crop).toEqual({ x: 100, y: 50, width: 400, height: 300 })
    expect(effectiveBounds(d)).toEqual(d.crop)
    expect(setCrop(d, { x: 100, y: 50, width: 400, height: 300 })).toBe(d)
    d = setCrop(d, { x: 0, y: 0, width: 1000, height: 800 })
    expect(d.crop).toBeUndefined()
    expect(effectiveBounds(d)).toEqual({ x: 0, y: 0, width: 1000, height: 800 })
    expect(setCrop(doc0(), null)).toEqual(doc0())
  })
  it('maps points into crop space', () => {
    const d = setCrop(doc0(), { x: 100, y: 50, width: 400, height: 300 })
    expect(toCropSpace({ x: 150, y: 90 }, d)).toEqual({ x: 50, y: 40 })
  })
  it('crop is undoable', () => {
    let h = createHistory(doc0())
    h = commit(h, setCrop(h.present, { x: 10, y: 10, width: 100, height: 100 }))
    expect(h.present.crop).toBeDefined()
    h = undo(h)
    expect(h.present.crop).toBeUndefined()
  })
})

describe('props and misc', () => {
  it('applies only the properties an annotation supports', () => {
    const r = makeRect({ x: 0, y: 0, width: 5, height: 5 })
    expect(applyProps(r, { color: '#000000', strength: 99 })).toMatchObject({ color: '#000000' })
    expect('strength' in applyProps(r, { strength: 99 })).toBe(false)
    expect(applyProps(r, { color: r.color })).toBe(r)
    expect(capsFor('blur').strength).toBe(true)
    expect(capsFor('arrow').head).toBe(true)
  })
  it('updateAnnotation returns the same doc for no-ops', () => {
    const d = addAnnotation(doc0(), makeRect({ x: 0, y: 0, width: 5, height: 5 }, undefined, 'a'))
    expect(updateAnnotation(d, 'a', (a) => a)).toBe(d)
  })
  it('selects by marquee', () => {
    let d = addAnnotation(doc0(), makeRect({ x: 0, y: 0, width: 10, height: 10 }, undefined, 'in'))
    d = addAnnotation(d, makeRect({ x: 500, y: 500, width: 10, height: 10 }, undefined, 'out'))
    expect(idsInRect(d, { x: -5, y: -5, width: 30, height: 30 })).toEqual(['in'])
    expect(idsInRect(d, { x: 30, y: 30, width: -40, height: -40 })).toEqual(['in'])
  })
  it('computes arrow polygons and fit zoom', () => {
    const poly = arrowPolygon(0, 0, 100, 0, 4)!
    expect(poly).toHaveLength(14)
    expect(poly[6]).toBe(100)
    expect(arrowPolygon(0, 0, 0, 0, 4)).toBeNull()
    expect(fitZoom({ width: 400, height: 300 }, { width: 2000, height: 2000 })).toBe(1)
    expect(fitZoom({ width: 4000, height: 2000 }, { width: 1048, height: 1000 }, 24)).toBeCloseTo(1000 / 4000, 5)
  })
  it('picks readable text colours', () => {
    expect(contrastColor('#ffffff')).toBe('#111827')
    expect(contrastColor('#111827')).toBe('#ffffff')
  })
})
