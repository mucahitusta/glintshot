import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FolderOpen, Info, RotateCcw, X } from 'lucide-react'
import { LANGUAGES, type HotkeyAction, type Settings as SettingsType } from '@shared/types'
import { defaultHotkeys } from '@shared/defaults'
import { renderFileName } from '@shared/filename'
import { normalizeWebcam } from '@shared/recording'
import { invoke, platform } from '../../lib/api'
import { LANGUAGE_NAMES } from '../../i18n'
import { Button, Card, IconButton, Input, Kbd, SegmentedControl, Select, Slider, Toggle, toast, useSettings } from '../../ui'
import { AboutSection } from './About'
import { recordKey } from './hotkeyUtils'

const SECTIONS = ['general', 'capture', 'recording', 'hotkeys', 'language', 'about'] as const
type Section = (typeof SECTIONS)[number]

const HOTKEY_ACTIONS: HotkeyAction[] = [
  'captureRegionCopy', 'captureRegionCopyPath', 'captureRegionEdit', 'captureRegionSave', 'captureFullscreen',
  'captureWindow', 'recordRegion', 'recordFullscreen', 'recordStop', 'openApp'
]

function Row({ label, desc, children, stack }: { label: string; desc?: string; children: React.ReactNode; stack?: boolean }): React.JSX.Element {
  return (
    <div className={`set-row${stack ? ' set-row--stack' : ''}`}>
      <div className="set-row__text">
        <div className="set-row__label">{label}</div>
        {desc && <div className="set-row__desc">{desc}</div>}
      </div>
      <div className="set-row__control">{children}</div>
    </div>
  )
}

export default function Settings({ section }: { section?: string }): React.JSX.Element {
  const { t } = useTranslation('settings')
  const { settings, update } = useSettings()
  const active: Section = (SECTIONS as readonly string[]).includes(section ?? '') ? (section as Section) : 'general'

  return (
    <div className="set">
      <nav className="set-nav" aria-label={t('nav.label')}>
        {SECTIONS.map((s) => (
          <a key={s} href={`#/settings/${s}`} className={s === active ? 'is-active' : undefined} aria-current={s === active ? 'page' : undefined}>
            {t(`nav.${s}`)}
          </a>
        ))}
      </nav>
      <div className="set-body">
        {active === 'about' ? <AboutSection /> : !settings ? null : (
          active === 'general' ? <General s={settings} update={update} />
            : active === 'capture' ? <Capture s={settings} update={update} />
              : active === 'recording' ? <Recording s={settings} update={update} />
                : active === 'hotkeys' ? <Hotkeys s={settings} update={update} />
                  : <Language s={settings} update={update} />
        )}
      </div>
    </div>
  )
}

interface SectionProps { s: SettingsType; update: (p: Partial<SettingsType>) => Promise<void> }

