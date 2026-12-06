<p align="center">
  <img src="build/icon.png" width="96" height="96" alt="Glintshot logo">
</p>

<h1 align="center">Glintshot</h1>

<p align="center">
  Screenshots, annotation, screen recording and a built-in video editor.<br>
  Free and open source for Windows, macOS and Linux.
</p>

<p align="center">
  <a href="https://github.com/mucahitusta/glintshot/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/mucahitusta/glintshot?color=3034ff"></a>
  <a href="https://github.com/mucahitusta/glintshot/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/mucahitusta/glintshot/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-3034ff"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-121926">
</p>

<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe</a></p>

<p align="center">
  <img src="docs/screenshots/home.png" alt="Glintshot home screen" width="860">
</p>

## Features

**Capture**
- Region, window and full-screen capture on every monitor, with mixed DPI scaling and negative monitor coordinates
- Frozen-screen overlay with a pixel magnifier, color readout, live size label, resize handles and arrow-key nudging
- Global hotkeys for each workflow: capture and copy, capture and copy the file path, capture and edit, capture and save
- Customizable file names (`{yyyy}-{MM}-{dd}`, `{time}`, `{mode}`, …), PNG/JPG/WebP output, quality control

**Annotate**
- Rectangle, ellipse, arrow, line, pen, highlighter, text, numbered steps, spotlight
- Real **blur** and **pixelate** that redact pixels, not just a translucent box
- Non-destructive crop, undo and redo, zoom and pan, multi-select, duplicate, z-order
- Copy to clipboard, save, or save as PNG/JPG/WebP

**Record**
- Record a region or a full screen to **MP4** or **GIF**
- Microphone and system audio (system audio on Windows), countdown, pause/resume
- Floating control pill and region frame, both kept out of the recording on Windows and macOS

**Edit video**
- Multi-track timeline: video, image, text, shape, audio/music and subtitle tracks, with filmstrips and waveforms
- Cut, split, trim, ripple delete, copy/paste, snapping, markers, undo/redo, per-clip speed (0.25×–4×) and crop
- **Keyframe animation** for position, scale, rotation, opacity, volume and effect amounts, with easing curves
- 14 **transitions** (crossfade, dip, slide, wipe, zoom, …) and 10 **effects** (blur, color, vignette, …), plus blur/pixelate regions
- **Text templates** (titles, lower thirds, captions, call-outs) with in/out animations
- **Audio mixing**: clip and track volume, mute/solo, fades, background music with automatic **ducking** under speech
- **Subtitles**: write cues by hand, import/export SRT and VTT, or generate them automatically with an on-device speech model (Whisper; downloaded once, then works offline)
- **Screen-recording polish**: auto-zoom that follows the recorded cursor, gradient/image backgrounds, padding, rounded corners and shadow, optional webcam track
- Project files (`.glint`) with autosave and recovery; the preview matches the export (MP4, WebM, GIF)

**Everywhere**
- 16 languages: English, Türkçe, Deutsch, Français, Español, Português (Brasil), Italiano, Русский, 简体中文, 日本語, 한국어, العربية, हिन्दी, Polski, Nederlands, Bahasa Indonesia
- Light and dark themes, a library of everything you captured, and a tray icon
- Launch at startup (the Windows installer offers a "Start Glintshot when Windows starts" option), notifications

## Screenshots

| Annotation editor | Video editor |
|---|---|
| <img src="docs/screenshots/editor.png" alt="Annotation editor"> | <img src="docs/screenshots/video.png" alt="Video editor"> |

<p align="center"><img src="docs/screenshots/settings.png" alt="Settings: rebindable global hotkeys" width="720"></p>

## Download

Get the installer for your platform from the [latest release](https://github.com/mucahitusta/glintshot/releases/latest):

| Platform | Files |
|---|---|
| Windows 10/11 | `Glintshot-x.y.z-x64-setup.exe` (installer) or the portable `.exe` |
| macOS 12+ | `.dmg` (Apple Silicon and Intel) |
| Linux | `.AppImage`, `.deb`, `.rpm` |

> The builds are not code-signed yet. On Windows, SmartScreen may ask you to confirm ("More info → Run anyway"). On macOS, right-click the app and choose **Open** the first time.

## Default hotkeys

On macOS, use <kbd>⌘</kbd> instead of <kbd>Ctrl</kbd>. Every hotkey can be changed or disabled in **Settings → Hotkeys**.

| Action | Hotkey |
|---|---|
| Capture region and copy | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>1</kbd> |
| Capture region and copy the file path | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>2</kbd> |
| Capture region and edit | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>3</kbd> |
| Capture region and save | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>4</kbd> |
| Capture full screen | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>5</kbd> |
| Capture window | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>6</kbd> |
| Record region | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>7</kbd> |
| Record full screen | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>8</kbd> |
| Stop recording | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>9</kbd> |
| Open Glintshot | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>0</kbd> |

In the capture overlay: <kbd>Enter</kbd> confirms, <kbd>Esc</kbd> cancels, arrow keys nudge the selection (<kbd>Shift</kbd> for 10 px), double-click confirms, and right-click clears the selection.

## Platform notes

- **macOS**: Glintshot asks for **Screen Recording** permission (System Settings → Privacy & Security). The microphone is used only when you turn it on for a recording.
- **Linux (X11)** works out of the box.
- **Linux (Wayland)**: capture and recording go through the desktop portal, so your desktop may show its own picker. Global hotkeys depend on your compositor; if one doesn't fire, bind your desktop's shortcut to `glintshot` or use the tray menu. System audio recording is not available on Linux.

## Build from source

Requirements: Node.js 22+ and pnpm 9+.

```bash
git clone https://github.com/mucahitusta/glintshot.git
cd glintshot
pnpm install
pnpm dev          # run in development mode
pnpm test         # unit + ffmpeg integration tests
pnpm dist:win     # or dist:mac / dist:linux → installers in dist/
```

Other scripts: `pnpm typecheck`, `pnpm lint`, `pnpm build`.

## Tech

Electron · React · TypeScript · Konva (annotation canvas) · ffmpeg (recording transcode and video export) · i18next · Zustand · Vitest.

```
src/main       Electron main process: capture, hotkeys, tray, recorder, video export, library, settings
src/preload    Typed, allow-listed IPC bridge
src/renderer   UI: app shell, capture overlay, annotation editor, recorder HUD, video editor
src/shared     Pure logic shared by both sides (types, IPC contract, editor model, ffmpeg filter graph, timeline)
tests          Vitest suites
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Translations are plain JSON in `src/renderer/src/i18n/locales/<lang>/`, and corrections from native speakers are very welcome.

## License

[MIT](LICENSE) © Glintshot contributors
