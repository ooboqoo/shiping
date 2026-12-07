const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { test } = require('node:test')
const load = require('./load-source.cjs')

const display = { id: 7, size: { width: 2, height: 2 } }
const frame = { ...display.size, pixels: Buffer.alloc(16, 0x84) }
const nativeImage = { isEmpty: () => false, getSize: () => display.size }
const nextTurn = () => new Promise((resolve) => setImmediate(resolve))

function fixture(t, { platform = 'darwin', release = '23.6.0', loadError, overrides = {} } = {}) {
  const oldPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...oldPlatform, value: platform })
  t.after(() => Object.defineProperty(process, 'platform', oldPlatform))

  const screen = new EventEmitter()
  Object.assign(screen, {
    getAllDisplays: () => [display],
    getPrimaryDisplay: () => display
  })
  const addon = {
    preflight: t.mock.fn(() => true),
    prepare: t.mock.fn(async () => ({})),
    capture: t.mock.fn(async () => frame),
    ...overrides
  }
  const loadAddon = t.mock.fn(() => {
    if (loadError) throw loadError
    return addon
  })
  const createFromBitmap = t.mock.fn(() => nativeImage)
  const { tryCaptureScreen } = load('src/main/screen-capture-kit.ts', {
    electron: {
      app: { isPackaged: false, getAppPath: () => __dirname },
      nativeImage: { createFromBitmap },
      screen
    },
    'node:module': { createRequire: () => loadAddon },
    'node:os': { release: () => release }
  })

  return { addon, tryCaptureScreen, createFromBitmap, loadAddon, screen }
}

for (const [platform, release] of [
  ['win32', '10.0.26100'],
  ['darwin', '22.6.0']
]) {
  test(`ScreenCaptureKit uses the Electron fallback on ${platform} ${release}`, async (t) => {
    const { tryCaptureScreen, loadAddon } = fixture(t, { platform, release })

    assert.equal(await tryCaptureScreen(display, new AbortController().signal), undefined)
    assert.equal(loadAddon.mock.callCount(), 0)
  })
}

test('ScreenCaptureKit prepares once per display size and refreshes after a display change', async (t) => {
  const { addon, tryCaptureScreen, createFromBitmap, screen } = fixture(t)
  const { signal } = new AbortController()

  assert.equal(await tryCaptureScreen(display, signal), nativeImage)
  assert.equal(await tryCaptureScreen(display, signal), nativeImage)
  assert.deepEqual(
    addon.prepare.mock.calls.map((call) => call.arguments),
    [[7, 2, 2]]
  )
  assert.equal(addon.capture.mock.calls[0].arguments[0], addon.capture.mock.calls[1].arguments[0])
  assert.deepEqual(createFromBitmap.mock.calls[0].arguments, [frame.pixels, display.size])

  screen.emit('display-metrics-changed', {}, display, ['scaleFactor'])
  assert.equal(await tryCaptureScreen(display, signal), nativeImage)
  assert.equal(addon.prepare.mock.callCount(), 2)
  assert.notEqual(
    addon.capture.mock.calls[1].arguments[0],
    addon.capture.mock.calls[2].arguments[0]
  )

  assert.equal(await tryCaptureScreen({ ...display, id: 8 }, signal), nativeImage)
  assert.deepEqual(addon.prepare.mock.calls[2].arguments, [8, 2, 2])
  assert.notEqual(
    addon.capture.mock.calls[2].arguments[0],
    addon.capture.mock.calls[3].arguments[0]
  )
})

test('screen permission can become available without using a stale result', async (t) => {
  let allowed = false
  const preflight = t.mock.fn(() => allowed)
  const { addon, tryCaptureScreen } = fixture(t, { overrides: { preflight } })
  const { signal } = new AbortController()

  assert.equal(await tryCaptureScreen(display, signal), undefined)
  assert.equal(addon.prepare.mock.callCount(), 0)
  assert.equal(addon.capture.mock.callCount(), 0)

  allowed = true
  assert.equal(await tryCaptureScreen(display, signal), nativeImage)
  assert.equal(addon.capture.mock.callCount(), 1)
})

