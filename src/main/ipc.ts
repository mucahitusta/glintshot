import { BrowserWindow, ipcMain } from 'electron'
import type { EventChannel, EventMap, InvokeArgs, InvokeChannel, InvokeResult } from '../shared/ipc'

/** Register a typed handler for an invoke channel. The sender's BrowserWindow is passed as `this`-free first arg. */
export function handle<C extends InvokeChannel>(
  channel: C,
  fn: (win: BrowserWindow | null, ...args: InvokeArgs<C>) => InvokeResult<C> | Promise<InvokeResult<C>>
): void {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, (event, ...args) => fn(BrowserWindow.fromWebContents(event.sender), ...(args as InvokeArgs<C>)))
}

export function send<C extends EventChannel>(win: BrowserWindow | null | undefined, channel: C, payload: EventMap[C]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

export function broadcast<C extends EventChannel>(channel: C, payload: EventMap[C]): void {
  for (const win of BrowserWindow.getAllWindows()) send(win, channel, payload)
}
