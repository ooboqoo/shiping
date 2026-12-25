import type { BrowserWindow, Rectangle } from 'electron'

let stealthEnabled = true
const windows = new Map<BrowserWindow, { title: string; primary: boolean }>()

/** Windows made transparent by concealWindows(), with the opacity to give back */
const concealed = new Map<BrowserWindow, number>()
/** Captures in progress that need them so; they may overlap */
let concealing = 0

/** Windows can lose capture protection after a soft-hide; reset it when restoring. */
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

function overlaps(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * Keep the app's windows out of a capture that content protection does not
 * stop (see enhanced-capture.ts): those on the captured screens turn
 * transparent until the returned function is called. Nothing is hidden or
 * moved, so focus, shortcuts and the windows' own show / hide state are left
 * alone. With stealth off they belong in captures, and stay.
 */
export function concealWindows(screens: Rectangle[]): () => void {
  if (!stealthEnabled) return () => {}
  concealing++
  for (const window of windows.keys()) {
    if (window.isDestroyed() || !window.isVisible() || concealed.has(window)) continue
    const opacity = window.getOpacity()
    // Already 0 when soft-hidden: whoever did that brings it back
    if (opacity === 0 || !screens.some((area) => overlaps(area, window.getBounds()))) continue
    concealed.set(window, opacity)
    window.setOpacity(0)
  }

  return () => {
    if (--concealing > 0) return
    for (const [window, opacity] of concealed) {
      // No longer 0: the opacity setting changed meanwhile, and the new value stands
      if (!window.isDestroyed() && window.getOpacity() === 0) window.setOpacity(opacity)
    }
    concealed.clear()
  }
}

export function setStealthEnabled(enabled: boolean): void {
  stealthEnabled = enabled
  for (const [window, { title, primary }] of windows) {
    applyWindowPrivacy(window, title, primary)
  }
}
