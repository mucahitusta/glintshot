import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './i18n'
import './styles/global.css'

// Each window loads index.html with a hash route. The first path segment picks the window.
const AppShell = lazy(() => import('./windows/app/AppShell'))
const Overlay = lazy(() => import('./windows/overlay/Overlay'))
const Editor = lazy(() => import('./windows/editor/Editor'))
const RecorderHost = lazy(() => import('./windows/recorder/RecorderHost'))
const RecorderHud = lazy(() => import('./windows/recorder/RecorderHud'))
const VideoEditor = lazy(() => import('./windows/video/VideoEditor'))

function Root(): React.JSX.Element {
  const top = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]
  const View =
    top === 'overlay' ? Overlay
      : top === 'editor' ? Editor
        : top === 'recorder' ? RecorderHost
          : top === 'hud' ? RecorderHud
            : top === 'video' ? VideoEditor
              : AppShell
  return (
    <Suspense fallback={null}>
      <View />
    </Suspense>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
)
