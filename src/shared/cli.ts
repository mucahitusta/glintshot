// Command-line actions, e.g. for binding desktop shortcuts on Wayland:
//   glintshot --capture=region --then=copy
//   glintshot --record=fullscreen | --stop-recording
//   glintshot --open=/library | --edit=/path/image.png | --video=/path/clip.mp4
import type { CaptureIntent, CaptureMode } from './types'

export type CliAction =
  | { type: 'capture'; mode: CaptureMode; intent: CaptureIntent }
  | { type: 'record'; mode: 'region' | 'fullscreen' }
  | { type: 'stopRecording' }
  | { type: 'open'; route: string }
  | { type: 'edit'; path: string }
  | { type: 'video'; path: string }

const MODES: CaptureMode[] = ['region', 'window', 'fullscreen']
const INTENTS: CaptureIntent[] = ['copy', 'copyPath', 'edit', 'save']

function option(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`
  const inline = argv.find((a) => a.startsWith(prefix))
  if (inline !== undefined) return inline.slice(prefix.length)
  const i = argv.indexOf(`--${name}`)
  if (i >= 0) {
    const next = argv[i + 1]
    return next !== undefined && !next.startsWith('--') ? next : ''
  }
  return undefined
}

/** Parse the first recognised action from argv. Unknown values are ignored (returns null). */
export function parseCliAction(argv: readonly string[]): CliAction | null {
  const capture = option(argv, 'capture')
  if (capture !== undefined) {
    const mode = (MODES as string[]).includes(capture) ? (capture as CaptureMode) : 'region'
    const then = option(argv, 'then')
    const intent = then && (INTENTS as string[]).includes(then) ? (then as CaptureIntent) : mode === 'fullscreen' ? 'copy' : 'edit'
    return { type: 'capture', mode, intent }
  }
  const record = option(argv, 'record')
  if (record !== undefined) return { type: 'record', mode: record === 'fullscreen' ? 'fullscreen' : 'region' }
  if (argv.includes('--stop-recording')) return { type: 'stopRecording' }
  const edit = option(argv, 'edit')
  if (edit) return { type: 'edit', path: edit }
  const video = option(argv, 'video')
  if (video !== undefined) return { type: 'video', path: video }
  const open = option(argv, 'open')
  if (open !== undefined) return { type: 'open', route: open.startsWith('/') ? open : `/${open}` }
  return null
}
