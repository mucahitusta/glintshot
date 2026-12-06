// Id generation without crypto: time + counter + random suffix (unique within and across sessions in practice).

let counter = 0

/** A short unique id such as `k3x9a2b-1f-8kq2zt`. */
export function newId(): string {
  counter = (counter + 1) % 0x7fffffff
  return `${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
