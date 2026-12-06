import { describe, expect, it } from 'vitest'
import { parseCliAction } from '@shared/cli'

describe('parseCliAction', () => {
  it('parses capture with intent', () => {
    expect(parseCliAction(['--capture=region', '--then=copyPath'])).toEqual({ type: 'capture', mode: 'region', intent: 'copyPath' })
    expect(parseCliAction(['--capture', 'window'])).toEqual({ type: 'capture', mode: 'window', intent: 'edit' })
    expect(parseCliAction(['--capture=fullscreen'])).toEqual({ type: 'capture', mode: 'fullscreen', intent: 'copy' })
  })
  it('falls back to safe defaults for unknown values', () => {
    expect(parseCliAction(['--capture=bogus', '--then=nope'])).toEqual({ type: 'capture', mode: 'region', intent: 'edit' })
  })
  it('parses record, stop, open, edit, video', () => {
    expect(parseCliAction(['--record=fullscreen'])).toEqual({ type: 'record', mode: 'fullscreen' })
    expect(parseCliAction(['--record'])).toEqual({ type: 'record', mode: 'region' })
    expect(parseCliAction(['--stop-recording'])).toEqual({ type: 'stopRecording' })
    expect(parseCliAction(['--open=library'])).toEqual({ type: 'open', route: '/library' })
    expect(parseCliAction(['--edit=/tmp/a.png'])).toEqual({ type: 'edit', path: '/tmp/a.png' })
    expect(parseCliAction(['--video', 'C:\v.mp4'])).toEqual({ type: 'video', path: 'C:\v.mp4' })
  })
  it('returns null when there is no action', () => {
    expect(parseCliAction(['electron.exe', '.', '--hidden'])).toBeNull()
  })
})
