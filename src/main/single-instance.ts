import { app, type BrowserWindow } from 'electron'

/**
 * Keep only one instance per userData folder. A second instance opening the
 * same Chromium Local Storage can reset persisted API keys and prompts (#139),
 * compete for global shortcuts, and collide on the LAN mobile-sync port.
 *
 * Returns false when another instance already holds the lock and this process
 * has been asked to quit.
 */
export function ensureSingleInstance(onSecondInstance: () => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return false
  }

  app.on('second-instance', () => {
    onSecondInstance()
  })
  return true
}

/**
 * Bring the existing main window back when the user launches the app again
 * while it is hidden, minimized, or folded into the 极简悬浮条.
 */
export function restoreExistingWindow(
  window: BrowserWindow | undefined,
  reveal: (window: BrowserWindow) => void
): void {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  reveal(window)
}
