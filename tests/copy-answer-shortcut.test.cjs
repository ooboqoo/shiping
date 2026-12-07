const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup(t, initialSettings = {}) {
  const handlers = new Map()
  const registered = new Map()
  const sent = []
  const clipboardWrites = []
  const savedScreenshots = []
  let clipboardImpl = async (text) => {
    clipboardWrites.push(text)
  }
  const noop = () => {}
  const state = { inCoderPage: true, inConversationPage: false, inSettingsPage: false }
  let miniVisible = false
  let viewers = false
  let onPageChange = noop
  let onViewersChanged = noop
  let screenshotCounter = 0
  let pickedScreenshot = null
  const miniBarSender = { id: 'mini-bar' }

  const settings = {
    codeCopyToClipboard: false,
    clipboardContent: 'code',
    codeAutoSave: false,
    codeSaveDir: '',
    dashscopeApiKey: '',
    ...initialSettings
  }
  const { saveScreenshotToDisk } = load('src/main/save-screenshot.ts', {
    'node:fs/promises': {
      mkdir: async () => {},
      writeFile: async (_path, bytes) => savedScreenshots.push(bytes)
    },
    './settings': { settings, screenshotSaveDir: () => 'fixture-screenshots' }
  })

  const unconfiguredStream = () => {
    throw new Error('Unexpected stream call')
  }
  let solutionStreamFactory = unconfiguredStream
  let followUpStreamFactory = unconfiguredStream
  let generalStreamFactory = unconfiguredStream

  const window = {
    visible: true,
    isDestroyed: () => false,
    isVisible() {
      return this.visible
    },
    isFocused: () => false,
    focus: noop,
    getPosition: () => [100, 100],
    setPosition: noop,
    setOpacity: noop,
    setIgnoreMouseEvents: noop,
    setAlwaysOnTop: noop,
    moveTop: noop,
    hide() {
      this.visible = false
    },
    showInactive() {
      this.visible = true
    },
    show() {
      this.visible = true
    },
    webContents: {
      send: (channel, ...args) => {
        sent.push([channel, ...structuredClone(args)])
      }
    }
  }

  const previousWindow = global.mainWindow
  global.mainWindow = window
  t.after(() => {
    global.mainWindow = previousWindow
  })
  t.mock.method(global, 'setInterval', () => 1)
  t.mock.method(global, 'clearInterval', noop)

  // Advance performance.now by 1000ms per test call when checking multiple presses,
  // or keep real performance.now and test key repeat explicitly.
  const api = load('src/main/shortcuts.ts', {
    electron: {
      app: { hide: noop },
      ipcMain: { handle: (name, callback) => handlers.set(name, callback) },
      globalShortcut: {
        register: (key, cb) => {
          registered.set(key, cb)
          return true
        },
        unregister: (key) => {
          registered.delete(key)
        },
        isRegistered: (key) => registered.has(key)
      },
      screen: { getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920 } }] },
      clipboard: {
        writeText: (text) => clipboardImpl(text)
      }
    },
    './window-privacy': { applyContentProtection: noop },
    './toolbar-window': {
      showToolbar: noop,
      hideToolbar: noop,
      setToolbarWanted: noop,
      reassertToolbarTopMost: noop,
      sendToToolbar: noop,
      setToolbarSuppressed: noop,
      setToolbarWidth: noop
    },
    './mini-bar-window': {
      showMiniBar: () => {
        miniVisible = true
      },
      hideMiniBar: () => {
        miniVisible = false
      },
      isMiniBarVisible: () => miniVisible,
      miniBarModeOf: (sender) => (sender === miniBarSender ? 'screenshot' : null),
      moveMiniBar: noop,
      updateMiniBarState: noop
    },
    './take-screenshot': {
      takeScreenshot: async () => {
        const index = ++screenshotCounter
        return {
          png: Buffer.from(`original-${index}`).toString('base64'),
          preview: Buffer.from(`preview-${index}`).toString('base64')
        }
      }
    },
    './region-picker': {
      pickCaptureRegion: async () => null,
      pickScreenshot: async () => pickedScreenshot
    },
    './save-screenshot': { saveScreenshotToDisk },
    './ai': {
      getSolutionStream: (messages, signal, query) =>
        solutionStreamFactory(messages, signal, query),
      getFollowUpStream: (messages, question, signal) =>
        followUpStreamFactory(messages, question, signal),
      getGeneralStream: (messages, signal, query) => generalStreamFactory(messages, signal, query)
    },
    './conversation': { requestHint: () => true, stopHints: () => false, clearConversation: noop },
    './state': {
      state,
      inModePage: () => state.inCoderPage || state.inConversationPage,
      setPageChangeHandler: (fn) => {
        onPageChange = fn
      }
    },
    './settings': {
      settings,
      getModeProfile: () => ({ apiKey: 'test-key' }),
      onSettingsChanged: noop
    },
    './transcription': {
      getTranscriptionText: () => '',
      clearTranscriptionText: noop,
      onTranscriptionStart: noop,
      onTranscriptionEnd: noop,
      onTranscriptionError: noop
    },
    './mobile-sync': {
      hasMobileViewers: () => viewers,
      onMobileViewersChanged: (fn) => {
        onViewersChanged = fn
      },
      markMobileDirty: noop,
      pageMobile: noop,
      onMobileCommand: noop,
      registerMobileSource: noop
    }
  })

  const copyKey = 'CommandOrControl+Shift+C'
  handlers.get('initShortcuts')(null, {
    copyAnswer: { action: 'copyAnswer', key: copyKey },
    takeScreenshot: { action: 'takeScreenshot', key: 'CommandOrControl+Enter' },
    appendScreenshot: { action: 'appendScreenshot', key: 'CommandOrControl+Shift+Enter' },
    stopSolutionStream: { action: 'stopSolutionStream', key: 'CommandOrControl+.' },
    toggleMiniBar: { action: 'toggleMiniBar', key: 'CommandOrControl+Shift+H' },
    hideOrShowMainWindow: { action: 'hideOrShowMainWindow', key: 'CommandOrControl+H' }
  })

  let now = 1000
  const mockNow = t.mock.method(performance, 'now', () => {
    now += 1000
    return now
  })

  function countSent(channel) {
    return sent.filter(([ch]) => ch === channel).length
  }

  async function waitForSent(channel, previousCount, timeoutMs = 1000) {
    const deadline = Date.now() + timeoutMs
    while (countSent(channel) <= previousCount) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for IPC ${channel}`)
      await new Promise((r) => setTimeout(r, 1))
    }
  }

  async function press(key) {
    const cb = registered.get(key)
    assert.ok(cb, `Shortcut ${key} is not registered`)
    const prev = key === copyKey ? countSent('answer-copied') : 0
    cb()
    if (key === copyKey) await waitForSent('answer-copied', prev)
  }

  async function triggerAndWait(key, completionChannel) {
    const prev = countSent(completionChannel)
    const cb = registered.get(key)
    assert.ok(cb, `Shortcut ${key} is not registered`)
    cb()
    await waitForSent(completionChannel, prev)
  }

  return {
    api,
    handlers,
    miniBarSender,
    registered,
    sent,
    state,
    settings,
    clipboardWrites,
    savedScreenshots,
    mockNow,
    setClipboardImpl: (fn) => {
      clipboardImpl = fn
    },
    setSolutionStream: (fn) => {
      solutionStreamFactory = fn
    },
    setFollowUpStream: (fn) => {
      followUpStreamFactory = fn
    },
    setGeneralStream: (fn) => {
      generalStreamFactory = fn
    },
    setPickedScreenshot: (picked) => {
      pickedScreenshot = picked
    },
    setViewers: (watching) => {
      viewers = watching
      onViewersChanged()
    },
    pageChanged: () => onPageChange(),
    record: (enabled) => handlers.get('setShortcutRecording')(null, enabled),
    pressCopy: () => press(copyKey),
    triggerAndWait,
    countSent,
    waitForSent,
    lastCopiedEvent: () => sent.filter(([ch]) => ch === 'answer-copied').at(-1)?.[1],
    copyKey
  }
}

test('the gallery retains five previews while model history and saved images keep every original', async (t) => {
  const f = setup(t, { screenshotAutoSave: true })
  const modelImages = []
  async function* stream(messages) {
    modelImages.push(
      messages.flatMap(({ content }) =>
        Array.isArray(content)
          ? content.filter((part) => part.type === 'image').map(({ image }) => image)
          : []
      )
    )
    yield { kind: 'text', delta: 'answer' }
  }
  f.setSolutionStream(stream)
  f.setGeneralStream(stream)

  await f.triggerAndWait('CommandOrControl+Enter', 'solution-complete')
  for (let next = 2; next <= 6; next++) {
    await f.triggerAndWait('CommandOrControl+Shift+Enter', 'solution-complete')
  }

  const originals = Array.from({ length: 6 }, (_, index) => Buffer.from(`original-${index + 1}`))
  const previews = Array.from({ length: 6 }, (_, index) =>
    Buffer.from(`preview-${index + 1}`).toString('base64')
  )
  const gallery = f.sent.filter(([channel]) => channel === 'screenshots-updated')
  assert.equal(gallery.length, 6)
  assert.deepEqual(gallery[0], ['screenshots-updated', previews.slice(0, 1), 1])
  assert.deepEqual(gallery[4], ['screenshots-updated', previews.slice(0, 5), 5])
  assert.deepEqual(gallery[5], ['screenshots-updated', previews.slice(1), 6])
  assert.equal(f.countSent('screenshot-taken'), 0)
  assert.deepEqual(
    modelImages[0],
    originals.slice(0, 1).map((bytes) => bytes.toString('base64'))
  )
  assert.deepEqual(
    modelImages[5],
    originals.map((bytes) => bytes.toString('base64'))
  )
  assert.deepEqual(f.savedScreenshots, originals)
})

test('a snip held for a question keeps the full dialog image and the gallery gets its preview', async (t) => {
  const f = setup(t, { screenshotAutoSave: true })
  const bytes = Buffer.from('original snip')
  const png = bytes.toString('base64')
  const preview = Buffer.from('preview snip').toString('base64')
  f.setPickedScreenshot({ screenshot: { png, preview }, ask: true })
  f.setSolutionStream(async function* ([message]) {
    assert.equal(message.content.find(({ type }) => type === 'image').image, png)
    yield { kind: 'text', delta: 'answer' }
  })

  f.api.runShortcutAction('snipScreenshot')
  await f.waitForSent('snip-question', 0)
  assert.deepEqual(
    f.sent.find(([channel]) => channel === 'snip-question'),
    ['snip-question', { image: png, append: false }]
  )
  assert.equal(f.countSent('screenshots-updated'), 0)
  assert.deepEqual(f.savedScreenshots, [])

  f.handlers.get('sendSnipQuestion')(null, 'Question')
  await f.waitForSent('solution-complete', 0)
  assert.deepEqual(
    f.sent.find(([channel]) => channel === 'screenshots-updated'),
    ['screenshots-updated', [preview], 1]
  )
  assert.deepEqual(f.savedScreenshots, [bytes])
})

test('copyAnswer scope is live only on screenshot page when visible/miniBar/mobile-viewed and not recording', (t) => {
  const f = setup(t)
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), true)

  // Recording disables shortcuts on settings page
  f.state.inCoderPage = false
  f.state.inSettingsPage = true
  f.pageChanged()
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), false)

  // Conversation page disables screenshot shortcut
  f.state.inSettingsPage = false
  f.state.inConversationPage = true
  f.pageChanged()
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), false)

  // Back to screenshot page, hidden window without viewers releases it
  f.state.inConversationPage = false
  f.state.inCoderPage = true
  f.pageChanged()
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), true)

  f.api.hideMainWindow()
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), false)

  // With phones watching, screenshot page actions stay live even while hidden
  f.setViewers(true)
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), true)
  f.setViewers(false)
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), false)

  // Mini bar keeps it live, shortcut recording releases it
  f.api.revealMainWindow(global.mainWindow)
  f.registered.get('CommandOrControl+Shift+H')()
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), true)

  f.state.inSettingsPage = true
  f.record(true)
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), false)
  f.record(false)
  f.state.inSettingsPage = false
  assert.equal(!!f.api.registeredShortcut('copyAnswer'), true)
})

test('copyAnswer is not repeatable within 600ms and handles empty/error states', async (t) => {
  const f = setup(t)
  await f.pressCopy()
  assert.deepEqual(f.clipboardWrites, [])
  assert.deepEqual(f.lastCopiedEvent(), { ok: false, reason: 'empty' })

  f.setSolutionStream(async function* () {
    yield { kind: 'text', delta: '```js\nconsole.log(1)\n```' }
  })
  await f.triggerAndWait('CommandOrControl+Enter', 'solution-complete')

  // Freeze performance.now step < 600ms to verify key-repeat suppression
  f.mockNow.mock.mockImplementation(() => 5000)
  await f.pressCopy()
  const countAfterFirst = f.clipboardWrites.length
  f.registered.get(f.copyKey)()
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(f.clipboardWrites.length, countAfterFirst)

  // Restore advancing time and verify clipboard write error payload
  let nextNow = 10000
  f.mockNow.mock.mockImplementation(() => {
    nextNow += 1000
    return nextNow
  })
  f.setClipboardImpl(async () => {
    throw new Error('denied')
  })
  await f.pressCopy()
  assert.deepEqual(f.lastCopiedEvent(), { ok: false, reason: 'error' })
})

test('copyAnswer copies streaming, reasoning-excluded, stopped, and completed answers', async (t) => {
  const f = setup(t, { clipboardContent: 'code' })
  const gate = deferred()

  f.setSolutionStream(async function* () {
    yield { kind: 'reasoning', delta: '```python\nignored_reasoning()\n```\nthinking...' }
    yield { kind: 'text', delta: '思路如下：\n```python\ndef solve():\n    return 42' }
    await gate.promise
    yield { kind: 'text', delta: '\n```\n完成。' }
  })

  const prevChunk = f.countSent('solution-chunk')
  const prevStopped = f.countSent('solution-stopped')
  f.registered.get('CommandOrControl+Enter')()
  await f.waitForSent('solution-chunk', prevChunk)

  // During streaming: reasoning is ignored, partial code block (unterminated fence) is copied
  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'def solve():\n    return 42')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'code' })

  // Stop stream mid-way -> partial answer stays copyable
  f.registered.get('CommandOrControl+.')()
  gate.resolve()
  await f.waitForSent('solution-stopped', prevStopped)

  f.settings.clipboardContent = 'answer'
  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), '思路如下：\n```python\ndef solve():\n    return 42')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'answer' })
})

