import type { HotkeyAction, Settings } from './types'

export function defaultHotkeys(platform: string): Record<HotkeyAction, string> {
  const mod = platform === 'darwin' ? 'Command' : 'Control'
  return {
    captureRegionCopy: `${mod}+Shift+1`,
    captureRegionCopyPath: `${mod}+Shift+2`,
    captureRegionEdit: `${mod}+Shift+3`,
    captureRegionSave: `${mod}+Shift+4`,
    captureFullscreen: `${mod}+Shift+5`,
    captureWindow: `${mod}+Shift+6`,
    recordRegion: `${mod}+Shift+7`,
    recordFullscreen: `${mod}+Shift+8`,
    recordStop: `${mod}+Shift+9`,
    openApp: `${mod}+Shift+0`
  }
}

export function defaultSettings(saveDir: string, platform: string, language: Settings['language'] = 'en'): Settings {
  return {
    language,
    theme: 'system',
    saveDir,
    fileNameTemplate: 'Glintshot_{yyyy}-{MM}-{dd}_{HH}-{mm}-{ss}',
    imageFormat: 'png',
    imageQuality: 92,
    hotkeys: defaultHotkeys(platform),
    launchAtStartup: false,
    showNotifications: true,
    playSound: true,
    alwaysSaveToDisk: true,
    recording: {
      fps: 30, microphone: false, systemAudio: false, countdownSeconds: 3, showCursor: true, format: 'mp4', quality: 23,
      webcam: { enabled: false, deviceId: null }
    }
  }
}
