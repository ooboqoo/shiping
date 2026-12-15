import type { BrowserWindow } from 'electron'
import { isKwinSession, setKwinWindowState, stopKwinWindowState } from './kwin-capture'

let stealthEnabled = true
const windows = new Map<BrowserWindow, { title: string; primary: boolean }>()

// Linux has no Electron content protection, and Wayland has no client-side
// stacking. On KDE, a KWin script supplies both (keep above, all desktops,
// exclude from capture). It is applied once per toggle, not per window: the
// script keeps watching for new windows itself.
let kwinReady = false
let kwinWanted: boolean | null = null
let kwinUnsupported = false
let kwinQueue: Promise<void> = Promise.resolve()

/** Starts the KWin bridge if this session has one; tests never call it */
export function initLinuxCaptureExclusion(): void {
  if (kwinReady || !isKwinSession()) return
  kwinReady = true
  syncLinuxCaptureExclusion()
}

function syncLinuxCaptureExclusion(): void {
  if (!kwinReady || kwinUnsupported || kwinWanted === stealthEnabled) return
  const wanted = stealthEnabled
  kwinWanted = wanted
  // Toggles can arrive faster than D-Bus answers: keep them in order
  kwinQueue = kwinQueue.then(async () => {
    if (!(await setKwinWindowState(wanted))) {
      kwinUnsupported = true
      kwinWanted = null
    }
  })
}

/** Drops the KWin script, so nothing of this app stays in the compositor */
export function stopLinuxCaptureExclusion(): void {
  kwinReady = false
  void stopKwinWindowState()
}

/**
 * Content protection is a macOS / Windows feature; Electron has no Linux
 * implementation, so there the window is only hidden in title and taskbar,
 * unless the KWin bridge (kwin-capture.ts) is available.
 */
export function applyContentProtection(window: BrowserWindow, forceReset = false): void {
  if (window.isDestroyed()) return
  if (stealthEnabled && forceReset && process.platform === 'win32') {
    window.setContentProtection(false)
  }
  window.setContentProtection(stealthEnabled)
}

function applyWindowPrivacy(window: BrowserWindow, title: string, primary: boolean): void {
  if (window.isDestroyed()) return
  applyContentProtection(window)
  // Chromium's share-window picker omits untitled windows even without content protection.
  window.setTitle(stealthEnabled ? '' : title)
  if (primary) {
    window.setSkipTaskbar(stealthEnabled)
    if (process.platform === 'darwin') window.setHiddenInMissionControl(stealthEnabled)
  }
}

/** Every app window follows the preference, including ones created after a toggle. */
export function registerStealthWindow(window: BrowserWindow, title: string, primary = false): void {
  windows.set(window, { title, primary })
  applyWindowPrivacy(window, title, primary)
  window.on('page-title-updated', (event) => {
    event.preventDefault()
    window.setTitle(stealthEnabled ? '' : title)
  })
  window.once('closed', () => windows.delete(window))
}

export function setStealthEnabled(enabled: boolean): void {
  stealthEnabled = enabled
  for (const [window, { title, primary }] of windows) {
    applyWindowPrivacy(window, title, primary)
  }
  syncLinuxCaptureExclusion()
}
