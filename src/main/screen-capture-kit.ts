import { app, nativeImage, screen, type Display, type NativeImage } from 'electron'
import { createRequire } from 'node:module'
import { release } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

const addonSchema = z.object({
  preflight: z.custom<() => boolean>((value) => typeof value === 'function'),
  prepare: z.custom<(id: number, width: number, height: number) => Promise<unknown>>(
    (value) => typeof value === 'function'
  ),
  capture: z.custom<(filter: unknown) => Promise<unknown>>((value) => typeof value === 'function')
})
const frameSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixels: z.instanceof(Buffer)
})

type CaptureAddon = z.infer<typeof addonSchema>
type CaptureDisplay = Pick<Display, 'id' | 'size'>

// SCScreenshotManager is available starting with macOS 14 (Darwin 23).
const MIN_DARWIN_VERSION = 23
const MAX_PIXELS = 32 * 1024 * 1024
const CAPTURE_TIMEOUT_MS = 500
const RETRY_DELAY_MS = 30_000

let addon: CaptureAddon | null | undefined
let displayRevision = 0
let filter: { id: number; width: number; height: number; handle: unknown } | undefined
let pending: Promise<NativeImage | undefined> | undefined
let retryAfter = 0

function loadAddon(): CaptureAddon | null {
  if (addon !== undefined) return addon
  if (process.platform !== 'darwin' || parseInt(release(), 10) < MIN_DARWIN_VERSION) return null

  try {
    const dir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build', 'compiled')
    const requireNative = createRequire(__filename)
    addon = addonSchema.parse(requireNative(join(dir, 'screen-capture-kit.node')))
    const invalidate = () => {
      displayRevision++
      filter = undefined
      retryAfter = 0
    }
    screen.on('display-added', invalidate)
    screen.on('display-removed', invalidate)
    screen.on('display-metrics-changed', invalidate)
  } catch (error) {
    addon = null
    if (app?.isPackaged) console.warn('ScreenCaptureKit addon unavailable:', error)
  }
  return addon
}

async function readScreen(
  native: CaptureAddon,
  { id, size: { width, height } }: CaptureDisplay,
  signal: AbortSignal
): Promise<NativeImage | undefined> {
  const revision = displayRevision
  let selected = filter
  if (!selected || selected.id !== id || selected.width !== width || selected.height !== height) {
    const handle = await native.prepare(id, width, height)
    signal.throwIfAborted()
    if (revision !== displayRevision) throw new Error('Display configuration changed')
    // The app may be absent from shareable content while all its windows are hidden.
    if (handle === null) return undefined
    selected = { id, width, height, handle }
    filter = selected
  }

  const result = await native.capture(selected.handle)
  signal.throwIfAborted()
  if (revision !== displayRevision) throw new Error('Display configuration changed')
  const frame = frameSchema.parse(result)
  if (
    frame.width !== width ||
    frame.height !== height ||
    frame.pixels.byteLength !== width * height * 4
  ) {
    throw new Error('Invalid ScreenCaptureKit frame dimensions')
  }
  const image = nativeImage.createFromBitmap(frame.pixels, { width, height })
  if (image.isEmpty()) throw new Error('Empty ScreenCaptureKit frame')
  return image
}

/** Capture a fresh frame with all Shiping windows excluded. An unavailable or slow
 * native capture falls back to Electron, while an aborted request stays aborted. */
export async function tryCaptureScreen(
  display: CaptureDisplay,
  signal: AbortSignal
): Promise<NativeImage | undefined> {
  signal.throwIfAborted()
  if (pending || performance.now() < retryAfter) return undefined
  const {
    id,
    size: { width, height }
  } = display
  if (
    ![id, width, height].every(Number.isSafeInteger) ||
    id <= 0 ||
    id > 0xffffffff ||
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_PIXELS
  )
    return undefined
  const native = loadAddon()
  if (!native) return undefined

  const timer = new AbortController()
  try {
    // The Electron path still handles first-use permission prompts and failures.
    if (native.preflight() !== true) {
      filter = undefined
      return undefined
    }
    const capture = readScreen(native, display, signal)
    pending = capture
    const finished = () => {
      pending = undefined
    }
    void capture.then(finished, finished)
    const timeout = delay(CAPTURE_TIMEOUT_MS, undefined, {
      signal: AbortSignal.any([signal, timer.signal]),
      ref: false
    }).then(() => {
      throw new Error('ScreenCaptureKit capture timed out')
    })

    const image = await Promise.race([capture, timeout])
    signal.throwIfAborted()
    return image
  } catch (error) {
    signal.throwIfAborted()
    filter = undefined
    displayRevision++
    retryAfter = performance.now() + RETRY_DELAY_MS
    console.warn('ScreenCaptureKit capture failed. Using Electron:', error)
    return undefined
  } finally {
    // A timed-out or cancelled native request owns the slot until it really finishes.
    timer.abort()
  }
}
