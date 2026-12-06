import { describe, expect, it } from 'vitest'
import { buildTranscodeArgs, computeCrop, formatElapsed, hudPosition, videoBitrate } from '@shared/recording'

const fhd = { width: 1920, height: 1080, scaleFactor: 1 }

describe('computeCrop', () => {
  it('returns the full even-sized frame without a region', () => {
    expect(computeCrop(undefined, fhd, { width: 1920, height: 1080 })).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(computeCrop(undefined, fhd, { width: 1921, height: 1081 })).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
  })

  it('scales DIP regions by the display scale factor', () => {
    const d = { width: 1280, height: 720, scaleFactor: 1.5 }
    expect(computeCrop({ x: 100, y: 50, width: 400, height: 300 }, d, { width: 1920, height: 1080 })).toEqual({ x: 150, y: 74, width: 600, height: 450 })
    const hidpi = { width: 1440, height: 900, scaleFactor: 2 }
    expect(computeCrop({ x: 10, y: 10, width: 200, height: 100 }, hidpi, { width: 2880, height: 1800 })).toEqual({ x: 20, y: 20, width: 400, height: 200 })
  })

  it('uses the actual stream ratio when the capture is downscaled', () => {
    const d = { width: 1440, height: 900, scaleFactor: 2 }
    expect(computeCrop({ x: 200, y: 100, width: 400, height: 200 }, d, { width: 1440, height: 900 })).toEqual({ x: 200, y: 100, width: 400, height: 200 })
  })

  it('falls back to DIP x scale when the stream size is unknown', () => {
    expect(computeCrop({ x: 10, y: 10, width: 100, height: 100 }, { width: 800, height: 600, scaleFactor: 2 })).toEqual({ x: 20, y: 20, width: 200, height: 200 })
  })

  it('rounds odd values to even numbers', () => {
    const c = computeCrop({ x: 11, y: 13, width: 101, height: 77 }, fhd, { width: 1920, height: 1080 })
    for (const v of Object.values(c)) expect(v % 2).toBe(0)
    expect(c.x).toBe(10)
    expect(c.width).toBe(102)
  })

  it('clamps out-of-bounds regions into the frame', () => {
    const c = computeCrop({ x: 1800, y: 1000, width: 500, height: 500 }, fhd, { width: 1920, height: 1080 })
    expect(c.x + c.width).toBeLessThanOrEqual(1920)
    expect(c.y + c.height).toBeLessThanOrEqual(1080)
    const neg = computeCrop({ x: -50, y: -20, width: 200, height: 200 }, fhd, { width: 1920, height: 1080 })
    expect(neg.x).toBe(0)
    expect(neg.y).toBe(0)
  })

  it('never produces a box smaller than 2x2 inside the frame', () => {
    const c = computeCrop({ x: 5000, y: 5000, width: 1, height: 1 }, fhd, { width: 1920, height: 1080 })
    expect(c.width).toBeGreaterThanOrEqual(2)
    expect(c.height).toBeGreaterThanOrEqual(2)
    expect(c.x + c.width).toBeLessThanOrEqual(1920)
    expect(c.y + c.height).toBeLessThanOrEqual(1080)
  })
})

describe('buildTranscodeArgs', () => {
  const base = { input: 'in.webm', output: 'out', crop: { x: 10, y: 20, width: 640, height: 360 }, fps: 30, quality: 23, hasAudio: true }

  it('builds an mp4 command with audio', () => {
    const a = buildTranscodeArgs({ ...base, format: 'mp4', output: 'out.mp4' })
    expect(a).toContain('libx264')
    expect(a[a.indexOf('-vf') + 1]).toBe('crop=640:360:10:20,fps=30')
    expect(a[a.indexOf('-crf') + 1]).toBe('23')
    expect(a).toContain('+faststart')
    expect(a[a.indexOf('-c:a') + 1]).toBe('aac')
    expect(a[a.indexOf('-b:a') + 1]).toBe('160k')
    expect(a.at(-1)).toBe('out.mp4')
  })

  it('drops audio flags for silent input', () => {
    const a = buildTranscodeArgs({ ...base, format: 'mp4', hasAudio: false })
    expect(a).toContain('-an')
    expect(a).not.toContain('aac')
  })

  it('clamps crf', () => {
    expect(buildTranscodeArgs({ ...base, format: 'mp4', quality: 99 })).toContain('51')
  })

  it('builds a palette based gif capped at 15 fps and 1280 px', () => {
    const a = buildTranscodeArgs({ ...base, format: 'gif', fps: 60, output: 'out.gif' })
    const vf = a[a.indexOf('-vf') + 1]
    expect(vf).toContain('fps=15')
    expect(vf).toContain(String.raw`min(1280\,iw)`)
    expect(vf).toContain('lanczos')
    expect(vf).toContain('palettegen')
    expect(vf).toContain('paletteuse')
    expect(a).toContain('-an')
    expect(a).not.toContain('libx264')
  })

  it('keeps lower gif frame rates', () => {
    const a = buildTranscodeArgs({ ...base, format: 'gif', fps: 10 })
    expect(a[a.indexOf('-vf') + 1]).toContain('fps=10')
  })
})

describe('videoBitrate', () => {
  it('is 12 Mbps at 1080p and scales with pixel count within limits', () => {
    expect(videoBitrate(1920, 1080)).toBe(12_000_000)
    expect(videoBitrate(3840, 2160)).toBe(40_000_000)
    expect(videoBitrate(320, 240)).toBe(4_000_000)
  })
})

describe('hudPosition', () => {
  const bounds = { x: 1920, y: 0, width: 1920, height: 1080 }
  it('centres at the bottom of the display', () => {
    expect(hudPosition(bounds)).toEqual({ x: 1920 + 810, y: 1080 - 52 - 40 })
  })
  it('moves to the top when the region covers the bottom centre', () => {
    const p = hudPosition(bounds, { x: 0, y: 0, width: 1920, height: 1080 })
    expect(p.y).toBeLessThan(100)
  })
  it('stays at the bottom for a region elsewhere', () => {
    expect(hudPosition(bounds, { x: 0, y: 0, width: 400, height: 300 }).y).toBe(1080 - 52 - 40)
  })
})

describe('formatElapsed', () => {
  it('formats mm:ss and h:mm:ss', () => {
    expect(formatElapsed(0)).toBe('00:00')
    expect(formatElapsed(65_900)).toBe('01:05')
    expect(formatElapsed(3_725_000)).toBe('1:02:05')
  })
})
