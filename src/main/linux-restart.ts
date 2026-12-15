import { spawn } from 'node:child_process'
import { app } from 'electron'

/** Set in the process this starts, so it does not try to start another one */
const RELAUNCHED = 'SHIPING_XWAYLAND'

function inWaylandSession(): boolean {
  return process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY
}

/**
 * Start over on XWayland, once, before anything else runs.
 *
 * Electron picks its ozone platform while the browser process starts, before
 * this script gets a chance to run: `app.commandLine.appendSwitch('ozone-platform',
 * 'x11')` leaves it on native Wayland (checked with Electron 45). Native Wayland
 * gives an app no way to place, raise or keep its window on top, and GNOME may
 * map it on another monitor without focus, so the app looks like it never
 * opened. The platform is only chosen from the command line, so the app hands
 * the flag to a process of its own and leaves: the AppImage gets a mount of its
 * own, and this one's is released with it.
 *
 * `--ozone-platform=wayland` on the command line opts into native Wayland,
 * where 框选识别 and the always-on-top window do not work but the app still runs.
 */
export function restartOnXWaylandIfNeeded(): void {
  if (process.platform !== 'linux') return
  if (!inWaylandSession()) return
  // XWayland is what supplies DISPLAY; without it there is nothing to switch to
  if (!process.env.DISPLAY) return
  // Native Wayland asked for, or already restarted once
  if (process.argv.some((arg) => arg.startsWith('--ozone-platform'))) return
  if (process.env[RELAUNCHED] === '1') return
  // Development runs under electron-vite, which starts electron itself
  if (!app.isPackaged) return

  const target = process.env.APPIMAGE || process.execPath
  const child = spawn(target, ['--ozone-platform=x11', ...process.argv.slice(1)], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, [RELAUNCHED]: '1' }
  })
  child.once('error', (error) => {
    // No XWayland after all: carry on here rather than leave nothing running
    console.warn('Could not restart on XWayland, staying on Wayland:', error)
  })
  child.once('spawn', () => {
    child.unref()
    app.exit(0)
  })
}