test('a missing app to exclude uses one fallback and can prepare a filter on the next capture', async (t) => {
  let ownAppListed = false
  const prepare = t.mock.fn(async () => (ownAppListed ? {} : null))
  const { addon, tryCaptureScreen } = fixture(t, { overrides: { prepare } })
  const { signal } = new AbortController()

  assert.equal(await tryCaptureScreen(display, signal), undefined)
  assert.equal(addon.capture.mock.callCount(), 0)

  ownAppListed = true
  assert.equal(await tryCaptureScreen(display, signal), nativeImage)
  assert.equal(prepare.mock.callCount(), 2)
  assert.equal(addon.capture.mock.callCount(), 1)
})

test('a missing native module uses the Electron fallback on later captures without loading again', async (t) => {
  const { tryCaptureScreen, loadAddon, addon } = fixture(t, {
    loadError: new Error('Native module unavailable')
  })
  const { signal } = new AbortController()

  assert.equal(await tryCaptureScreen(display, signal), undefined)
  assert.equal(await tryCaptureScreen(display, signal), undefined)
  assert.equal(loadAddon.mock.callCount(), 1)
  assert.equal(addon.prepare.mock.callCount(), 0)
})

test('an invalid ScreenCaptureKit buffer falls back before reaching Electron image conversion', async (t) => {
  t.mock.method(console, 'warn', () => undefined)
  const capture = t.mock.fn(async () => ({ ...frame, pixels: Buffer.alloc(4) }))
  const { tryCaptureScreen, createFromBitmap } = fixture(t, { overrides: { capture } })
  const { signal } = new AbortController()

  assert.equal(await tryCaptureScreen(display, signal), undefined)
  assert.equal(createFromBitmap.mock.callCount(), 0)
})

test('a display change discards an in-flight native frame', async (t) => {
  t.mock.method(console, 'warn', () => undefined)
  const pending = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const capture = t.mock.fn(() => {
    entered.resolve()
    return pending.promise
  })
  const { tryCaptureScreen, createFromBitmap, screen } = fixture(t, { overrides: { capture } })
  const attempt = tryCaptureScreen(display, new AbortController().signal)
  await entered.promise

  screen.emit('display-removed', {}, display)
  pending.resolve(frame)
  assert.equal(await attempt, undefined)
  assert.equal(createFromBitmap.mock.callCount(), 0)
})

test('a stalled capture falls back without stacking more native requests or using its late frame', async (t) => {
  t.mock.method(console, 'warn', () => undefined)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const capture = t.mock.fn(() => {
    entered.resolve()
    return pending.promise
  })
  const { tryCaptureScreen, createFromBitmap } = fixture(t, { overrides: { capture } })
  const { signal } = new AbortController()
  const first = tryCaptureScreen(display, signal)
  await entered.promise
  assert.equal(await tryCaptureScreen(display, signal), undefined)

  t.mock.timers.tick(1000)
  assert.equal(await first, undefined)
  assert.equal(await tryCaptureScreen(display, signal), undefined)
  assert.equal(capture.mock.callCount(), 1)

  pending.resolve(frame)
  await nextTurn()
  assert.equal(createFromBitmap.mock.callCount(), 0)
})

test('aborting the caller discards the native frame and rejects instead of falling back', async (t) => {
  const pending = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const capture = t.mock.fn(() => {
    entered.resolve()
    return pending.promise
  })
  const { tryCaptureScreen, createFromBitmap } = fixture(t, { overrides: { capture } })
  const controller = new AbortController()
  const screenshot = tryCaptureScreen(display, controller.signal)
  await entered.promise

  controller.abort()
  await assert.rejects(screenshot, { name: 'AbortError' })
  pending.resolve(frame)
  await nextTurn()
  assert.equal(createFromBitmap.mock.callCount(), 0)
})
