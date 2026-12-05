const assert = require('node:assert/strict')
const { test } = require('node:test')
const load = require('./load-source.cjs')

const display = { id: 7, size: { width: 180, height: 90 } }
const otherDisplay = { id: 8, size: { width: 320, height: 160 } }
const area = { displayId: String(display.id), x: 0.25, y: 0, width: 0.5, height: 0.5 }

function image(t, content, size = display.size) {
  return {
    isEmpty: () => false,
    getSize: () => size,
    toPNG: t.mock.fn(() => Buffer.from(content))
  }
}

function fixture(
  t,
  {
    captureRegion = null,
    captureScreen = '',
    native = async () => undefined,
    sources = async () => []
  } = {}
) {
  const oldWindow = Object.getOwnPropertyDescriptor(global, 'mainWindow')
  global.mainWindow = { isDestroyed: () => false }
  t.after(() => {
    if (oldWindow) Object.defineProperty(global, 'mainWindow', oldWindow)
    else delete global.mainWindow
  })

  const tryCaptureScreen = t.mock.fn(native)
  const getSources = t.mock.fn(sources)
  const { takeScreenshot } = load('src/main/take-screenshot.ts', {
    electron: {
      desktopCapturer: { getSources },
      ipcMain: { handle: () => undefined },
      screen: {
        getAllDisplays: () => [display, otherDisplay],
        getCursorScreenPoint: () => ({ x: 1, y: 1 }),
        getDisplayNearestPoint: () => otherDisplay
      }
    },
    './screen-capture-kit': { tryCaptureScreen },
    './settings': { settings: { captureRegion, captureScreen } }
  })

  return { takeScreenshot, tryCaptureScreen, getSources }
}

test('a configured region pins the native capture and returns the cropped PNG as base64', async (t) => {
  const full = image(t, 'native full frame')
  const cropped = image(t, 'native crop', { width: 90, height: 45 })
  full.crop = t.mock.fn(() => cropped)
  const { takeScreenshot, tryCaptureScreen, getSources } = fixture(t, {
    captureRegion: area,
    captureScreen: String(otherDisplay.id),
    native: async () => full
  })

  assert.equal(await takeScreenshot(), Buffer.from('native crop').toString('base64'))
  assert.equal(tryCaptureScreen.mock.calls[0].arguments[0], display)
  assert.deepEqual(full.crop.mock.calls[0].arguments, [{ x: 45, y: 0, width: 90, height: 45 }])
  assert.equal(full.toPNG.mock.callCount(), 0)
  assert.equal(getSources.mock.callCount(), 0)
})

test('the Electron fallback takes the configured display even when its source is listed second', async (t) => {
  const target = image(t, 'configured monitor frame')
  const other = image(t, 'cursor monitor frame', otherDisplay.size)
  const { takeScreenshot, tryCaptureScreen, getSources } = fixture(t, {
    captureScreen: String(display.id),
    sources: async () => [
      { display_id: String(otherDisplay.id), thumbnail: other },
      { display_id: String(display.id), thumbnail: target }
    ]
  })

  assert.equal(await takeScreenshot(), Buffer.from('configured monitor frame').toString('base64'))
  assert.equal(tryCaptureScreen.mock.calls[0].arguments[0], display)
  assert.deepEqual(
    getSources.mock.calls.map((call) => call.arguments),
    [[{ types: ['screen'], thumbnailSize: display.size }]]
  )
  assert.equal(other.toPNG.mock.callCount(), 0)
})

test('the cursor determines the native display when the configured display disconnects', async (t) => {
  const target = image(t, 'cursor monitor frame', otherDisplay.size)
  const { takeScreenshot, tryCaptureScreen, getSources } = fixture(t, {
    captureScreen: '9',
    native: async () => target
  })

  assert.equal(await takeScreenshot(), Buffer.from('cursor monitor frame').toString('base64'))
  assert.equal(tryCaptureScreen.mock.calls[0].arguments[0], otherDisplay)
  assert.equal(getSources.mock.callCount(), 0)
})
