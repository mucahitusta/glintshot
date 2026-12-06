// Context menus of clips, lanes and markers.
import { addMarker, removeMarker, setClipSpeed, updateClip } from '@shared/comp/ops'
import { clipEnd, findClip, isMediaClip } from '@shared/comp/timing'
import type { Clip, Marker, Ms } from '@shared/comp/types'
import i18n from '../../../i18n'
import { platform } from '../../../lib/api'
import {
  copySelection, deleteSelected, duplicateSelection, pasteAtPlayhead, rippleDeleteSelected, splitAtPlayhead
} from '../actions'
import { preview } from '../preview'
import { useEditor } from '../store'
import { openMenu, setTl, type MenuEntry } from './state'

const t = (key: string, opts?: Record<string, unknown>): string => i18n.t(key, { ns: 'vtimeline', ...opts })
const mod = (): string => (platform() === 'darwin' ? '⌘' : 'Ctrl+')
const st = (): ReturnType<typeof useEditor.getState> => useEditor.getState()

export const SPEED_PRESETS = [0.5, 1, 1.5, 2, 4] as const

/** Media clips among the current selection. */
function selectedMedia(): Clip[] {
  const comp = st().comp
  return st().selection.clipIds.map((id) => findClip(comp, id)?.clip).filter((c): c is Clip => !!c && isMediaClip(c))
}

function setSpeed(speed: number): void {
  let next = st().comp
  for (const c of selectedMedia()) next = setClipSpeed(next, c.id, speed)
  if (next !== st().comp) st().commit(next)
}

function toggleMute(muted: boolean): void {
  let next = st().comp
  for (const c of selectedMedia()) next = updateClip(next, c.id, { muted })
  if (next !== st().comp) st().commit(next)
}

export function openClipMenu(e: React.MouseEvent, clip: Clip): void {
  e.preventDefault()
  e.stopPropagation()
  if (!st().selection.clipIds.includes(clip.id)) st().select([clip.id])
  const ph = st().playhead
  const underPlayhead = ph > clip.start && ph < clipEnd(clip)
  const media = selectedMedia()
  const speeds = media.length ? media.map((c) => (isMediaClip(c) ? c.speed : 1)) : []
  const allMuted = media.length > 0 && media.every((c) => isMediaClip(c) && c.muted)
  const items: MenuEntry[] = [
    { id: 'split', label: t('menu.split'), hint: 'S', disabled: !underPlayhead, onSelect: splitAtPlayhead },
    'separator',
    { id: 'cut', label: t('menu.cut'), hint: `${mod()}X`, onSelect: () => { if (copySelection()) deleteSelected() } },
    { id: 'copy', label: t('menu.copy'), hint: `${mod()}C`, onSelect: () => { copySelection() } },
    { id: 'paste', label: t('menu.paste'), hint: `${mod()}V`, onSelect: pasteAtPlayhead },
    { id: 'duplicate', label: t('menu.duplicate'), hint: `${mod()}D`, onSelect: duplicateSelection },
    'separator',
    { id: 'delete', label: t('menu.delete'), hint: 'Del', danger: true, onSelect: deleteSelected },
    { id: 'ripple', label: t('menu.rippleDelete'), hint: 'Shift+Del', danger: true, onSelect: rippleDeleteSelected }
  ]
  if (media.length) {
    items.push('separator')
    for (const sp of SPEED_PRESETS) {
      items.push({
        id: `speed${sp}`, label: t('menu.speed', { speed: sp }), checked: speeds.every((x) => Math.abs(x - sp) < 1e-6),
        onSelect: () => setSpeed(sp)
      })
    }
    items.push('separator', {
      id: 'mute', label: t('menu.muteClip'), checked: allMuted, onSelect: () => toggleMute(!allMuted)
    })
  }
  openMenu(e, t('menu.clipLabel'), items)
}

export function openLaneMenu(e: React.MouseEvent, at: Ms): void {
  e.preventDefault()
  e.stopPropagation()
  openMenu(e, t('menu.laneLabel'), [
    { id: 'paste', label: t('menu.pasteHere'), hint: `${mod()}V`, onSelect: () => { preview.seek(at); pasteAtPlayhead() } },
    { id: 'marker', label: t('menu.addMarker'), hint: 'M', onSelect: () => { st().apply(addMarker, at) } }
  ])
}

export function openMarkerMenu(e: React.MouseEvent, marker: Marker): void {
  e.preventDefault()
  e.stopPropagation()
  openMenu(e, t('menu.markerLabel'), [
    { id: 'seek', label: t('menu.goToMarker'), onSelect: () => preview.seek(marker.t) },
    { id: 'rename', label: t('menu.renameMarker'), onSelect: () => setTl({ editingMarker: marker.id }) },
    'separator',
    { id: 'delete', label: t('menu.deleteMarker'), danger: true, onSelect: () => { st().apply(removeMarker, marker.id) } }
  ])
}