test('copyAnswer supports completed fallback, round-2 isolation, round-1 fallback before text, and reset on new screenshot', async (t) => {
  const f = setup(t, { clipboardContent: 'code' })

  // Round 1: answer without code block -> fallback
  f.setSolutionStream(async function* () {
    yield { kind: 'text', delta: 'Round 1 explanation only' }
  })
  await f.triggerAndWait('CommandOrControl+Enter', 'solution-complete')

  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'Round 1 explanation only')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'fallback' })

  // Round 2 follow-up: still reasoning, no text yet -> falls back to Round 1
  const round2Gate = deferred()
  f.setFollowUpStream(async function* () {
    yield { kind: 'reasoning', delta: 'thinking round 2' }
    await round2Gate.promise
    yield { kind: 'text', delta: 'Round 2:\n```ts\nconst x = 2\n```' }
  })
  const prevReasoning = f.countSent('reasoning-chunk')
  const prevRound2Complete = f.countSent('solution-complete')
  const followUpPromise = f.handlers.get('sendFollowUpQuestion')(null, 'follow up')
  await f.waitForSent('reasoning-chunk', prevReasoning)

  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'Round 1 explanation only')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'fallback' })

  // Round 2 streams text -> copies ONLY Round 2 (no Round 1, no ---)
  round2Gate.resolve()
  await followUpPromise
  await f.waitForSent('solution-complete', prevRound2Complete)

  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'const x = 2')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'code' })

  f.settings.clipboardContent = 'answer'
  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'Round 2:\n```ts\nconst x = 2\n```')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'answer' })

  // Round 3 appendScreenshot: errors before emitting any text -> falls back to Round 2
  f.setGeneralStream(async function* () {
    yield { kind: 'reasoning', delta: 'still thinking' }
    throw new Error('network down')
  })
  await f.triggerAndWait('CommandOrControl+Shift+Enter', 'solution-error')
  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'Round 2:\n```ts\nconst x = 2\n```')

  // Round 4 appendScreenshot: errors after emitting partial text -> copies Round 4 partial text
  f.setGeneralStream(async function* () {
    yield { kind: 'text', delta: 'Partial round 4' }
    throw new Error('stream dropped')
  })
  await f.triggerAndWait('CommandOrControl+Shift+Enter', 'solution-error')
  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'Partial round 4')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'answer' })

  // New screenshot resets everything -> empty before new round emits text
  const newRoundGate = deferred()
  f.setSolutionStream(async function* () {
    yield { kind: 'reasoning', delta: 'new question thinking' }
    await newRoundGate.promise
    yield { kind: 'text', delta: 'Brand new answer' }
  })
  const prevNewReasoning = f.countSent('reasoning-chunk')
  const prevNewComplete = f.countSent('solution-complete')
  f.registered.get('CommandOrControl+Enter')()
  await f.waitForSent('reasoning-chunk', prevNewReasoning)

  await f.pressCopy()
  assert.deepEqual(f.lastCopiedEvent(), { ok: false, reason: 'empty' })

  newRoundGate.resolve()
  await f.waitForSent('solution-complete', prevNewComplete)
  await f.pressCopy()
  assert.equal(f.clipboardWrites.at(-1), 'Brand new answer')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'answer' })
})

