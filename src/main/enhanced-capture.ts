import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { nativeImage, type DesktopCapturerSource, type Display } from 'electron'
import { settings } from './settings'
import { concealWindows } from './window-privacy'

/** One screen as captured, whichever way: what callers use of a desktopCapturer source */
export type ScreenCapture = Pick<DesktopCapturerSource, 'display_id' | 'thumbnail'>

/** Compiled from native/capture-helper.m by electron.vite.config.ts; an asar cannot be executed from */
const HELPER = join(__dirname, '../native/capture-helper').replace('app.asar', 'app.asar.unpacked')
/** The helper gives up by itself after 3s; this is for one that hangs */
const HELPER_TIMEOUT = 5000
/** Display ID, width, height: uint32 each, in front of every frame */
const HEADER_BYTES = 12

/** Raw frames as the helper writes them, see native/capture-helper.m */
function parseFrames(output: Buffer): ScreenCapture[] {
  const captures: ScreenCapture[] = []
  let offset = 0
  while (offset < output.length) {
    if (offset + HEADER_BYTES > output.length) throw new Error('truncated header')
    const id = output.readUInt32LE(offset)
    const width = output.readUInt32LE(offset + 4)
    const height = output.readUInt32LE(offset + 8)
    offset += HEADER_BYTES
    const end = offset + width * height * 4
    if (end > output.length) throw new Error('truncated frame')
    captures.push({
      display_id: String(id),
      thumbnail: nativeImage.createFromBitmap(output.subarray(offset, end), { width, height })
    })
    offset = end
  }
  return captures
}

function runHelper(displays: Display[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      HELPER,
      displays.map((d) => String(d.id)),
      { encoding: 'buffer', maxBuffer: Infinity, timeout: HELPER_TIMEOUT },
      (error, stdout, stderr) => {
        if (error) reject(new Error(stderr.toString().trim() || error.message))
        else resolve(stdout)
      }
    )
  })
}

/** A failure is told once, until a capture works again */
let failureTold = false

function tellFailure(error: unknown): void {
  console.error('Enhanced capture failed, falling back to the ordinary one:', error)
  if (failureTold) return
  failureTold = true
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('enhanced-capture-failed')
}

/**
 * 「增强截图」: the screens as composited, at full resolution, including windows
 * that opted out of capture, which desktopCapturer leaves out. macOS only: on
 * Windows the compositor itself withholds such windows from every capture API.
 *
 * The app's own windows would be in it too, covering what the user asks about,
 * so with 隐身模式 on they are out of sight for the moment it takes.
 *
 * Null when it is off or failed, and the ordinary capture has to do: the
 * setting must never cost the user a screenshot.
 */
export async function captureEnhanced(displays: Display[]): Promise<ScreenCapture[] | null> {
  if (!settings.enhancedCapture || process.platform !== 'darwin') return null

  const reveal = concealWindows(displays.map((d) => d.bounds))
  try {
    const captures = parseFrames(await runHelper(displays))
    const missing = displays.find((d) => !captures.some((c) => c.display_id === String(d.id)))
    if (missing) throw new Error(`no frame for display ${missing.id}`)
    failureTold = false
    return captures
  } catch (error) {
    tellFailure(error)
    return null
  } finally {
    reveal()
  }
}
