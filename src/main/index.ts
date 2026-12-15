import 'dotenv/config'
import './legacy-name'
import { app, desktopCapturer, globalShortcut, session } from 'electron'
import { APP_ID } from '../shared/app-id'

type AbortLikeError = {
  name?: string
  code?: string
  message?: unknown
}

// Swallow AbortError from user-initiated stream cancellations to keep console clean
function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const err = error as AbortLikeError
  const message = typeof err.message === 'string' ? err.message : ''
  return err.name === 'AbortError' || err.code === 'ABORT_ERR' || /aborted/i.test(message)
}

process.on('unhandledRejection', (error) => {
  if (isAbortError(error)) return
  console.error(error)
})

process.on('uncaughtException', (error) => {
  if (isAbortError(error)) return
  console.error(error)
})

// On native Wayland, Chromium captures the screen through xdg-desktop-portal
// and PipeWire. Under XWayland this changes nothing.
if (process.platform === 'linux') {
  // Reverse-DNS identity for the installed .desktop file (electron-builder's
  // executableName) and the GlobalShortcuts portal; portals reject other ids.
  app.setDesktopName(APP_ID)
  // A stable WM_CLASS / app id for the KWin window script to recognize
  app.commandLine.appendSwitch('class', APP_ID)
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer')
}
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { restartOnXWaylandIfNeeded } from './linux-restart'
import { revealMainWindow, stopWaylandShortcuts } from './shortcuts'
import './transcription'
import './conversation'
import './knowledge'
import './window-resize'
import './model-list'
import './proxy-ipc'
import './external-knowledge-ipc'
import './mobile-sync'
import './tray'
import { createWindow } from './main-window'
import { initAutoUpdater } from './auto-updater'
import { initLinuxCaptureExclusion, stopLinuxCaptureExclusion } from './window-privacy'
import { applyDockVisibility } from './settings'
import { ensureSingleInstance, restoreExistingWindow } from './single-instance'

// Native Wayland gives an app no way to keep a window on top, place it or read
// the cursor position, all of which this app is built on, so it runs on
// XWayland by default; `--ozone-platform=wayland` opts into native Wayland.
// Before the lock: the process that takes it must be the one left running
restartOnXWaylandIfNeeded()

// The lock is keyed on the userData folder, which legacy-name may have moved
// or redirected: it must be taken after that import, and before anything opens it
const hasSingleInstanceLock = ensureSingleInstance(() => {
  restoreExistingWindow(global.mainWindow, revealMainWindow)
})

if (hasSingleInstanceLock) {
  // This method will be called when Electron has finished
  // initialization and is ready to create browser windows.
  // Some APIs can only be used after this event occurs.
  app.whenReady().then(() => {
    // Set app user model id for windows
    electronApp.setAppUserModelId('com.electron')

    // Hide the dock icon up front until the renderer syncs the real preference.
    // The persisted `hideDockIcon` value lives in the renderer, so the main
    // process doesn't know it yet at startup. Starting hidden avoids a dock
    // flash for users who keep it hidden; if disabled, the renderer sync will
    // show it again once the window mounts.
    applyDockVisibility(true)

    // KDE knows how to keep a window out of screen capture; ask KWin to do it
    initLinuxCaptureExclusion()

    // Auto-approve getDisplayMedia for system audio loopback capture. A request
    // left unanswered never settles, and listening would silently do nothing:
    // getSources rejects on macOS without the screen recording permission.
    // Linux has no loopback track; audio-capture.ts takes the PulseAudio /
    // PipeWire monitor input there instead, so this is only a screenshot fallback.
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .catch((err) => {
          console.error('Failed to get screen sources for system audio:', err)
          return []
        })
        .then((sources) => {
          // null refuses the request: getDisplayMedia rejects with an AbortError
          if (sources.length === 0) return callback(null)
          callback({
            video: sources[0],
            ...(process.platform !== 'linux' && { audio: 'loopback' as const })
          })
        })
    })

    // Auto-approve microphone access so users can enumerate and select audio input devices,
    // the screen capture getDisplayMedia needs for system audio (`display-capture`: Electron 45
    // stopped reporting it as `media`, and without it listening fails with NotAllowedError),
    // and clipboard writes for the copy buttons (navigator.clipboard.writeText)
    const allowedPermissions = [
      'media',
      'display-capture',
      'microphone',
      'audio',
      'clipboard-sanitized-write'
    ]
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(allowedPermissions.includes(permission))
    })

    // Default open or close DevTools by F12 in development
    // and ignore CommandOrControl + R in production.
    // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    createWindow()

    // Configure auto-updater
    initAutoUpdater()

    // Clicking the Dock icon brings back a window hidden with the shortcut
    app.on('activate', function () {
      restoreExistingWindow(global.mainWindow, revealMainWindow)
    })
  })

  // Closing the window quits, on macOS too: the main window is the whole app.
  // Left running without it, the process would keep a tray icon whose actions
  // all need that window, and no shortcuts. Hiding it (shortcut, tray menu, the
  // header's 隐藏 button) keeps the app in the background
  app.on('window-all-closed', () => {
    globalShortcut.unregisterAll()
    app.quit()
  })

  app.on('will-quit', () => {
    stopLinuxCaptureExclusion()
    stopWaylandShortcuts()
  })
}
