// Typed access to the preload bridge.
import type { EventChannel, EventMap, InvokeArgs, InvokeChannel, InvokeResult } from '@shared/ipc'

export function invoke<C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>> {
  return window.glint.invoke(channel, ...args) as Promise<InvokeResult<C>>
}

export function on<C extends EventChannel>(channel: C, listener: (payload: EventMap[C]) => void): () => void {
  return window.glint.on(channel, listener as (p: unknown) => void)
}

export const platform = (): NodeJS.Platform => window.glint.platform as NodeJS.Platform