test('useShortcutsStore merges copyAnswer onto persisted v5 shortcuts without bumping version', () => {
  const saved = new Map([
    [
      'interview-coder-shortcuts',
      JSON.stringify({
        state: {
          shortcuts: {
            takeScreenshot: {
              action: 'takeScreenshot',
              key: 'CommandOrControl+1',
              defaultKey: 'CommandOrControl+Enter',
              category: 'Screenshot'
            }
          }
        },
        version: 5
      })
    ]
  ])
  const previousStorage = global.localStorage
  global.localStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key)
  }
  try {
    for (const [isMac, expectedKey] of [
      [false, 'CommandOrControl+Shift+C'],
      [true, 'Alt+Shift+C']
    ]) {
      const { useShortcutsStore } = load('src/renderer/src/lib/store/shortcuts.ts', {
        '../utils/env': {
          isMac,
          platformAlt: isMac ? 'Alt' : 'CommandOrControl'
        }
      })
      const { shortcuts } = useShortcutsStore.getState()
      assert.equal(shortcuts.takeScreenshot.key, 'CommandOrControl+1')
      assert.deepEqual(shortcuts.copyAnswer, {
        action: 'copyAnswer',
        key: expectedKey,
        defaultKey: expectedKey,
        category: 'Screenshot'
      })
    }
  } finally {
    if (previousStorage === undefined) delete global.localStorage
    else global.localStorage = previousStorage
  }
})

