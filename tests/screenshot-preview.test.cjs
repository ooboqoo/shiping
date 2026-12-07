const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

const display = { id: 1, size: { width: 1600, height: 900 } }

function bitmap(width, height, label = 'capture') {
  return {
    getSize: () => ({ width, height }),
    isEmpty: () => false,
    toPNG: () => Buffer.from(`${label} ${width}x${height}`),
    resize: ({ width, height }) => bitmap(width, height, label),
    crop: ({ x, y, width, height }) => bitmap(width, height, `${label} at ${x},${y}`)
  }
}

const base64 = (text) => Buffer.from(text).toString('base64')

function loadCapture(t, image, captureRegion = null) {
  const previousWindow = global.mainWindow
  global.mainWindow = { isDestroyed: () => false }
  t.after(() => {
    global.mainWindow = previousWindow
  })
  return load('src/main/take-screenshot.ts', {
    electron: {
      desktopCapturer: {
        getSources: async () => [{ display_id: String(display.id), thumbnail: image }]
      },
      ipcMain: { handle: () => {} },
      screen: { getAllDisplays: () => [display] }
    },
    './settings': { settings: { captureScreen: String(display.id), captureRegion } }
  })
}

test('a full-screen screenshot encodes its original PNG and a proportional gallery preview', async (t) => {
  const { takeScreenshot } = loadCapture(t, bitmap(1600, 900))

  assert.deepEqual(await takeScreenshot(), {
    png: base64('capture 1600x900'),
    preview: base64('capture 320x180')
  })
})

test('a screenshot already smaller than the preview limit keeps its original pixels', async (t) => {
  const image = bitmap(120, 80)
  t.mock.method(image, 'resize')
  t.mock.method(image, 'toPNG')
  const { takeScreenshot } = loadCapture(t, image)

  assert.deepEqual(await takeScreenshot(), {
    png: base64('capture 120x80'),
    preview: base64('capture 120x80')
  })
  assert.equal(image.resize.mock.callCount(), 0)
  assert.equal(image.toPNG.mock.callCount(), 1)
})

test('configured capture regions and one-off selections preview their cropped area', async (t) => {
  const area = { x: 0.1, y: 0.2, width: 0.4, height: 0.5 }
  const { takeScreenshot, cropScreenshot } = loadCapture(t, bitmap(1600, 900), {
    ...area,
    displayId: String(display.id)
  })
  const snip = cropScreenshot(bitmap(3200, 1800), display, area)

  assert.deepEqual(await takeScreenshot(), {
    png: base64('capture at 160,180 640x450'),
    preview: base64('capture at 160,180 320x225')
  })
  assert.deepEqual(snip, {
    png: base64('capture at 320,360 640x450'),
    preview: base64('capture at 320,360 320x225')
  })
})
