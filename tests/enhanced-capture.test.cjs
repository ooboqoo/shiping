const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const load = require('./load-source.cjs')

const noop = () => undefined

const LEFT = { id: 1, bounds: { x: 0, y: 0, width: 4, height: 2 }, size: { width: 4, height: 2 } }
const RIGHT = { id: 3, bounds: { x: 4, y: 0, width: 6, height: 4 }, size: { width: 6, height: 4 } }

class Window extends EventEmitter {
  opacity = 0.8
  visible = true
  constructor(bounds) {
    super()
    this.bounds = bounds
  }
  isDestroyed = () => false
  isVisible = () => this.visible
  getBounds = () => this.bounds
  getOpacity = () => this.opacity
  setOpacity = (opacity) => (this.opacity = opacity)
  setContentProtection = noop
  setTitle = noop
}

const image = (width, height) => ({
  getSize: () => ({ width, height }),
  isEmpty: () => false,
  resize: (size) => image(size.width, size.height),
  toPNG: () => Buffer.from(`${width}x${height}`)
})

function frame(id, width, height) {
  const header = Buffer.alloc(12)
  header.writeUInt32LE(id, 0)
  header.writeUInt32LE(width, 4)
  header.writeUInt32LE(height, 8)
  return Buffer.concat([header, Buffer.alloc(width * height * 4)])
}

/** `helper` answers each run of the native helper: a Buffer of frames, or an Error */
function setup(helper) {
  const calls = { helper: [], ordinary: 0, sent: [], duringCapture: [] }
  const windows = [new Window({ x: 1, y: 1, width: 2, height: 1 })]
  const settings = { enhancedCapture: true, captureRegion: null, captureScreen: '1' }
  const mocks = {
    electron: {
      ipcMain: { handle: noop },
      screen: {
        getAllDisplays: () => [LEFT, RIGHT],
        getCursorScreenPoint: () => ({ x: 0, y: 0 }),
        getDisplayNearestPoint: () => LEFT
      },
      nativeImage: { createFromBitmap: (_buffer, { width, height }) => image(width, height) },
      desktopCapturer: {
        getSources: async () => {
          calls.ordinary++
          return [LEFT, RIGHT].map((d) => ({
            display_id: String(d.id),
            thumbnail: image(d.size.width, d.size.height)
          }))
        }
      }
    },
    'node:child_process': {
      execFile: (file, args, _options, done) => {
        calls.helper.push(args)
        calls.file = file
        calls.duringCapture.push(windows.map((w) => w.opacity))
        const answer = helper(args)
        setImmediate(() =>
          answer instanceof Error
            ? done(answer, Buffer.alloc(0), Buffer.from(answer.message))
            : done(null, answer, Buffer.alloc(0))
        )
      }
    },
    './settings': { settings }
  }
  const cache = new Map()
  const privacy = load('src/main/window-privacy.ts', mocks, cache)
  const capture = load('src/main/take-screenshot.ts', mocks, cache)
  for (const window of windows) privacy.registerStealthWindow(window, '')
  global.mainWindow = {
    isDestroyed: () => false,
    webContents: { send: (channel) => calls.sent.push(channel) }
  }
  const shoot = async () => Buffer.from(await capture.takeScreenshot(), 'base64').toString()
  return { calls, settings, windows, privacy, capture, shoot }
}

const platform = Object.getOwnPropertyDescriptor(process, 'platform')
const setPlatform = (value) => Object.defineProperty(process, 'platform', { ...platform, value })
const consoleError = console.error
beforeEach(() => {
  setPlatform('darwin')
  console.error = noop
})
afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
  console.error = consoleError
  delete global.mainWindow
})

test('off, and on Windows, the ordinary capture is untouched', async () => {
  const off = setup(() => assert.fail('the helper must not run'))
  off.settings.enhancedCapture = false
  assert.equal(await off.shoot(), '4x2')
  assert.equal(off.calls.ordinary, 1)

  setPlatform('win32')
  const windows = setup(() => assert.fail('the helper must not run'))
  assert.equal(await windows.shoot(), '4x2')
  assert.deepEqual(windows.calls.sent, [])
})

test('it is off by default', () => {
  const { settings } = load('src/main/settings.ts', {
    electron: { ipcMain: { handle: noop } },
    './toolbar-window': {},
    './mini-bar-window': {},
    './window-privacy': {}
  })
  assert.equal(settings.enhancedCapture, false)
})

test('captures only the screen asked for, scaled to its DIP size, own windows out of sight', async () => {
  const { calls, windows, shoot } = setup(() => frame(1, 8, 4))
  assert.equal(await shoot(), '4x2')
  assert.deepEqual(calls.helper, [['1']])
  assert.equal(calls.ordinary, 0)
  assert.deepEqual(calls.duringCapture, [[0]])
  assert.equal(windows[0].opacity, 0.8)
})

test('several screens keep their own frame and are never scaled up', async () => {
  const { capture } = setup(() => Buffer.concat([frame(1, 8, 4), frame(3, 12, 8)]))
  const sources = await capture.captureScreens({ width: 12, height: 8 }, [LEFT, RIGHT])
  assert.deepEqual(
    [LEFT, RIGHT].map((d) => capture.findScreenSource(sources, d).thumbnail.getSize()),
    [
      { width: 8, height: 4 },
      { width: 12, height: 8 }
    ]
  )
})

test('any failure falls back to the ordinary capture, told once until it works again', async () => {
  const answers = [
    new Error('no screen recording permission'),
    frame(1, 8, 4).subarray(0, 40), // cut off
    frame(3, 12, 8), // another screen
    frame(1, 8, 4),
    new Error('timed out waiting for a frame')
  ]
  const { calls, windows, shoot } = setup(() => answers.shift())
  for (let i = 0; i < 3; i++) {
    assert.equal(await shoot(), '4x2')
    assert.equal(windows[0].opacity, 0.8)
  }
  assert.equal(calls.ordinary, 3)
  assert.deepEqual(calls.sent, ['enhanced-capture-failed'])
  await shoot()
  await shoot()
  assert.equal(calls.sent.length, 2)
})

test('concealing leaves alone what is not in the way', () => {
  const { privacy, windows } = setup()
  const add = (bounds, props) => {
    const window = Object.assign(new Window(bounds), props)
    privacy.registerStealthWindow(window, '')
    return window
  }
  const elsewhere = add({ x: 5, y: 0, width: 2, height: 2 })
  const hidden = add({ x: 0, y: 0, width: 2, height: 2 }, { visible: false })

  // Overlapping captures: back only after the last one
  const first = privacy.concealWindows([LEFT.bounds])
  const second = privacy.concealWindows([LEFT.bounds])
  assert.deepEqual([windows[0].opacity, elsewhere.opacity, hidden.opacity], [0, 0.8, 0.8])
  first()
  assert.equal(windows[0].opacity, 0)
  second()
  assert.equal(windows[0].opacity, 0.8)

  // An opacity set during the capture is not overwritten
  const third = privacy.concealWindows([LEFT.bounds])
  windows[0].opacity = 0.5
  third()
  assert.equal(windows[0].opacity, 0.5)

  // With stealth off the app's windows belong in captures
  privacy.setStealthEnabled(false)
  privacy.concealWindows([LEFT.bounds])()
  privacy.concealWindows([LEFT.bounds])
  assert.equal(windows[0].opacity, 0.5)
})
