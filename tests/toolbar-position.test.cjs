const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function loadToolbar() {
  return load('src/main/toolbar-window.ts', {
    electron: { BrowserWindow: class {}, screen: {} },
    '@electron-toolkit/utils': { is: { dev: false } },
    './window-privacy': { registerStealthWindow: () => {} }
  })
}

function loadShortcuts() {
  const noop = () => {}
  return load('src/main/shortcuts.ts', {
    electron: {
      app: { hide: noop },
      globalShortcut: { register: () => true, unregister: noop, isRegistered: () => false },
      ipcMain: { handle: noop, on: noop },
      screen: { getAllDisplays: () => [] }
    },
    './window-privacy': { applyContentProtection: noop },
    './toolbar-window': {
      showToolbar: noop,
      hideToolbar: noop,
      setToolbarWanted: noop,
      reassertToolbarTopMost: noop,
      sendToToolbar: noop,
      setToolbarWidth: noop,
      setToolbarSuppressed: noop
    },
    './mini-bar-window': {
      showMiniBar: noop,
      hideMiniBar: noop,
      isMiniBarVisible: () => false,
      moveMiniBar: noop,
      updateMiniBarState: noop
    },
    './ai': {},
    './stream': {},
    './settings': {
      settings: {},
      getModeProfile: () => ({}),
      onSettingsChanged: noop
    },
    './state': { state: {}, setPageChangeHandler: noop, inModePage: () => true },
    './take-screenshot': { takeScreenshot: noop },
    './save-screenshot': { saveScreenshotToDisk: noop },
    './save-code': { copyAnswerManually: noop, handleFinishedAnswer: noop },
    './transcription': {
      getTranscriptionText: () => '',
      clearTranscriptionText: noop,
      onTranscriptionStart: noop,
      onTranscriptionError: noop,
      onTranscriptionEnd: noop
    },
    './region-picker': { pickCaptureRegion: noop, pickScreenshot: noop },
    './mobile-sync': {
      hasMobileViewers: () => false,
      markMobileDirty: noop,
      onMobileCommand: noop,
      onMobileViewersChanged: noop,
      pageMobile: noop,
      registerMobileSource: noop
    },
    './conversation': {
      clearConversation: noop,
      requestHint: noop,
      stopHints: noop
    }
  })
}

test('computeToolbarBounds places toolbar above main window when room exists', () => {
  const { computeToolbarBounds } = loadToolbar()
  const workArea = { x: 0, y: 33, width: 1470, height: 923 }
  const mainBounds = { x: 200, y: 233, width: 900, height: 670 }

  assert.deepEqual(computeToolbarBounds(mainBounds, workArea, 524), {
    x: 200,
    y: 185,
    width: 524,
    height: 44
  })
})

test('computeToolbarBounds flips toolbar below main window when touching top edge', () => {
  const { computeToolbarBounds } = loadToolbar()
  const workArea = { x: 0, y: 33, width: 1470, height: 923 }
  const mainBounds = { x: 200, y: 33, width: 900, height: 670 }

  assert.deepEqual(computeToolbarBounds(mainBounds, workArea, 494), {
    x: 200,
    y: 707,
    width: 494,
    height: 44
  })
})

test('computeToolbarBounds falls back to workArea bottom instead of covering header when full height', () => {
  const { computeToolbarBounds } = loadToolbar()
  const workArea = { x: 0, y: 33, width: 1470, height: 923 }
  const mainBounds = { x: 200, y: 33, width: 1193, height: 900 }

  assert.deepEqual(computeToolbarBounds(mainBounds, workArea, 494), {
    x: 200,
    y: 912,
    width: 494,
    height: 44
  })
})

test('computeToolbarBounds clamps horizontally and supports negative-y displays', () => {
  const { computeToolbarBounds } = loadToolbar()
  const upperDisplay = { x: 0, y: -1080, width: 1920, height: 1080 }
  const mainBounds = { x: 1700, y: -1080, width: 900, height: 670 }

  assert.deepEqual(computeToolbarBounds(mainBounds, upperDisplay, 524), {
    x: 1396,
    y: -406,
    width: 524,
    height: 44
  })
})

test('clampMovedPosition keeps title bar below top edge and above bottom edge', () => {
  const { clampMovedPosition } = loadShortcuts()
  const workAreas = [{ x: 0, y: 33, width: 1470, height: 923 }]
  const bounds = { x: 200, y: 100, width: 900, height: 670 }

  // Moving up stops cleanly at workArea.y instead of going negative under the menu bar
  assert.deepEqual(clampMovedPosition(bounds, 0, -200, workAreas), [200, 33])

  // Moving down keeps at least the header slice inside the display
  const nearBottom = { x: 200, y: 850, width: 900, height: 670 }
  assert.deepEqual(clampMovedPosition(nearBottom, 0, 200, workAreas), [200, 908])
})

test('clampMovedPosition preserves movement across stacked and side-by-side displays', () => {
  const { clampMovedPosition } = loadShortcuts()
  const stacked = [
    { x: 0, y: 33, width: 1470, height: 923 },
    { x: 0, y: -1080, width: 1920, height: 1080 }
  ]
  // Stacked display above allows moving upward across the boundary into negative Y
  assert.deepEqual(
    clampMovedPosition({ x: 200, y: 50, width: 900, height: 670 }, 0, -200, stacked),
    [200, -150]
  )
  // And still clamps at the top of the upper display
  assert.deepEqual(
    clampMovedPosition({ x: 200, y: -1000, width: 900, height: 670 }, 0, -200, stacked),
    [200, -1080]
  )

  const sideBySide = [
    { x: 0, y: 33, width: 1470, height: 923 },
    { x: 1470, y: 0, width: 1920, height: 1080 }
  ]
  // On the left display (macOS menu bar at y=33), clamps to 33
  assert.deepEqual(
    clampMovedPosition({ x: 200, y: 50, width: 900, height: 670 }, 0, -200, sideBySide),
    [200, 33]
  )
  // On the right display (y=0), clamps to 0
  assert.deepEqual(
    clampMovedPosition({ x: 1600, y: 50, width: 900, height: 670 }, 0, -200, sideBySide),
    [1600, 0]
  )
})
