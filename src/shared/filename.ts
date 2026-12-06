// Filename template rendering. Pure, tested in tests/filename.test.ts.

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')

export interface TemplateContext { date: Date; mode?: string; counter?: number }

/** Characters not allowed in file names on Windows/macOS/Linux. */
// eslint-disable-next-line no-control-regex
const ILLEGAL =/[<>:"/\\|?*\u0000-\u001f]/g

export function renderFileName(template: string, ctx: TemplateContext): string {
  const d = ctx.date
  const map: Record<string, string> = {
    app: 'Glintshot',
    yyyy: String(d.getFullYear()),
    MM: pad(d.getMonth() + 1),
    dd: pad(d.getDate()),
    HH: pad(d.getHours()),
    mm: pad(d.getMinutes()),
    ss: pad(d.getSeconds()),
    ms: pad(d.getMilliseconds(), 3),
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`,
    mode: ctx.mode ?? 'capture',
    counter: pad(ctx.counter ?? 1, 3)
  }
  const out = template
    .replace(/\{(\w+)\}/g, (whole, key: string) => (key in map ? map[key] : whole))
    .replace(ILLEGAL, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
  return out.length > 0 ? out.slice(0, 200) : `Glintshot_${map.date}_${map.time}`
}