test('copyAnswer is an opt-in screenshot toolbar button and triggerAction respects mode and mini bar', async (t) => {
  const { TOOLBAR_LAYOUT, MINI_BAR_LAYOUT, toolbarActions } = load('src/shared/toolbar.ts')

  const screenshotSlot = TOOLBAR_LAYOUT.screenshot.find((slot) => slot.action === 'copyAnswer')
  assert.deepEqual(screenshotSlot, { action: 'copyAnswer', defaultOn: false })
  assert.equal(
    TOOLBAR_LAYOUT.conversation.some((slot) => slot.action === 'copyAnswer'),
    false
  )
  assert.equal(MINI_BAR_LAYOUT.screenshot.includes('copyAnswer'), false)
  assert.equal(MINI_BAR_LAYOUT.conversation.includes('copyAnswer'), false)
  assert.equal(toolbarActions('screenshot', {}).includes('copyAnswer'), false)
  assert.equal(
    toolbarActions('screenshot', { screenshot: { copyAnswer: true } }).includes('copyAnswer'),
    true
  )

  const f = setup(t)
  f.setSolutionStream(async function* () {
    yield { kind: 'text', delta: 'Here:\n```py\nprint(42)\n```' }
  })
  await f.triggerAndWait('CommandOrControl+Enter', 'solution-complete')

  // Status bar / overlay toolbar click on screenshot page copies and emits answer-copied
  const prevCount = f.countSent('answer-copied')
  const okScreenshot = f.handlers.get('triggerAction')({ sender: { id: 'main' } }, 'copyAnswer')
  assert.equal(okScreenshot, true)
  await f.waitForSent('answer-copied', prevCount)
  assert.equal(f.clipboardWrites.at(-1), 'print(42)')
  assert.deepEqual(f.lastCopiedEvent(), { ok: true, kind: 'code' })

  // Mini bar never offers copyAnswer
  const okMiniBar = f.handlers.get('triggerAction')({ sender: f.miniBarSender }, 'copyAnswer')
  assert.equal(okMiniBar, false)

  // Conversation mode does not offer copyAnswer
  f.state.inCoderPage = false
  f.state.inConversationPage = true
  f.pageChanged()
  const okConversation = f.handlers.get('triggerAction')({ sender: { id: 'main' } }, 'copyAnswer')
  assert.equal(okConversation, false)
})
