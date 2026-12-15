// The main process knows the platform for sure; the user agent is only a
// fallback for a renderer opened outside Electron (tests, plain previews)
const platform =
  window.api?.platform ??
  (navigator.userAgent.includes('Mac')
    ? 'darwin'
    : navigator.userAgent.includes('Windows')
      ? 'win32'
      : 'linux')

export const isMac = platform === 'darwin'
export const isWindows = platform === 'win32'
/** X11 or Wayland; see the Linux notes in README */
export const isLinux = platform === 'linux'

/** Alt on macOS, CommandOrControl (i.e. Ctrl) on Windows and Linux */
export const platformAlt = isMac ? 'Alt' : 'CommandOrControl'
