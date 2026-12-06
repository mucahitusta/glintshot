# Contributing to Glintshot

Thanks for helping! Bug reports, fixes, translations and features are all welcome.

## Getting started

```bash
pnpm install
pnpm dev
```

Before opening a pull request, make sure these pass:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Project layout

| Path | What lives there |
|---|---|
| `src/main/` | Electron main process: capture, hotkeys, tray, recorder, video export, library, settings |
| `src/preload/` | The IPC bridge. Only channels listed in `src/shared/ipc.ts` are allowed |
| `src/renderer/src/windows/` | One folder per window: `app`, `overlay`, `editor`, `recorder`, `video` |
| `src/renderer/src/ui/` | Shared UI kit (buttons, inputs, dialogs, toasts…) |
| `src/shared/` | Pure, tested logic used by both processes |
| `tests/` | Vitest suites |

### IPC

All renderer → main calls are typed in `src/shared/ipc.ts` (`InvokeMap`, `EventMap`). To add a channel, add it to the map **and** to `INVOKE_CHANNELS` / `EVENT_CHANNELS`, register it in main with `handle()` from `src/main/ipc.ts`, and call it from the renderer with `invoke()` from `src/renderer/src/lib/api.ts`.

### Translations

UI strings live in `src/renderer/src/i18n/locales/<lang>/<namespace>.json`. English (`en`) is the source of truth.

- Never hard-code user-visible text. Add a key to `en` and to every other language.
- Keep `{{placeholders}}` unchanged.
- Use the [CLDR plural categories](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html) of each language (`_one`, `_few`, `_many`, `_other`, …).
- `tests/i18n.test.ts` fails if a language is missing a key or a placeholder.

To add a language, add its code to `LANGUAGES` in `src/shared/types.ts`, its native name to `LANGUAGE_NAMES` in `src/renderer/src/i18n/index.ts`, and a full set of JSON files.

### Style

- TypeScript strict, no `any` unless unavoidable.
- UI follows the design tokens in `src/renderer/src/styles/tokens.css`. Use logical CSS properties (`margin-inline-start`, not `margin-left`) so right-to-left languages work.
- Keep pure logic in `src/shared/` and cover it with tests.

## Commit messages

Short imperative subject line (`Add pixelate tool to video editor`), with an optional body explaining why.

## Releasing

Push a tag like `v1.2.0`. The `Release` workflow builds Windows, macOS and Linux packages and attaches them to a draft GitHub release.