function General({ s, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  return (
    <>
      <Card title={t('general.appearance.title')} description={t('general.appearance.desc')}>
        <Row label={t('general.appearance.theme')}>
          <SegmentedControl
            aria-label={t('general.appearance.theme')} value={s.theme} onChange={(theme) => void update({ theme })}
            options={[
              { value: 'system', label: t('general.appearance.system') },
              { value: 'light', label: t('general.appearance.light') },
              { value: 'dark', label: t('general.appearance.dark') }
            ]}
          />
        </Row>
      </Card>
      <Card title={t('general.behavior.title')} description={t('general.behavior.desc')}>
        {platform() !== 'linux' && (
          <Row label={t('general.launchAtStartup')} desc={t('general.launchAtStartupDesc')}>
            <Toggle aria-label={t('general.launchAtStartup')} checked={s.launchAtStartup} onChange={(v) => void update({ launchAtStartup: v })} />
          </Row>
        )}
        <Row label={t('general.notifications')} desc={t('general.notificationsDesc')}>
          <Toggle aria-label={t('general.notifications')} checked={s.showNotifications} onChange={(v) => void update({ showNotifications: v })} />
        </Row>
        <Row label={t('general.sound')} desc={t('general.soundDesc')}>
          <Toggle aria-label={t('general.sound')} checked={s.playSound} onChange={(v) => void update({ playSound: v })} />
        </Row>
      </Card>
    </>
  )
}

const TOKENS = ['app', 'date', 'time', 'yyyy', 'MM', 'dd', 'HH', 'mm', 'ss', 'mode', 'counter'] as const

function Capture({ s, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const [tpl, setTpl] = useState(s.fileNameTemplate)
  useEffect(() => setTpl(s.fileNameTemplate), [s.fileNameTemplate])
  const commit = (v: string): void => { if (v.trim() && v !== s.fileNameTemplate) void update({ fileNameTemplate: v }) }
  const preview = useMemo(() => `${renderFileName(tpl, { date: new Date(), mode: 'region', counter: 1 })}.${s.imageFormat}`, [tpl, s.imageFormat])

  const pick = async (): Promise<void> => {
    try {
      const dir = await invoke('app:pickFolder', s.saveDir)
      if (dir) await update({ saveDir: dir })
    } catch { toast('error', tc('error.generic')) }
  }

  return (
    <Card title={t('capture.saving.title')} description={t('capture.saving.desc')}>
      <Row stack label={t('capture.saveDir')}>
        <div className="path-row" style={{ width: '100%' }}>
          <Input readOnly value={s.saveDir} aria-label={t('capture.saveDir')} title={s.saveDir} />
          <Button variant="secondary" icon={<FolderOpen size={16} />} onClick={() => void pick()}>{tc('actions.change')}</Button>
        </div>
      </Row>
      <Row stack label={t('capture.fileName')} desc={t('capture.fileNameHint')}>
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Input
            value={tpl} aria-label={t('capture.fileName')} spellCheck={false}
            onChange={(e) => setTpl(e.target.value)} onBlur={() => commit(tpl)} onKeyDown={(e) => { if (e.key === 'Enter') commit(tpl) }}
          />
          <div className="chips">
            {TOKENS.map((k) => (
              <button key={k} type="button" className="chip" title={t(`capture.tokens.${k}`)} onClick={() => { const v = `${tpl}{${k}}`; setTpl(v); commit(v) }}>{`{${k}}`}</button>
            ))}
          </div>
          <div className="preview">{t('capture.preview')}<code>{preview}</code></div>
        </div>
      </Row>
      <Row label={t('capture.format')}>
        <Select
          aria-label={t('capture.format')} value={s.imageFormat} onChange={(imageFormat) => void update({ imageFormat })}
          options={[{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }, { value: 'webp', label: 'WebP' }]}
        />
      </Row>
      {s.imageFormat !== 'png' && (
        <Row label={t('capture.quality')}>
          <div style={{ width: 260 }}>
            <Slider aria-label={t('capture.quality')} min={1} max={100} value={s.imageQuality} onChange={(imageQuality) => void update({ imageQuality })} format={(v) => `${v}%`} />
          </div>
        </Row>
      )}
      <Row label={t('capture.alwaysSave')} desc={t('capture.alwaysSaveDesc')}>
        <Toggle aria-label={t('capture.alwaysSave')} checked={s.alwaysSaveToDisk} onChange={(v) => void update({ alwaysSaveToDisk: v })} />
      </Row>
    </Card>
  )
}

function Recording({ s, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  const r = s.recording
  const set = (patch: Partial<SettingsType['recording']>): void => void update({ recording: { ...r, ...patch } })
  const gif = r.format === 'gif'
  return (
    <>
      <Card title={t('recording.video.title')} description={t('recording.video.desc')}>
        <Row label={t('recording.format')}>
          <SegmentedControl aria-label={t('recording.format')} value={r.format} onChange={(format) => set({ format })} options={[{ value: 'mp4', label: 'MP4' }, { value: 'gif', label: 'GIF' }]} />
        </Row>
        <Row label={t('recording.fps')}>
          <Select
            aria-label={t('recording.fps')} value={r.fps} onChange={(fps) => set({ fps })}
            options={([15, 24, 30, 60] as const).map((n) => ({ value: n, label: t('recording.fpsValue', { n }) }))}
          />
        </Row>
        <Row label={t('recording.countdown')}>
          <SegmentedControl
            aria-label={t('recording.countdown')} value={r.countdownSeconds} onChange={(countdownSeconds) => set({ countdownSeconds })}
            options={[{ value: 0, label: t('recording.countdownOff') }, { value: 3, label: t('recording.countdownSeconds', { n: 3 }) }, { value: 5, label: t('recording.countdownSeconds', { n: 5 }) }]}
          />
        </Row>
        {!gif && (
          <Row stack label={t('recording.quality')}>
            <div style={{ width: '100%' }}>
              <Slider aria-label={t('recording.quality')} min={18} max={35} value={r.quality} onChange={(quality) => set({ quality })} format={null} />
              <div className="range-labels"><span>{t('recording.qualityHigh')}</span><span>{t('recording.qualitySmall')}</span></div>
            </div>
          </Row>
        )}
        {gif && <div className="note"><Info size={16} />{t('recording.gifNote')}</div>}
      </Card>
      <Card title={t('recording.audio.title')} description={t('recording.audio.desc')}>
        <Row label={t('recording.microphone')} desc={t('recording.microphoneDesc')}>
          <Toggle aria-label={t('recording.microphone')} disabled={gif} checked={r.microphone} onChange={(microphone) => set({ microphone })} />
        </Row>
        <Row label={t('recording.systemAudio')} desc={platform() === 'linux' ? t('recording.systemAudioLinux') : t('recording.systemAudioDesc')}>
          <Toggle aria-label={t('recording.systemAudio')} disabled={gif} checked={r.systemAudio} onChange={(systemAudio) => set({ systemAudio })} />
        </Row>
        <Row label={t('recording.showCursor')} desc={t('recording.showCursorDesc')}>
          <Toggle aria-label={t('recording.showCursor')} checked={r.showCursor} onChange={(showCursor) => set({ showCursor })} />
        </Row>
      </Card>
      <WebcamCard webcam={normalizeWebcam(r.webcam)} onChange={(webcam) => set({ webcam })} />
    </>
  )
}

interface CameraOption { value: string; label: string }

/** Video input devices; labels may be empty before camera permission was granted, hence the numbered fallback. */
function useCameras(): CameraOption[] {
  const { t } = useTranslation('settings')
  const [cameras, setCameras] = useState<CameraOption[]>([])
  useEffect(() => {
    let alive = true
    const load = (): void => {
      void navigator.mediaDevices.enumerateDevices().then((devices) => {
        if (!alive) return
        const inputs = devices.filter((d) => d.kind === 'videoinput' && d.deviceId)
        setCameras(inputs.map((d, i) => ({ value: d.deviceId, label: d.label || t('recording.webcamFallback', { n: i + 1 }) })))
      }).catch(() => { if (alive) setCameras([]) })
    }
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => { alive = false; navigator.mediaDevices.removeEventListener('devicechange', load) }
  }, [t])
  return cameras
}

function WebcamCard({ webcam, onChange }: { webcam: SettingsType['recording']['webcam']; onChange: (w: SettingsType['recording']['webcam']) => void }): React.JSX.Element {
  const { t } = useTranslation('settings')
  const cameras = useCameras()
  const selected = webcam.deviceId ?? ''
  const options: CameraOption[] = [{ value: '', label: t('recording.webcamDefault') }, ...cameras]
  // A remembered camera that is unplugged right now stays selectable so the choice is not silently lost.
  if (selected && !cameras.some((c) => c.value === selected)) options.push({ value: selected, label: t('recording.webcamMissing') })
  return (
    <Card title={t('recording.webcamCard.title')} description={t('recording.webcamCard.desc')}>
      <Row label={t('recording.webcam')} desc={t('recording.webcamDesc')}>
        <Toggle aria-label={t('recording.webcam')} checked={webcam.enabled} onChange={(enabled) => onChange({ ...webcam, enabled })} />
      </Row>
      <Row label={t('recording.webcamDevice')}>
        <Select
          aria-label={t('recording.webcamDevice')} value={selected} disabled={!webcam.enabled}
          onChange={(id) => onChange({ ...webcam, deviceId: id || null })}
          options={options}
        />
      </Row>
    </Card>
  )
}

function Hotkeys({ s, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const plat = platform()
  const defaults = useMemo(() => defaultHotkeys(plat), [plat])
  const [recording, setRecording] = useState<HotkeyAction | null>(null)
  const [error, setError] = useState<{ action: HotkeyAction; msg: string } | null>(null)
  const hotkeys = useRef(s.hotkeys)
  hotkeys.current = s.hotkeys
  const suspended = useRef(false)

  const suspend = async (on: boolean): Promise<void> => {
    if (suspended.current === on) return
    suspended.current = on
    try { await invoke('hotkeys:suspend', on) } catch { /* main process may be shutting down */ }
  }

  const duplicateOf = (action: HotkeyAction, acc: string): HotkeyAction | undefined =>
    acc ? HOTKEY_ACTIONS.find((a) => a !== action && hotkeys.current[a].toLowerCase() === acc.toLowerCase()) : undefined

  const save = async (action: HotkeyAction, acc: string): Promise<boolean> => {
    const dup = duplicateOf(action, acc)
    if (dup) { setError({ action, msg: t('hotkeys.errors.duplicate', { action: tc(`hotkeys.${dup}`) }) }); return false }
    if (acc) {
      try {
        const res = await invoke('hotkeys:validate', acc)
        if (!res.ok) { setError({ action, msg: t(res.reason === 'taken' ? 'hotkeys.errors.taken' : 'hotkeys.errors.invalid') }); return false }
      } catch { setError({ action, msg: t('hotkeys.errors.invalid') }); return false }
    }
    setError(null)
    await update({ hotkeys: { ...hotkeys.current, [action]: acc } })
    return true
  }

  const stop = (): void => { setRecording(null); void suspend(false) }
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    if (!recording) return
    const action = recording
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault(); e.stopPropagation()
      if (e.repeat) return
      const k = recordKey(e, plat)
      if (k.kind === 'pending') return
      if (k.kind === 'cancel') { setError(null); stop(); return }
      if (k.kind === 'needModifier') { setError({ action, msg: t('hotkeys.errors.needModifier') }); return }
      void saveRef.current(action, k.accelerator).then((ok) => { if (ok) stop() })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, plat, t])

  useEffect(() => () => { void suspend(false) }, [])

  const begin = async (a: HotkeyAction): Promise<void> => {
    setError(null)
    await suspend(true)
    setRecording(a)
  }

  const resetOne = async (a: HotkeyAction): Promise<void> => { await save(a, defaults[a]) }
  const resetAll = async (): Promise<void> => { setError(null); await update({ hotkeys: { ...defaults } }) }
  const clear = async (a: HotkeyAction): Promise<void> => { setError(null); await update({ hotkeys: { ...hotkeys.current, [a]: '' } }) }

  return (
    <Card
      title={t('hotkeys.title')} description={t('hotkeys.desc')}
      actions={<Button variant="secondary" size="sm" icon={<RotateCcw size={14} />} onClick={() => void resetAll()}>{t('hotkeys.resetAll')}</Button>}
    >
      <table className="hk-table">
        <thead><tr><th scope="col">{t('hotkeys.action')}</th><th scope="col">{t('hotkeys.shortcut')}</th><th scope="col"><span className="sr-only">{tc('actions.edit')}</span></th></tr></thead>
        <tbody>
          {HOTKEY_ACTIONS.map((a) => {
            const isRec = recording === a
            const acc = s.hotkeys[a]
            return (
              <tr key={a}>
                <td><span className="hk-name">{tc(`hotkeys.${a}`)}</span></td>
                <td>
                  {isRec ? <span className="hk-rec" role="status">{t('hotkeys.recording')} <small>{t('hotkeys.escToCancel')}</small></span>
                    : acc ? <Kbd accelerator={acc} /> : <span className="ui-hint">{t('hotkeys.disabled')}</span>}
                  {error?.action === a && <div className="hk-error" role="alert">{error.msg}</div>}
                </td>
                <td>
                  <span className="hk-actions">
                    {isRec ? (
                      <Button variant="ghost" size="sm" onClick={stop}>{tc('actions.cancel')}</Button>
                    ) : (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => void begin(a)} disabled={recording !== null}>{tc('actions.change')}</Button>
                        <IconButton size="sm" aria-label={`${tc('actions.clear')}: ${tc(`hotkeys.${a}`)}`} disabled={!acc || recording !== null} onClick={() => void clear(a)}><X size={16} /></IconButton>
                        <IconButton size="sm" aria-label={`${t('hotkeys.resetOne')}: ${tc(`hotkeys.${a}`)}`} disabled={acc === defaults[a] || recording !== null} onClick={() => void resetOne(a)}><RotateCcw size={16} /></IconButton>
                      </>
                    )}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Card>
  )
}

function Language({ s, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  return (
    <Card title={t('language.title')} description={t('language.desc')}>
      <div className="lang-grid" role="radiogroup" aria-label={t('language.title')}>
        {LANGUAGES.map((l) => (
          <button key={l} type="button" role="radio" aria-checked={s.language === l} className="lang-card" lang={l} onClick={() => void update({ language: l })}>
            <span>{LANGUAGE_NAMES[l]}</span>
            {s.language === l && <Check size={18} strokeWidth={2} />}
          </button>
        ))}
      </div>
    </Card>
  )
}
