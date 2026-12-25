import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HashRouter, Routes, Route, useLocation, useNavigate } from 'react-router'
import { Toaster, toast } from 'sonner'
import CoderPage from '@/coder'
import ConversationPage from '@/conversation'
import SettingsPage from '@/settings'
import HelpPage from '@/help'
import { OverlayToolbar } from '@/coder/OverlayToolbar'
import { useSettingsStore } from '@/lib/store/settings'
import { useShortcutsStore } from '@/lib/store/shortcuts'
import { useAppStore } from '@/lib/store/app'
import { getCloneableFields } from '@/lib/utils'
import { applyTheme } from '@/lib/theme'
import { WindowResizeHandles } from '@/components/WindowResizeHandles'
import { MODE_PATHS, otherMode } from '@/lib/use-mode-page'
import { stopAudioCapture } from '@/lib/audio-capture'
import { useTranscriptionStore } from '@/lib/store/transcription'

export default function App() {
  const [initialized, setInitialized] = useState(false)
  const settingsStore = useSettingsStore()
  const { shortcuts } = useShortcutsStore()
  const theme = useSettingsStore((state) => state.theme)

  // Recognition also ends while settings/help is open. Always release capture resources.
  useEffect(() => {
    window.api.onTranscriptionStopped(() => {
      stopAudioCapture()
      useTranscriptionStore.getState().setIsTranscribing(false)
    })
    return () => window.api.removeTranscriptionStoppedListener()
  }, [])

  // Paint the window before syncing with main, so the first frame already uses
  // the persisted theme; the toolbar window gets the live value pushed to it.
  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    window.api.getAppSettings().then((settings) => {
      // Main starts with stealth on; a persisted "off" must win over that default.
      const blankFields = Object.keys(settings).filter(
        (key) => key !== 'stealthEnabled' && settings[key] && !settingsStore[key]
      )
      settingsStore.syncSettings(
        blankFields.reduce(
          (acc, key) => {
            acc[key] = settings[key]
            return acc
          },
          {} as Partial<typeof settingsStore>
        )
      )
      setInitialized(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (initialized) {
      window.api.updateAppSettings(getCloneableFields(settingsStore))
    }
  }, [initialized, settingsStore])

  // A region picked from the settings page, the toolbar or the shortcut: main
  // applies it at once, the store persists it. Only the main window is told
  useEffect(() => {
    window.api.onCaptureRegionPicked((region) => {
      useSettingsStore.getState().updateSetting('captureRegion', region)
      toast('截图区域已更新，之后只截这块区域')
    })
    return () => window.api.removeCaptureRegionPickedListener()
  }, [])

  // 「增强截图」 did not work this time: the screenshot was still taken, the ordinary way
  useEffect(() => {
    window.api.onEnhancedCaptureFailed(() => {
      toast('增强截图失败，已改用普通截图', {
        description: '设置了防截屏的窗口不会出现在截图里',
        duration: 5000
      })
    })
    return () => window.api.removeEnhancedCaptureFailedListener()
  }, [])

  // Manual copy result (shortcut, status bar, or toolbar): only the main window receives this event
  useEffect(() => {
    window.api.onAnswerCopied((result) => {
      if (result.ok) {
        if (result.kind === 'code') toast.success('已复制代码到剪贴板')
        else if (result.kind === 'answer') toast.success('已复制完整回答到剪贴板')
        else toast.success('当前回答无代码块，已复制完整回答')
        return
      }
      if (result.reason === 'empty') toast('当前没有可复制的回答')
      else toast.error('复制到剪贴板失败')
    })
    return () => window.api.removeAnswerCopiedListener()
  }, [])

  // A screenshot was refused for want of image input: remember that about the
  // profile, so 截图模式 no longer offers it. Only an unknown flag is overwritten;
  // the platform's own model list is the better witness
  useEffect(() => {
    window.api.onVisionUnsupported((profileId) => {
      const store = useSettingsStore.getState()
      const profile = store.apiProfiles.find((p) => p.id === profileId)
      if (profile && profile.vision === undefined) store.updateProfile(profileId, { vision: false })
    })
    return () => window.api.removeVisionUnsupportedListener()
  }, [])

  // A newer release, as main finds it: at startup and every few hours after
  useEffect(() => {
    const { setUpdate } = useAppStore.getState()
    window.api.getUpdateStatus().then(setUpdate)
    window.api.onUpdateStatus(setUpdate)
    return () => window.api.removeUpdateStatusListener()
  }, [])

  useEffect(() => {
    console.log('App initShortcuts:', shortcuts) // DEBUG: 检查新键
    window.api.initShortcuts(shortcuts)
    window.api.getShortcuts().then((shortcutsStatus) => {
      console.log('Shortcuts registered:', shortcutsStatus) // DEBUG: 主进程状态
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <HashRouter>
        <WindowResizeController />
        <OpenSettingsController />
        <MiniBarController />
        <Routes>
          <Route index element={<CoderPage />} />
          <Route path="conversation" element={<ConversationPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="help" element={<HelpPage />} />
          <Route path="toolbar" element={<OverlayToolbar />} />
        </Routes>
        {/* After the routes: effects run in tree order, so the page's listeners
            mount first, RouteStateController tells main which page is up in one
            atomic update, and ToolbarVisibilityController shows it last */}
        <RouteStateController />
        <ToolbarVisibilityController />
      </HashRouter>

      <Toaster />
    </>
  )
}

/** The main window's routes only: the toolbar window is sized by main to its buttons */
function WindowResizeController() {
  const location = useLocation()
  const resizable = useSettingsStore((state) => state.resizable)

  if (location.pathname === '/toolbar') return null
  return <WindowResizeHandles enabled={resizable} />
}

/** The menu bar icon's 「设置…」: main shows the window, the routes are ours */
function OpenSettingsController() {
  const navigate = useNavigate()

  useEffect(() => {
    window.api.onOpenSettings(() => navigate('/settings'))
    return () => window.api.removeOpenSettingsListener()
  }, [navigate])

  return null
}

/**
 * Folded from the settings / help page, the 极简悬浮条's buttons need a mode
 * page behind them (main acts only there), so the hidden main window goes back
 * to the last one; also where it comes back
 */
function MiniBarController() {
  const navigate = useNavigate()

  useEffect(() => {
    window.api.onMiniBarEntered(() => navigate(MODE_PATHS[useSettingsStore.getState().lastMode]))
    return () => window.api.removeMiniBarEnteredListener()
  }, [navigate])

  return null
}

/**
 * Reports the active route to main in a single atomic IPC update (avoiding a
 * brief gap where neither mode page is active during a switch) and keeps the
 * `switch-mode` listener registered for the life of the main window so a switch
 * arriving mid-transition is never dropped. Skipped in the toolbar window,
 * which renders this same app at `/toolbar`.
 */
function RouteStateController() {
  const location = useLocation()
  const navigate = useNavigate()
  const pathnameRef = useRef(location.pathname)
  const navigateRef = useRef(navigate)

  useLayoutEffect(() => {
    pathnameRef.current = location.pathname
    navigateRef.current = navigate
  }, [location.pathname, navigate])

  useEffect(() => {
    if (location.pathname === '/toolbar') return
    void window.api.updateAppState({
      inCoderPage: location.pathname === MODE_PATHS.screenshot,
      inConversationPage: location.pathname === MODE_PATHS.conversation,
      inSettingsPage: location.pathname === '/settings'
    })
  }, [location.pathname])

  useEffect(() => {
    if (pathnameRef.current === '/toolbar') return
    window.api.onSwitchMode((target) => {
      const pathname = pathnameRef.current
      const current =
        pathname === MODE_PATHS.screenshot
          ? 'screenshot'
          : pathname === MODE_PATHS.conversation
            ? 'conversation'
            : null
      if (!current) return
      const next = target ?? otherMode(current)
      if (next !== current) navigateRef.current(MODE_PATHS[next])
    })
    return () => {
      window.api.removeSwitchModeListener()
    }
  }, [])

  return null
}

function ToolbarVisibilityController() {
  const location = useLocation()
  const showOverlayToolbar = useSettingsStore((state) => state.showOverlayToolbar)

  useEffect(() => {
    // The toolbar window renders this app too, but must not drive its own visibility
    if (location.pathname === '/toolbar') return
    const onModePage = Object.values(MODE_PATHS).includes(location.pathname)
    void window.api.setToolbarVisible(onModePage && showOverlayToolbar)
  }, [location.pathname, showOverlayToolbar])

  return null
}
