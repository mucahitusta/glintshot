// Font families offered for text and subtitles: ones present on Windows, macOS and Linux or falling back gracefully
// (Inter is bundled with the app; the others map to metric-compatible fonts where missing).
export interface FontOption { value: string; label: string }

export const FONTS: readonly FontOption[] = [
  { value: 'Inter', label: 'Inter' },
  { value: 'system-ui', label: 'System UI' },
  { value: 'Segoe UI', label: 'Segoe UI' },
  { value: 'Arial', label: 'Arial' },
  { value: 'Verdana', label: 'Verdana' },
  { value: 'Trebuchet MS', label: 'Trebuchet MS' },
  { value: 'Georgia', label: 'Georgia' },
  { value: 'Times New Roman', label: 'Times New Roman' },
  { value: 'Courier New', label: 'Courier New' },
  { value: 'Impact', label: 'Impact' },
  { value: 'Comic Sans MS', label: 'Comic Sans MS' }
]

/** The font options, plus the current value when it is not one of them (e.g. from a template). */
export function fontOptions(current: string): (FontOption & { style: React.CSSProperties })[] {
  const list = FONTS.some((f) => f.value === current) ? FONTS : [{ value: current, label: current }, ...FONTS]
  return list.map((f) => ({ ...f, style: { fontFamily: f.value } }))
}

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800, 900] as const
