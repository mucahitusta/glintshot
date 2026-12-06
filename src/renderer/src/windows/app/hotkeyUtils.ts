// Build Electron accelerator strings from keyboard events.

const NAMED: Record<string, string> = {
  Space: 'Space', Enter: 'Return', NumpadEnter: 'Return', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', PrintScreen: 'PrintScreen',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\',Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', Backquote: '`',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec'
}

const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/

/** Map KeyboardEvent.code to an Electron accelerator key name, or null for modifiers/unsupported keys. */
export function codeToKey(code: string): string | null {
  if (MODIFIER_CODES.test(code)) return null
  let m = /^Key([A-Z])$/.exec(code)
  if (m) return m[1]
  m = /^Digit(\d)$/.exec(code)
  if (m) return m[1]
  m = /^Numpad(\d)$/.exec(code)
  if (m) return `num${m[1]}`
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code
  return NAMED[code] ?? null
}

export type RecordedKey =
  | { kind: 'cancel' }
  | { kind: 'pending' }
  | { kind: 'needModifier' }
  | { kind: 'accelerator'; accelerator: string }

export function recordKey(e: KeyboardEvent, platform: string): RecordedKey {
  const key = codeToKey(e.code)
  if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return { kind: 'cancel' }
  if (!key) return { kind: 'pending' }
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Control')
  if (e.metaKey) mods.push(platform === 'darwin' ? 'Command' : 'Super')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  const standalone = /^F\d+$/.test(key) || key === 'PrintScreen'
  if (mods.length === 0 && !standalone) return { kind: 'needModifier' }
  return { kind: 'accelerator', accelerator: [...mods, key].join('+') }
}
