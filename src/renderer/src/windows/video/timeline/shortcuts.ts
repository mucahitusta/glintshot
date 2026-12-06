// Timeline shortcuts, registered when this module is imported (extensions.ts). Registered before the default
// shortcuts, so Delete/Backspace remove the selected keyframe (clip or camera) instead of the selected clips.
import { removeCameraKeyframe } from '@shared/comp/ops'
import { findClip } from '@shared/comp/timing'
import { registerShortcut } from '../shortcuts'
import { useEditor } from '../store'
import { animEntries, getAnim, removeClipKeyframe } from './keyframes'
import { setTl, useTl } from './state'

function deleteSelectedKeyframe(): void {
  const cam = useTl.getState().cameraKf
  const st = useEditor.getState()
  if (cam) {
    st.apply(removeCameraKeyframe, cam.prop, cam.id)
    setTl({ cameraKf: null })
    return
  }
  const kf = st.selection.keyframe
  if (!kf) return
  const f = findClip(st.comp, kf.clipId)
  const anim = f ? getAnim(f.clip, kf.prop) : null
  const at = anim?.keyframes.find((k) => k.id === kf.keyframeId)?.t
  if (!st.apply(removeClipKeyframe, kf.clipId, kf.prop, kf.keyframeId)) return
  // keep the diamond selectable while other values still have a keyframe at that time
  const g = findClip(useEditor.getState().comp, kf.clipId)
  if (g && at !== undefined) {
    for (const e of animEntries(g.clip)) {
      const other = e.anim.keyframes.find((k) => Math.abs(k.t - at) <= 1)
      if (other) { useEditor.getState().selectKeyframe({ clipId: kf.clipId, prop: e.prop, keyframeId: other.id }); return }
    }
  }
  useEditor.getState().selectKeyframe(null)
}

registerShortcut({
  id: 'timeline.deleteKeyframe',
  keys: ['delete', 'backspace'],
  when: () => useTl.getState().cameraKf !== null || useEditor.getState().selection.keyframe !== null,
  run: deleteSelectedKeyframe,
  repeat: false,
  labelKey: 'shortcuts.delete'
})
