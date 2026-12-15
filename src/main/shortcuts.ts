import { app, globalShortcut, ipcMain, screen } from 'electron'
import type { BrowserWindow } from 'electron'
import type { ModelMessage } from 'ai'
import { applyContentProtection } from './window-privacy'
import { isWaylandSession, PortalShortcuts } from './wayland-shortcuts'
import { ensureDesktopEntry } from './linux-desktop'
import { clampMovedPosition } from './window-bounds'
import {
  showToolbar,
  hideToolbar,
  setToolbarWanted,
  reassertToolbarTopMost,
  sendToToolbar,
  setToolbarWidth,
  setToolbarSuppressed
} from './toolbar-window'
import {
  MINI_BAR_LAYOUT,
  TOOLBAR_LAYOUT,
  toolbarActions,
  toolbarWidth,
  type ToolbarActionName
} from '../shared/toolbar'
import type { AppMode } from '../shared/api-profile'
import { voiceApiKey, voiceKeyLabel } from '../shared/transcription'
import {
  showMiniBar,
  hideMiniBar,
  isMiniBarVisible,
  miniBarModeOf,
  moveMiniBar,
  updateMiniBarState
} from './mini-bar-window'
import { takeScreenshot } from './take-screenshot'
import { pickCaptureRegion, pickScreenshot } from './region-picker'
import type { CaptureRegion } from '../shared/capture-region'
import { saveScreenshotToDisk } from './save-screenshot'
import { copyAnswerManually, handleFinishedAnswer } from './save-code'
import { getSolutionStream, getFollowUpStream, getGeneralStream } from './ai'
import { state, setPageChangeHandler, inModePage } from './state'
import { settings, getModeProfile, onSettingsChanged } from './settings'
import {
  getTranscriptionText,
  clearTranscriptionText,
  onTranscriptionStart,
  onTranscriptionError,
  onTranscriptionEnd
} from './transcription'
import { consumeStream, extractErrorMessage, isImageInputRefused } from './stream'
import type { StreamChunk } from './stream'
import { requestHint, stopHints, clearConversation } from './conversation'
import {
  hasMobileViewers,
  markMobileDirty,
  onMobileCommand,
  onMobileViewersChanged,
  pageMobile,
  registerMobileSource
} from './mobile-sync'
import type { MobileAnswer, MobileCommand, MobileCommandResult } from '../shared/mobile'

/**
 * `registered`: the key is held now. `available`: free, but not held, the
 * action having nothing to do at the moment (see `isShortcutLive`) or no key.
 * `failed`: another app holds the key, so pressing it never reaches this one
 */
type ShortcutStatus = 'registered' | 'failed' | 'available'

export type Shortcut = {
  action: string
  /** Empty when the user cleared it: the action then has no key */
  key: string
  status: ShortcutStatus
  registeredKeys: string[]
}

const MOVE_STEP = 200
/** Opacity delta per shortcut press, matching the settings slider step */
const OPACITY_STEP = 0.05
const shortcuts: Record<string, Shortcut> = {}

/**
 * Wayland delivers global keys through the XDG GlobalShortcuts portal; X11
 * grabs do not cross over, XWayland included. `app.isPackaged` is a boolean in
 * Electron and absent from the test harness's app stub, which keeps the portal
 * (and its D-Bus connection) out of the tests.
 */
const portalMode =
  process.platform === 'linux' && isWaylandSession() && typeof app.isPackaged === 'boolean'
let portal: PortalShortcuts | null = null
let portalBound = new Set<string>()
let portalReady = false
let portalSignature = ''
let portalTimer: NodeJS.Timeout | null = null
/** The portal refused (old portal, consent dismissed): let Electron try instead */
let portalFallback = false
let desktopEntryReady = false

function usingPortal(): boolean {
  return portalMode && !portalFallback
}

/**
 * Windows repeats a held global shortcut at the keyboard's auto-repeat rate:
 * Chromium registers it without MOD_NOREPEAT, and the callback cannot tell a
 * repeat from a press. So a press within KEY_REPEAT_GAP of the previous one is
 * taken as a repeat and dropped, and it extends the gap: holding the keys, or a
 * key stuck down, fires the action once. The gap outlasts Windows' default
 * 500ms delay before the first repeat. Only actions that step something repeat.
 */
const KEY_REPEAT_GAP = 600
const REPEATABLE_ACTIONS = new Set([
  'moveMainWindowUp',
  'moveMainWindowDown',
  'moveMainWindowLeft',
  'moveMainWindowRight',
  'pageUp',
  'pageDown',
  'increaseOpacity',
  'decreaseOpacity'
])
const lastShortcutAt: Record<string, number> = {}

function isKeyRepeat(action: string): boolean {
  if (REPEATABLE_ACTIONS.has(action)) return false
  const now = performance.now()
  const last = lastShortcutAt[action]
  lastShortcutAt[action] = now
  return last !== undefined && now - last < KEY_REPEAT_GAP
}

type AbortReason = 'user' | 'new-request'

interface StreamContext {
  controller: AbortController
  reason: AbortReason | null
}

let currentStreamContext: StreamContext | null = null
/**
 * Bumped by every screenshot request and by stop. A capture takes up to a
 * second and Electron hands every request made meanwhile the same capture, so
 * only the newest request, if not stopped, goes on to ask the AI.
 */
let screenshotRequestId = 0

// Conversation history tracking
let conversationMessages: ModelMessage[] = []
/** Streamed text of the active screenshot round (never reasoning, no `---` separators) */
let currentRoundAnswer = ''
let recentScreenshots: string[] = [] // 最近截图，水平预览 (限5张)
/** Every screenshot in the current conversation, including the ones dropped from the preview */
let screenshotCount = 0
let hasAppendSeparator = false

/**
 * Answer text for the manual copy shortcut: the active round's text (even while
 * streaming, or after abort/error), falling back to the latest completed round
 * while a follow-up / append round has not emitted any text yet.
 */
function getCopyableAnswer(): string {
  if (currentRoundAnswer.trim()) return currentRoundAnswer
  for (let i = conversationMessages.length - 1; i >= 0; i--) {
    const message = conversationMessages[i]
    if (
      message.role === 'assistant' &&
      typeof message.content === 'string' &&
      message.content.trim()
    ) {
      return message.content
    }
  }
  return ''
}

/** The answer as the phones see it: the same text the page accumulates from the chunks */
const mobileAnswer: MobileAnswer = { id: 0, status: 'idle', text: '', screenshots: 0 }
registerMobileSource('screenshot', () => ({ ...mobileAnswer }))

function updateMobileAnswer(patch: Partial<MobileAnswer>) {
  Object.assign(mobileAnswer, patch)
  markMobileDirty()
}

/** Part of the answer, for the page and the phones alike */
function sendAnswerChunk(mainWindow: BrowserWindow, text: string) {
  if (!mainWindow.isDestroyed()) mainWindow.webContents.send('solution-chunk', text)
  updateMobileAnswer({ text: mobileAnswer.text + text })
}

const FRONT_REASSERT_DURATION = 8000
const FRONT_REASSERT_INTERVAL = 100
const FRONT_RELATIVE_LEVEL = 100
const BACKGROUND_GUARD_INTERVAL = 2000
let frontReassertTimer: NodeJS.Timeout | null = null
let backgroundGuardTimer: NodeJS.Timeout | null = null
let isWindowSoftHidden = false
let softHiddenPosition: [number, number] | null = null

/**
 * The window is up because 框选识别 showed its answer, and still has the
 * keyboard. The pick took it from the app the user was in, so the window keeps
 * it: Esc hides the window (the page shows it as Esc 隐藏窗口), and hiding
 * hands the keyboard back. It ends the moment the window loses the keyboard or
 * is hidden, so Esc never hides a window the user is not looking at. Any other
 * way the window is shown keeps the overlay's rule of never taking focus, and
 * leaves Esc alone
 */
let snipSession = false

function setSnipSession(active: boolean): void {
  if (snipSession === active) return
  snipSession = active
  const mainWindow = global.mainWindow
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('snip-session', active)
}

/**
 * A 框选 screenshot held back while the user writes a question about it
 * (`snipMode` 'ask', or Shift held as the drag ended with 'send'). The page shows it with a question box and
 * sends it with `sendSnipQuestion`; until then the conversation on screen and
 * any answer still streaming are left alone, so a cancel changes nothing.
 * Any other screenshot sent meanwhile replaces it, and so does leaving the page
 */
let pendingSnip: { image: string; append: boolean } | null = null

function setPendingSnip(next: typeof pendingSnip): void {
  if (!pendingSnip && !next) return
  pendingSnip = next
  const mainWindow = global.mainWindow
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('snip-question', next)
}

/**
 * Give the keyboard back to the app the user was in, after hiding a window
 * that had it (`hadFocus`, read before hiding: a hidden window is never
 * focused). A window without it changes nothing: the app in front keeps it.
 * macOS hands it back when the app hides, the window being hidden already.
 * Windows' blur() hands the foreground to the next visible window in z-order,
 * which for a top-most window is the taskbar, so the window, parked
 * off-screen, first leaves the top-most band; showing it again re-raises it
 */
function returnFocus(window: BrowserWindow, hadFocus: boolean): void {
  if (!hadFocus || window.isDestroyed()) return
  if (process.platform === 'darwin') {
    app.hide()
    return
  }
  window.setAlwaysOnTop(false)
  window.blur()
}

/**
 * Reassert always-on-top. `aggressive` also calls moveTop() which
 * brings the window above everything — only use on explicit user actions
 * (show, screenshot, etc.) to avoid disturbing interaction with other apps.
 */
function applyTopMost(win: BrowserWindow, aggressive = true) {
  if (!win || win.isDestroyed()) return
  win.setAlwaysOnTop(true, 'screen-saver', FRONT_RELATIVE_LEVEL)
  if (aggressive) win.moveTop()

  if (state.ignoreMouse) {
    reassertToolbarTopMost(FRONT_RELATIVE_LEVEL + 1, aggressive)
  }
}

/**
 * Start a persistent low-frequency background guard that continuously
 * re-asserts always-on-top while the window is visible.
 * Uses the non-aggressive variant so it won't steal focus or
 * interfere with the user's interaction with other windows.
 */
function startBackgroundGuard(window: BrowserWindow) {
  if (backgroundGuardTimer) return // already running
  backgroundGuardTimer = setInterval(() => {
    if (!window || window.isDestroyed() || !window.isVisible()) {
      stopBackgroundGuard()
      return
    }
    applyTopMost(window, false)
  }, BACKGROUND_GUARD_INTERVAL)
}

function stopBackgroundGuard() {
  if (backgroundGuardTimer) {
    clearInterval(backgroundGuardTimer)
    backgroundGuardTimer = null
  }
}

function stopFrontReassert() {
  if (frontReassertTimer) {
    clearInterval(frontReassertTimer)
    frontReassertTimer = null
  }
}

/**
 * Soft-hide parks the window here and puts it back by position alone. Its size
 * is never read and rewritten: on Windows the DIP <-> pixel conversion encloses
 * in both directions, so every such round trip would hand back a slightly
 * larger window (see toolbar-window.ts).
 */
function getOffscreenPosition(): [number, number] {
  const displays = screen.getAllDisplays()
  const maxRight = Math.max(...displays.map((display) => display.bounds.x + display.bounds.width))
  const topMost = Math.min(...displays.map((display) => display.bounds.y))

  return [maxRight + 2000, topMost]
}

function softHideWindow(window: BrowserWindow) {
  if (isWindowSoftHidden || window.isDestroyed()) return

  stopFrontReassert()
  stopBackgroundGuard()
  softHiddenPosition = window.getPosition() as [number, number]
  isWindowSoftHidden = true

  window.setOpacity(0)
  window.setIgnoreMouseEvents(true)
  window.setPosition(...getOffscreenPosition())
  hideToolbar()
  syncShortcuts()
}

function restoreSoftHiddenWindow(window: BrowserWindow) {
  if (!isWindowSoftHidden || !softHiddenPosition || window.isDestroyed()) return

  applyContentProtection(window, true)
  window.setPosition(...softHiddenPosition)
  window.setOpacity(1)

  isWindowSoftHidden = false
  softHiddenPosition = null
  // Not the raw preference: it stays suspended if this is the settings page
  applyIgnoreMouse()
  showToolbar()
  keepWindowInFront(window)
  syncShortcuts()
}

function showMainWindow(window: BrowserWindow) {
  if (process.platform === 'darwin' || process.platform === 'win32') {
    window.showInactive()
  } else {
    window.show()
  }

  applyContentProtection(window, process.platform === 'win32')
  showToolbar()
  keepWindowInFront(window)
  syncShortcuts()
}

/** Undo `hideOrShowMainWindow`'s hiding, whichever way it hid the window */
export function revealMainWindow(window: BrowserWindow) {
  if (isMiniBarOn) {
    exitMiniBar(window)
    return
  }
  if (isWindowSoftHidden) restoreSoftHiddenWindow(window)
  else if (!window.isVisible()) showMainWindow(window)
}

/** On screen: neither hidden nor parked off-screen by soft-hide, which still counts as visible */
export function isMainWindowShown(): boolean {
  const mainWindow = global.mainWindow
  return !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !isWindowSoftHidden
}

function keepWindowInFront(window: BrowserWindow) {
  if (!window || window.isDestroyed()) return
  if (frontReassertTimer) {
    clearInterval(frontReassertTimer)
    frontReassertTimer = null
  }

  const start = Date.now()
  const reassert = () => {
    if (!window.isVisible() || window.isDestroyed()) return false
    applyTopMost(window)
    return true
  }

  if (!reassert()) return

  // Aggressive burst: rapid reasserts for a short period
  frontReassertTimer = setInterval(() => {
    const shouldStop = Date.now() - start > FRONT_REASSERT_DURATION
    if (shouldStop || !reassert()) {
      if (frontReassertTimer) {
        clearInterval(frontReassertTimer)
        frontReassertTimer = null
      }
    }
  }, FRONT_REASSERT_INTERVAL)

  // Ensure background guard is running for persistent protection
  startBackgroundGuard(window)
}

/**
 * 极简悬浮条: the answer is read on a phone (手机同步), so the main window and
 * the toolbar go out of sight and only the screenshot buttons stay on screen.
 * The main window keeps 截图模式's page, which the screenshot actions need.
 */
let isMiniBarOn = false

/** The 极简悬浮条 stands in for the main window, shown or hidden by `hideOrShowMainWindow` */
export function inMiniBar(): boolean {
  return isMiniBarOn
}

function enterMiniBar(mainWindow: BrowserWindow) {
  if (isMiniBarOn) return
  setSnipSession(false)
  const hadFocus = mainWindow.isFocused()
  // First shown where the main window was, which is where the user is looking
  const anchor = softHiddenPosition ?? (mainWindow.getPosition() as [number, number])
  isMiniBarOn = true
  setToolbarSuppressed(true)
  if (process.platform === 'win32') {
    softHideWindow(mainWindow)
  } else {
    stopFrontReassert()
    stopBackgroundGuard()
    mainWindow.hide()
  }
  // The bar acts on the mode page it was folded from, and keeps 对话模式
  // listening; only from the settings or help page does it need one
  if (!inModePage()) mainWindow.webContents.send('mini-bar-entered')
  // On macOS, `returnFocus` calls `app.hide()`, which asynchronously hides every
  // window of the app: hide first, then let `showMiniBar` present the bar once
  // macOS finishes hiding so the bar is not swept away along with the main window
  returnFocus(mainWindow, hadFocus)
  showMiniBar(anchor, { afterAppHide: process.platform === 'darwin' && hadFocus })
  syncShortcuts()
}

/** The 极简悬浮条 stands in for the hidden main window, so it is the one moved */
function moveMainWindowBy(dx: number, dy: number) {
  if (isMiniBarOn) {
    moveMiniBar(dx, dy)
    return
  }
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed()) return
  const workAreas = screen.getAllDisplays().map((display) => display.workArea)
  mainWindow.setPosition(...clampMovedPosition(mainWindow.getBounds(), dx, dy, workAreas))
}

function exitMiniBar(mainWindow: BrowserWindow) {
  if (!isMiniBarOn) return
  isMiniBarOn = false
  hideMiniBar()
  setToolbarSuppressed(false)
  // Back even if it had been hidden before the bar came up: the user asked for it
  if (isWindowSoftHidden) restoreSoftHiddenWindow(mainWindow)
  if (!mainWindow.isVisible()) showMainWindow(mainWindow)
  syncShortcuts()
}

/**
 * Opacity is owned by the renderer settings store (persisted + synced back to
 * main), so the shortcut only asks the renderer to step it.
 */
function adjustOpacity(delta: number) {
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed() || !inModePage()) return
  mainWindow.webContents.send('adjust-opacity', delta)
}

function abortCurrentStream(reason: AbortReason) {
  if (!currentStreamContext) return
  currentStreamContext.reason = reason
  currentStreamContext.controller.abort()
}

/**
 * Start tracking a new answer, replacing whatever streams now. Called right
 * before streaming, after any awaited capture: a stream started during the
 * capture would otherwise go untracked, out of reach of later requests and of
 * the stop key, and write into the same answer.
 */
function beginStream(): StreamContext {
  abortCurrentStream('new-request')
  currentRoundAnswer = ''
  const streamContext: StreamContext = { controller: new AbortController(), reason: null }
  currentStreamContext = streamContext
  return streamContext
}

/** Stop the answer, and drop a screenshot still being captured for a new one */
function stopAnswer(): boolean {
  screenshotRequestId++
  if (!currentStreamContext) return false
  abortCurrentStream('user')
  return true
}

/**
 * Hand the stored click-through state to the window.
 *
 * It stays off while the settings page is on screen even when the user asked
 * for it: the switch that turns it back off lives on that page, so applying it
 * there would swallow the clicks needed to undo it. The preference is kept, and
 * takes effect the moment the user leaves the page.
 */
function applyIgnoreMouse(): void {
  const mainWindow = global.mainWindow
  // A soft-hidden window ignores the mouse regardless; it is reapplied on restore
  if (!mainWindow || mainWindow.isDestroyed() || isWindowSoftHidden) return
  mainWindow.setIgnoreMouseEvents(state.ignoreMouse && !state.inSettingsPage)
}

/**
 * Explain why a request was not sent. The welcome dialog used to cover a blank
 * key, but it now shows only once, so switching to a profile without a key
 * would otherwise leave the shortcut doing nothing at all.
 */
function reportMissingApiKey(mainWindow: BrowserWindow): void {
  const message = '截图模式使用的 AI 配置未填写 API Key，请到「设置 → AI 模型」填写'
  mainWindow.webContents.send('solution-error', message)
  updateMobileAnswer({ status: 'error', error: message })
}

/** The profile screenshots go out with, or null (after reporting it) when it has no key */
function screenshotProfileReady(mainWindow: BrowserWindow): boolean {
  if (getModeProfile('screenshot').apiKey) return true
  reportMissingApiKey(mainWindow)
  return false
}

/** Tell both renderers what the window is actually doing */
function broadcastAppState(): void {
  const mainWindow = global.mainWindow
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sync-app-state', state)
  }
  // The toolbar is a separate renderer with its own store, so it needs its own
  // copy; without this its button keeps showing the state it last saw
  sendToToolbar('sync-app-state', state)
}

/** The mode whose buttons the toolbar shows: 截图模式's off the mode pages, as its renderer does */
function toolbarMode(): AppMode {
  return state.inConversationPage ? 'conversation' : 'screenshot'
}

/** Size the toolbar to the buttons it shows; on a page change, or when the user picks others */
function syncToolbarWidth(): void {
  setToolbarWidth(toolbarWidth(toolbarActions(toolbarMode(), settings.toolbarButtons).length))
}

/**
 * Turn click-through on or off. Independent of the overlay toolbar: the
 * toolbar is one way to operate the window, not a requirement, so hiding it
 * leaves this working — the settings page and the shortcut can both drive it.
 */
export function setIgnoreMouse(ignore: boolean): void {
  state.ignoreMouse = ignore
  applyIgnoreMouse()
  // Keep the toolbar visible if it is wanted, so its button stays reachable;
  // a soft-hidden window still counts as visible, so check that separately
  if (!isWindowSoftHidden) showToolbar()
  broadcastAppState()
}

/** Phones waiting for the mode page they asked for (`showModeForPhone()`), checked on every page change */
const modeWaiters = new Set<() => void>()

// Leaving or entering the settings page changes whether the stored preference
// may be applied, so re-run it on every page change
setPageChangeHandler(() => {
  for (const check of modeWaiters) check()
  // Esc 隐藏窗口 lives on 截图模式's page; leaving it ends what it was offered for
  setSnipSession(false)
  // So does the question box of a held 框选 screenshot, which goes with the page
  if (!state.inCoderPage) setPendingSnip(null)
  applyIgnoreMouse()
  broadcastAppState()
  // The toolbar now shows the other mode's buttons
  syncToolbarWidth()
  // The phones follow the mode on screen
  markMobileDirty()
  // The page decides which actions have anything to do
  syncShortcuts()
  // So does the 极简悬浮条, which keeps the last mode on the settings / help page
  if (inModePage()) {
    updateMiniBarState({ mode: state.inConversationPage ? 'conversation' : 'screenshot' })
  }
})

// The microphone buttons of the toolbar and the 极简悬浮条 follow recognition,
// whichever page or shortcut started or stopped it. An error is always
// reported before the end it causes
onTranscriptionStart((purpose) => {
  setListenState(purpose, false)
})
onTranscriptionError(() => {
  state.listenFailed = true
})
onTranscriptionEnd(() => {
  setListenState(null, state.listenFailed)
})

function setListenState(listening: typeof state.listening, failed: boolean): void {
  state.listening = listening
  state.listenFailed = failed
  broadcastAppState()
  updateMiniBarState({ listening: listening === 'conversation', listenFailed: failed })
}

/**
 * When the current request started, or null when none is running.
 *
 * Timing is done here rather than in the renderer: the renderer's timers are
 * throttled while the window is hidden or the display is asleep, which is
 * exactly when this app is most likely to be waiting on a long answer.
 */
let requestStartedAt: number | null = null

/** Start timing a request; called the moment the user presses the shortcut */
function startTiming() {
  requestStartedAt = Date.now()
}

/**
 * Report how long the request took, in milliseconds. Called from every
 * terminal path (finished, stopped, failed) so no outcome is left untimed.
 */
function reportDuration() {
  if (requestStartedAt === null) return
  const elapsed = Date.now() - requestStartedAt
  requestStartedAt = null
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('solution-duration', elapsed)
}

/**
 * Keep the main window out of the way while the user drags on the region
 * picker: it would cover part of the screen, and the top-most guard would keep
 * lifting it back above the picker. A window that was already soft-hidden, by
 * the user or by a pick in progress, is left for whoever hid it to bring back.
 */
async function whilePicking<T>(mainWindow: BrowserWindow, pick: () => Promise<T>): Promise<T> {
  const wasHidden = isWindowSoftHidden
  softHideWindow(mainWindow)
  const miniBarShown = isMiniBarVisible()
  hideMiniBar()
  syncShortcuts()
  try {
    return await pick()
  } finally {
    if (!wasHidden) restoreSoftHiddenWindow(mainWindow)
    if (miniBarShown && isMiniBarOn) showMiniBar()
    syncShortcuts()
  }
}

/**
 * Let the user drag out a new capture region, from the settings page, the
 * toolbar or the shortcut. The result applies here at once, and goes to the
 * renderer too, whose store is what persists it.
 */
async function pickRegion(): Promise<CaptureRegion | null> {
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed()) return null
  const region = await whilePicking(mainWindow, () => pickCaptureRegion(settings.captureRegion))
  if (region) {
    settings.captureRegion = region
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('capture-region-picked', region)
  }
  return region
}

/**
 * Why a screenshot request failed, in the user's terms. A model that takes no
 * images is the likeliest mistake since profiles are shared with 对话模式, so
 * it is named outright, and the renderer marks the profile as text-only.
 */
function describeAnswerError(mainWindow: BrowserWindow, error: unknown): string {
  const message = extractErrorMessage(error)
  if (!isImageInputRefused(error)) return message
  const profile = getModeProfile('screenshot')
  if (profile.id) mainWindow.webContents.send('vision-unsupported', profile.id)
  return `「${profile.name || profile.model}」的模型不支持图片输入，请到「设置 → 截图模式」换一个能识图的 AI 配置（${message}）`
}

/**
 * Stream an answer onto the main page: reasoning chunks as `reasoning-chunk`,
 * answer chunks as `solution-chunk`, then `solution-complete`,
 * `solution-stopped` (stopped by the user) or `solution-error`. A stream
 * replaced by a newer request ends silently.
 * `onComplete` gets the whole answer, only when it finished on its own.
 */
async function runAnswer(
  mainWindow: BrowserWindow,
  streamContext: StreamContext,
  createStream: (signal: AbortSignal) => AsyncIterable<StreamChunk>,
  onComplete: (answer: string) => void,
  { showLoading }: { showLoading: boolean }
): Promise<void> {
  const send = (channel: string, ...args: unknown[]) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args)
  }
  if (showLoading) send('ai-loading-start')
  updateMobileAnswer({ status: 'streaming', error: undefined })
  try {
    const outcome = await consumeStream(createStream, streamContext.controller, (chunk) => {
      if (chunk.kind === 'reasoning') {
        send('reasoning-chunk', chunk.delta)
      } else {
        if (currentStreamContext === streamContext) currentRoundAnswer += chunk.delta
        sendAnswerChunk(mainWindow, chunk.delta)
      }
    })
    if (outcome.status === 'aborted') {
      // Replaced by a newer request, which has set the status already
      if (streamContext.reason === 'user') {
        send('solution-stopped')
        updateMobileAnswer({ status: 'stopped' })
      }
    } else if (outcome.status === 'failed') {
      console.error('Error streaming solution:', outcome.error)
      if (!mainWindow.isDestroyed()) {
        const message = describeAnswerError(mainWindow, outcome.error)
        send('solution-error', message)
        updateMobileAnswer({ status: 'error', error: message })
      }
    } else {
      onComplete(outcome.text)
      send('solution-complete')
      updateMobileAnswer({ status: 'done' })
    }
  } finally {
    if (currentStreamContext === streamContext) {
      currentStreamContext = null
    }
    // A stream aborted by a newer request must not report: the new request
    // has already restarted the timer, and reporting here would cut it short
    if (streamContext.reason !== 'new-request') {
      reportDuration()
    }
    // A newer request took over and owns the spinner now. It started before
    // this one wound down, so ending it here would clear the new one's
    if (showLoading && !currentStreamContext) send('ai-loading-end')
  }
}

/** How long a phone's tab waits for the desktop's page to follow */
const MODE_SWITCH_TIMEOUT = 3000

/**
 * Show a mode's page because a phone tapped its tab: the phone shows only what
 * the desktop does, so its tabs switch the desktop. Unlike `switchMode` it
 * names the mode, so two phones tapping the same tab do not switch twice, and
 * it works with the 极简悬浮条 up, which is when the phone is the screen (the
 * bar follows the page). Answered once the page is up, so a phone told yes
 * never shows a mode the desktop does not
 */
function showModeForPhone(mode: AppMode): MobileCommandResult | Promise<MobileCommandResult> {
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { ok: false, message: '电脑端还没准备好，请稍后再试' }
  }
  // The settings and help pages are in use at the desktop; a phone does not pull them away
  if (!inModePage()) {
    return { ok: false, message: '电脑当前在设置或帮助页，回到截图或对话模式后再切' }
  }
  if (onShortcutPage(mode)) return { ok: true }
  // 截图模式's page stops 对话模式's listening as it mounts; the phone should hear of it
  const stopsListening = mode === 'screenshot' && state.listening === 'conversation'
  mainWindow.webContents.send('switch-mode', mode)
  return new Promise((resolve) => {
    const done = (result: MobileCommandResult) => {
      clearTimeout(timer)
      modeWaiters.delete(check)
      resolve(result)
    }
    const check = () => {
      if (!onShortcutPage(mode)) return
      done(stopsListening ? { ok: true, message: '已切到截图模式，监听已停止' } : { ok: true })
    }
    const timer = setTimeout(
      () => done({ ok: false, message: '电脑没有切过去，请再试一次' }),
      MODE_SWITCH_TIMEOUT
    )
    modeWaiters.add(check)
  })
}

/** Ask the renderer to show the other mode; it owns the routes */
function switchMode() {
  const mainWindow = global.mainWindow
  // The 极简悬浮条's buttons are 截图模式's only
  if (!mainWindow || mainWindow.isDestroyed() || !inModePage() || isMiniBarOn) return
  mainWindow.webContents.send('switch-mode')
}

/**
 * The words sent with a screenshot: the transcription not yet sent and a
 * question typed for it (框选 with Shift), either or both. With neither the
 * screenshot goes alone, and the scene prompt says what to do with it; a
 * question is said to take precedence over the scene's "answer what is shown"
 */
function screenshotText(append: boolean, transcription: string, question: string): string {
  if (append) {
    const lead = transcription
      ? `这是下一部分截图和语音转录内容：\n${transcription}\n`
      : '这是下一部分截图，'
    return question
      ? `${lead}请结合之前所有截图和分析回答我的问题，以这个问题为准：\n${question}`
      : `${lead}请结合之前所有截图和分析，继续分析解答，不要遗漏任何信息。`
  }
  if (!question) {
    return transcription
      ? `这是语音转录内容：\n${transcription}\n\n同时附上屏幕截图：`
      : '这是屏幕截图'
  }
  const context = transcription ? `这是语音转录内容：\n${transcription}\n\n` : ''
  return `${context}请结合附上的屏幕截图回答我的问题，以这个问题为准：\n${question}`
}

/** The words the 外部知识库 is searched with: a bare screenshot has none */
const retrievalQuery = (transcription: string, question: string): string =>
  [transcription, question].filter(Boolean).join('\n')

/**
 * Start a new conversation from one screenshot, with the transcription text
 * not yet sent and the question typed for it, if any
 */
async function startScreenshotConversation(
  mainWindow: BrowserWindow,
  screenshotData: string,
  question = ''
) {
  // A screenshot held for its question is overtaken by this one
  setPendingSnip(null)
  saveScreenshotToDisk(screenshotData)
  const transcriptionText = getTranscriptionText()
  if (transcriptionText) {
    clearTranscriptionText()
    mainWindow.webContents.send('transcription-cleared')
  }
  conversationMessages = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: screenshotText(false, transcriptionText, question)
        },
        {
          type: 'image',
          image: screenshotData
        }
      ]
    }
  ]

  const streamContext = beginStream()
  recentScreenshots = [screenshotData]
  screenshotCount = 1
  hasAppendSeparator = false
  mainWindow.webContents.send('solution-clear')
  updateMobileAnswer({ id: mobileAnswer.id + 1, text: '', screenshots: screenshotCount })
  mainWindow.webContents.send('screenshots-updated', recentScreenshots, screenshotCount)
  mainWindow.webContents.send('screenshot-taken', screenshotData)
  await runAnswer(
    mainWindow,
    streamContext,
    (signal) =>
      getSolutionStream(conversationMessages, signal, retrievalQuery(transcriptionText, question)),
    (answer) => {
      if (!answer) return
      conversationMessages.push({ role: 'assistant', content: answer })
      // 答案已经写完，才复制和保存（中途停止或报错不会走到这里）
      handleFinishedAnswer(answer)
    },
    { showLoading: true }
  )
}

/**
 * Add a screenshot to the current conversation, with the transcription text
 * not yet sent and the question typed for it, if any
 */
async function appendToConversation(
  mainWindow: BrowserWindow,
  screenshotData: string,
  question = ''
) {
  setPendingSnip(null)
  saveScreenshotToDisk(screenshotData)
  const transcriptionText = getTranscriptionText()
  if (transcriptionText) {
    clearTranscriptionText()
    mainWindow.webContents.send('transcription-cleared')
  }
  // Append new image message to conversation
  conversationMessages.push({
    role: 'user',
    content: [
      {
        type: 'text',
        text: screenshotText(true, transcriptionText, question)
      },
      {
        type: 'image',
        image: screenshotData
      }
    ]
  })

  const streamContext = beginStream()

  recentScreenshots.push(screenshotData)
  recentScreenshots = recentScreenshots.slice(-5) // 限5张
  screenshotCount += 1
  mainWindow.webContents.send('screenshot-taken', screenshotData)
  mainWindow.webContents.send('screenshots-updated', recentScreenshots, screenshotCount)
  updateMobileAnswer({ screenshots: screenshotCount })
  if (!hasAppendSeparator) {
    sendAnswerChunk(mainWindow, '\n\n---\n\n')
    hasAppendSeparator = true
  } else {
    sendAnswerChunk(mainWindow, '\n\n')
  }
  // The appended screenshot gets its own reasoning, shown in its own block
  mainWindow.webContents.send('reasoning-round-start')
  await runAnswer(
    mainWindow,
    streamContext,
    (signal) =>
      getGeneralStream(conversationMessages, signal, retrievalQuery(transcriptionText, question)),
    (answer) => {
      if (!answer) return
      conversationMessages.push({ role: 'assistant', content: answer })
      // 答案已经写完，才复制和保存（中途停止或报错不会走到这里）
      handleFinishedAnswer(answer)
    },
    { showLoading: true }
  )
}

/**
 * Hide the main window the way `hideOrShowMainWindow` does, from any of its
 * entry points (shortcut, tray menu, the header's 隐藏 button, Esc after 框选识别)
 */
export function hideMainWindow(): void {
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return
  setSnipSession(false)
  const hadFocus = mainWindow.isFocused()
  if (process.platform === 'win32') {
    softHideWindow(mainWindow)
  } else {
    stopFrontReassert()
    stopBackgroundGuard()
    mainWindow.hide()
  }
  returnFocus(mainWindow, hadFocus)
  syncShortcuts()
}

// The header's 隐藏 button, and Esc after 框选识别
ipcMain.handle('hideMainWindow', () => hideMainWindow())

/** End the 框选识别 session once the user moves on, see `snipSession` */
export function watchMainWindowFocus(window: BrowserWindow): void {
  window.on('blur', () => setSnipSession(false))
}

/**
 * Step the page on the desktop, the way 上翻/下翻 do. A phone's page press calls
 * this without `pageMobile`: it has already turned the page in front of the
 * user, and bumping 手机's counter too would scroll the phone a second time
 */
function scrollPage(direction: 1 | -1): boolean {
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed() || !inModePage()) return false
  mainWindow.webContents.send(direction < 0 ? 'scroll-page-up' : 'scroll-page-down')
  return true
}

const callbacks: Record<string, () => void> = {
  hideOrShowMainWindow: async () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed()) return

    // The 极简悬浮条 is all there is on screen then, so it is what hides
    if (isMiniBarOn) {
      if (isMiniBarVisible()) hideMiniBar()
      else showMiniBar()
      syncShortcuts()
      return
    }

    if (process.platform === 'win32') {
      if (isWindowSoftHidden) {
        restoreSoftHiddenWindow(mainWindow)
        return
      }

      if (!mainWindow.isVisible()) {
        showMainWindow(mainWindow)
        return
      }

      hideMainWindow()
      return
    }

    if (mainWindow.isVisible()) {
      hideMainWindow()
    } else {
      // 重新显示时不断重申置顶属性，抵消其他前台软件持续抢占
      showMainWindow(mainWindow)
    }
  },

  takeScreenshot: async () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !state.inCoderPage) return
    if (!screenshotProfileReady(mainWindow)) return

    abortCurrentStream('new-request')
    // Timing covers the whole wait the user experiences: capture + request + render
    startTiming()
    const requestId = ++screenshotRequestId
    const screenshotData = await takeScreenshot()
    // Overtaken by a newer screenshot, or stopped, while capturing
    if (requestId !== screenshotRequestId) return
    if (!screenshotData || mainWindow.isDestroyed()) return
    await startScreenshotConversation(mainWindow, screenshotData)
  },

  /**
   * Drag out an area and get an answer about just that, leaving the capture
   * region alone: the screenshot-tool way, with the window kept hidden until
   * needed. So the answer is shown even if the window was hidden; a cancelled
   * pick leaves the window as it was. 「框选后」 (`snipMode`) can hold the
   * screenshot back for a question instead (`pendingSnip`); Shift held as the
   * drag ends does the other of the two.
   */
  snipScreenshot: async () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !state.inCoderPage) return
    if (!screenshotProfileReady(mainWindow)) return

    const picked = await whilePicking(mainWindow, () =>
      pickScreenshot({ askFirst: settings.snipMode === 'ask' })
    )
    if (!picked || mainWindow.isDestroyed()) return
    revealMainWindow(mainWindow)
    // The picker had the keyboard; the window takes it over, for Esc (and the question)
    mainWindow.focus()
    setSnipSession(true)
    if (picked.ask) {
      setPendingSnip({ image: picked.image, append: false })
      return
    }
    // The wait starts when the drag ends, not while the user is still picking
    startTiming()
    // A screenshot still being captured from before the drag ended loses to this one
    screenshotRequestId++
    await startScreenshotConversation(mainWindow, picked.image)
  },

  // Append screenshot for continuous capture (if conversation exists)
  appendScreenshot: async () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !state.inCoderPage) return
    if (!screenshotProfileReady(mainWindow)) return

    // Fallback to first screenshot if no conversation
    if (conversationMessages.length === 0) {
      callbacks.takeScreenshot()
      return
    }

    abortCurrentStream('new-request')
    startTiming()

    const requestId = ++screenshotRequestId
    const screenshotData = await takeScreenshot()
    // Overtaken by a newer screenshot, or stopped, while capturing
    if (requestId !== screenshotRequestId) return
    if (!screenshotData || mainWindow.isDestroyed()) return
    await appendToConversation(mainWindow, screenshotData)
  },

  /**
   * Append to the current conversation an area the user drags out: the
   * 追加截图 of 框选识别, from its shortcut or the tray menu. Unlike `appendScreenshot` an answer
   * still streaming is left alone until the drag ends: a pick takes seconds
   * and may be cancelled, and an answer that finishes meanwhile joins the
   * conversation ahead of the new screenshot.
   */
  snipAppendScreenshot: async () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !state.inCoderPage) return
    if (!screenshotProfileReady(mainWindow)) return

    // Nothing to append to: start one, like `appendScreenshot` does
    if (conversationMessages.length === 0) {
      callbacks.snipScreenshot()
      return
    }

    const picked = await whilePicking(mainWindow, () =>
      pickScreenshot({ append: true, askFirst: settings.snipMode === 'ask' })
    )
    if (!picked || mainWindow.isDestroyed()) return
    revealMainWindow(mainWindow)
    // The picker took the keyboard from the app in front; as after 框选识别 the
    // window keeps it, so Esc hides it
    mainWindow.focus()
    setSnipSession(true)
    if (picked.ask) {
      setPendingSnip({ image: picked.image, append: true })
      return
    }
    startTiming()
    // A screenshot still being captured from before the drag ended loses to this one
    screenshotRequestId++
    await appendToConversation(mainWindow, picked.image)
  },

  // Stop current AI solution stream, or 对话模式's hints
  stopSolutionStream: () => {
    if (state.inConversationPage) stopHints()
    else stopAnswer()
  },

  copyAnswer: async () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !state.inCoderPage) return
    const result = await copyAnswerManually(getCopyableAnswer())
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('answer-copied', result)
  },

  /**
   * Ask the renderer to step the current mode through the saved AI profiles.
   * The list lives in the renderer store (persisted there), so main only
   * relays the direction.
   */
  nextApiProfile: () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !inModePage()) return
    mainWindow.webContents.send('switch-api-profile', 1)
  },

  previousApiProfile: () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !inModePage()) return
    mainWindow.webContents.send('switch-api-profile', -1)
  },

  /**
   * The scenes live in the renderer store, so main only asks it to step; the
   * new prompt comes back as `customPrompt` and is read at the next request.
   * The conversation is kept: a new screenshot starts a new one anyway, and a
   * follow-up after switching needs the question it follows up on.
   */
  cycleScene: () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !inModePage()) return
    mainWindow.webContents.send('cycle-scene')
  },

  ignoreOrEnableMouse: () => {
    setIgnoreMouse(!state.ignoreMouse)
  },

  increaseOpacity: () => {
    adjustOpacity(OPACITY_STEP)
  },

  decreaseOpacity: () => {
    adjustOpacity(-OPACITY_STEP)
  },

  pageUp: () => {
    if (scrollPage(-1)) pageMobile(-1)
  },

  pageDown: () => {
    if (scrollPage(1)) pageMobile(1)
  },

  moveMainWindowUp: () => moveMainWindowBy(0, -MOVE_STEP),

  moveMainWindowDown: () => moveMainWindowBy(0, MOVE_STEP),

  moveMainWindowLeft: () => moveMainWindowBy(-MOVE_STEP, 0),

  moveMainWindowRight: () => moveMainWindowBy(MOVE_STEP, 0),

  toggleTranscription: () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !inModePage()) return
    mainWindow.webContents.send('toggle-transcription')
  },

  // 对话模式 starts the conversation over; 截图模式 drops the text not yet sent
  clearTranscription: () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (state.inConversationPage) {
      clearConversation()
      return
    }
    if (!state.inCoderPage) return
    clearTranscriptionText()
    mainWindow.webContents.send('transcription-cleared')
  },

  // 对话模式: a hint now, whatever the automatic mode is waiting for
  generateHint: () => {
    if (state.inConversationPage) requestHint()
  },

  // 对话模式: the renderer owns the setting, main reads it back on the next sentence
  toggleHintMode: () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed() || !state.inConversationPage) return
    mainWindow.webContents.send('toggle-hint-mode')
  },

  switchMode,

  // From any page: the main window shows 截图模式's page when it comes back
  toggleMiniBar: () => {
    const mainWindow = global.mainWindow
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (isMiniBarOn) exitMiniBar(mainWindow)
    else enterMiniBar(mainWindow)
  },

  // Works on every page: it only sets up future screenshots
  pickCaptureRegion: () => {
    void pickRegion()
  }
}

/** The tray icon runs these as if their shortcut had been pressed */
export function runShortcutAction(
  action: 'snipScreenshot' | 'snipAppendScreenshot' | 'hideOrShowMainWindow'
): void {
  callbacks[action]()
}

/**
 * What a phone's buttons run. Unlike a shortcut, a phone press cannot see the
 * desktop, so every command says what happened. Only the phone's tabs switch
 * the mode (`showModeForPhone()`): 截图/追加 off 截图模式's page are refused
 * rather than switching, and nothing here moves the window.
 *
 * 截图/追加 run in the background after the answer goes out: a capture takes up
 * to a second and the phone should not hold its button down for it. What the
 * capture yields reaches the phone through the state sync, as it does for a
 * shortcut press
 */
function runMobileCommand(
  action: MobileCommand
): MobileCommandResult | Promise<MobileCommandResult> {
  switch (action) {
    case 'screenshot':
    case 'append': {
      const mainWindow = global.mainWindow
      // The capture region belongs to 截图模式's page; on another page there is
      // nothing it would capture into
      if (!mainWindow || mainWindow.isDestroyed() || !state.inCoderPage) {
        return { ok: false, message: '电脑当前不在截图模式' }
      }
      if (!screenshotProfileReady(mainWindow)) {
        return { ok: false, message: '截图模式使用的 AI 配置未填写 API Key' }
      }
      void callbacks[action === 'append' ? 'appendScreenshot' : 'takeScreenshot']()
      return { ok: true }
    }
    case 'stop': {
      const stopped = state.inConversationPage ? stopHints() : stopAnswer()
      return stopped
        ? { ok: true, message: '已停止生成' }
        : { ok: false, message: '当前没有正在生成的内容' }
    }
    case 'pageUp':
      return scrollPage(-1) ? { ok: true } : { ok: false, message: '电脑当前没有可以翻的页' }
    case 'pageDown':
      return scrollPage(1) ? { ok: true } : { ok: false, message: '电脑当前没有可以翻的页' }
    case 'screenshotMode':
      return showModeForPhone('screenshot')
    case 'conversationMode':
      return showModeForPhone('conversation')
    case 'hint':
      if (!state.inConversationPage) return { ok: false, message: '电脑当前不在对话模式' }
      return requestHint() ? { ok: true } : { ok: false, message: '还没有识别到对方说话' }
    case 'startListening':
    case 'stopListening': {
      const mainWindow = global.mainWindow
      // The page that captures the audio is 对话模式's; elsewhere nothing would hear it
      if (!mainWindow || mainWindow.isDestroyed() || !state.inConversationPage) {
        return { ok: false, message: '电脑当前不在对话模式' }
      }
      const want = action === 'startListening'
      if (want && !voiceApiKey(settings)) {
        return { ok: false, message: `电脑上还没填写${voiceKeyLabel(settings)}，无法监听` }
      }
      // Answered at once: starting takes seconds, and the phone's button follows
      // `listening` in the state; a failure reaches it as `listenError`
      mainWindow.webContents.send('toggle-transcription', want)
      return { ok: true }
    }
    default:
      // The relay only lets the ones above through; 手机 and app out of step
      return { ok: false, message: '不认识的操作' }
  }
}

onMobileCommand(runMobileCommand)

/** Whether 截图模式 has a conversation to append a screenshot to */
export function hasScreenshotConversation(): boolean {
  return conversationMessages.length > 0
}

type ShortcutPage = 'any' | 'mode' | 'screenshot' | 'conversation'

/**
 * When an action has something to do, which is when its key is held (see
 * `isShortcutLive`). `page`: the pages its callback acts on. `hidden`: it is
 * also there to be used while the window is hidden. `window`: it acts on the
 * window itself, so it never outlives the window being shown. `voice`: it
 * needs the selected speech service's key. A new action needs an entry here too
 */
const SHORTCUT_SCOPES: Record<
  string,
  { page: ShortcutPage; hidden?: true; window?: true; voice?: true }
> = {
  hideOrShowMainWindow: { page: 'any', hidden: true },
  // Not `hidden`: that would hold one more key over every app all day. With
  // nothing on screen, hideOrShowMainWindow brings back the window or the bar
  toggleMiniBar: { page: 'any' },
  switchMode: { page: 'mode' },
  ignoreOrEnableMouse: { page: 'any', window: true },
  increaseOpacity: { page: 'mode', window: true },
  decreaseOpacity: { page: 'mode', window: true },
  takeScreenshot: { page: 'screenshot' },
  snipScreenshot: { page: 'screenshot', hidden: true },
  snipAppendScreenshot: { page: 'screenshot', hidden: true },
  appendScreenshot: { page: 'screenshot' },
  copyAnswer: { page: 'screenshot' },
  pickCaptureRegion: { page: 'any' },
  generateHint: { page: 'conversation' },
  toggleHintMode: { page: 'conversation' },
  stopSolutionStream: { page: 'any' },
  previousApiProfile: { page: 'mode' },
  nextApiProfile: { page: 'mode' },
  cycleScene: { page: 'mode' },
  toggleTranscription: { page: 'mode', voice: true },
  clearTranscription: { page: 'mode', voice: true },
  pageUp: { page: 'mode' },
  pageDown: { page: 'mode' },
  moveMainWindowUp: { page: 'any', window: true },
  moveMainWindowDown: { page: 'any', window: true },
  moveMainWindowLeft: { page: 'any', window: true },
  moveMainWindowRight: { page: 'any', window: true }
}

function onShortcutPage(page: ShortcutPage): boolean {
  if (page === 'screenshot') return state.inCoderPage
  if (page === 'conversation') return state.inConversationPage
  return page === 'any' || inModePage()
}

/**
 * The settings page is recording a key. None is held meanwhile: a press of a
 * held one would run its action instead of reaching the page
 */
let recordingShortcut = false

/**
 * Whether an action's key is held now. A held key never reaches the app in
 * front, so each is held only while its action has something to do: on its
 * own page, and with the window or the 极简悬浮条 shown. Hidden, the app lives
 * in the background and keeps only the keys meant for that (show it again,
 * 框选识别 / 追加), unless phones are watching (手机同步): their screen stands in for
 * the window, so the actions that do not act on the window itself stay
 */
function isShortcutLive(action: string): boolean {
  const scope = SHORTCUT_SCOPES[action] ?? { page: 'any' }
  if (recordingShortcut && state.inSettingsPage) return false
  if (scope.voice && !voiceApiKey(settings)) return false
  if (!onShortcutPage(scope.page)) return false
  if (isMiniBarOn && action === 'switchMode') return false
  if (scope.hidden || isMainWindowShown() || isMiniBarVisible()) return true
  return !scope.window && hasMobileViewers()
}

function releaseShortcut(shortcut: Shortcut) {
  if (!usingPortal()) {
    shortcut.registeredKeys.forEach((registeredKey) => {
      globalShortcut.unregister(registeredKey)
    })
  }
  shortcut.registeredKeys = []
  // The portal holds every configured key; its bind result sets the status
  if (!usingPortal()) shortcut.status = 'available'
}

function getShortcutRegistrationKeys(key: string) {
  const keys = [key]
  if (process.platform !== 'win32') {
    return keys
  }
  const parts = key.split('+')
  const hasAlt = parts.includes('Alt')
  const hasCtrl = parts.includes('CommandOrControl') || parts.includes('Control')
  if (hasAlt && !hasCtrl) {
    const aliasParts = [...parts]
    const altIndex = aliasParts.indexOf('Alt')
    if (altIndex >= 0) {
      aliasParts.splice(altIndex, 0, 'CommandOrControl')
      const aliasKey = aliasParts.join('+')
      if (!keys.includes(aliasKey)) {
        keys.push(aliasKey)
      }
    }
  }
  return keys
}

/** Hold an action's key, if it is not held already */
function takeShortcut(shortcut: Shortcut) {
  if (shortcut.registeredKeys.length) return
  if (usingPortal()) {
    // The portal holds the key for as long as it is configured; the callback
    // checks `isShortcutLive` so a press off the action's page does nothing
    shortcut.registeredKeys = [shortcut.key]
    shortcut.status = portalReady
      ? portalBound.has(shortcut.action)
        ? 'registered'
        : 'failed'
      : 'available'
    return
  }
  const onPress = () => {
    if (!isKeyRepeat(shortcut.action)) callbacks[shortcut.action]?.()
  }
  getShortcutRegistrationKeys(shortcut.key).forEach((shortcutKey) => {
    if (globalShortcut.register(shortcutKey, onPress)) {
      shortcut.registeredKeys.push(shortcutKey)
    }
  })
  shortcut.status = shortcut.registeredKeys.length ? 'registered' : 'failed'
}

/**
 * Hold the keys of the actions that are live now and release the others. Run
 * whenever what `isShortcutLive` reads changes, including by whoever shows or
 * hides the main window: its `show` / `hide` events cannot be relied on (they
 * did not fire on macOS). A key that failed is tried again each time: the app
 * holding it may have let it go
 */
export function syncShortcuts() {
  const all = Object.values(shortcuts)
  const live = (shortcut: Shortcut) => shortcut.key !== '' && isShortcutLive(shortcut.action)
  // Released first, so a key shared by two actions is free for the one now live
  all.filter((shortcut) => !live(shortcut)).forEach(releaseShortcut)
  all.filter(live).forEach(takeShortcut)
  schedulePortalSync()
}

/**
 * The portal binds the configured keys once, not the live subset: it has no
 * cheap way to take a key back and forth, and a Wayland app cannot grab keys
 * itself. The callback does the filtering instead.
 */
function schedulePortalSync(force = false): void {
  if (!usingPortal()) return
  const signature = Object.values(shortcuts)
    .filter((shortcut) => shortcut.key)
    .map((shortcut) => `${shortcut.action}\n${shortcut.key}`)
    .join('\n')
  if (!force && signature === portalSignature) return
  portalSignature = signature
  if (portalTimer) clearTimeout(portalTimer)
  portalTimer = setTimeout(() => {
    portalTimer = null
    void syncPortalShortcuts()
  }, 100)
}

function runPortalAction(action: string): void {
  if (recordingShortcut && state.inSettingsPage) return
  if (!isShortcutLive(action)) return
  if (!isKeyRepeat(action)) callbacks[action]?.()
}

async function syncPortalShortcuts(): Promise<void> {
  if (!usingPortal() || (recordingShortcut && state.inSettingsPage)) return
  if (!desktopEntryReady) {
    desktopEntryReady = true
    if (app.isPackaged) {
      // A deb already installed this; an AppImage or unpacked build has not
      await ensureDesktopEntry(process.env.APPIMAGE || process.execPath).catch((error) =>
        console.warn('Could not install the desktop entry for global shortcuts:', error)
      )
    }
  }
  const wanted = Object.values(shortcuts).filter((shortcut) => shortcut.key)
  portal ??= new PortalShortcuts()
  const result = await portal.replace(
    wanted.map((shortcut) => ({
      action: shortcut.action,
      accelerator: shortcut.key,
      description: shortcut.key,
      callback: () => runPortalAction(shortcut.action)
    }))
  )
  // A key started being recorded while the portal answered: let it go again
  if (recordingShortcut && state.inSettingsPage) {
    await portal.clear()
    return
  }
  portalReady = true
  portalBound = result.bound
  for (const shortcut of Object.values(shortcuts)) {
    if (!shortcut.key) {
      shortcut.status = 'available'
      continue
    }
    shortcut.status = portalBound.has(shortcut.action) ? 'registered' : 'failed'
  }
  if (result.error) {
    console.warn('Wayland global shortcuts are unavailable:', result.error)
    portalFallback = true
    portalReady = false
    portalBound = new Set()
    portalSignature = ''
    // Electron's own globalShortcut is the only remaining chance (native Wayland)
    syncShortcuts()
  }
}

/** Closes the portal session and its D-Bus connection on quit */
export function stopWaylandShortcuts(): void {
  if (portalTimer) {
    clearTimeout(portalTimer)
    portalTimer = null
  }
  const instance = portal
  portal = null
  portalReady = false
  portalBound = new Set()
  portalSignature = ''
  void instance?.destroy()
}

function bindShortcut(action: string, key: string) {
  if (shortcuts[action]) releaseShortcut(shortcuts[action])
  shortcuts[action] = { action, key, status: 'available', registeredKeys: [] }
}

/**
 * Whether `key` is taken elsewhere, for a key not held now: briefly taking it
 * is the only way to tell. Windows refuses a key another app holds. macOS lets
 * two apps hold the same one, so there it only catches the keys the system
 * keeps for itself. One held by another of this app's actions is not taken
 */
function heldElsewhere(key: string): boolean {
  // The portal answers this when the shortcuts are bound; there is no probe
  if (usingPortal()) return false
  if (globalShortcut.isRegistered(key)) return false
  if (!globalShortcut.register(key, () => {})) return true
  globalShortcut.unregister(key)
  return false
}

/** The key an action is bound to, for the tray menu to show; none if it did not register */
export function registeredShortcut(action: string): string | undefined {
  const shortcut = shortcuts[action]
  return shortcut?.status === 'registered' ? shortcut.key : undefined
}

// For the settings page, which warns of a key another app holds before it is ever needed
ipcMain.handle('getShortcuts', (): Record<string, Shortcut> => {
  return Object.fromEntries(
    Object.entries(shortcuts).map(([action, shortcut]) => {
      const untried = !usingPortal() && shortcut.status === 'available' && shortcut.key !== ''
      const status = untried && heldElsewhere(shortcut.key) ? 'failed' : shortcut.status
      return [action, { ...shortcut, status }]
    })
  )
})

ipcMain.handle(
  'initShortcuts',
  (_event, shortcuts: Record<string, { action: string; key: string }>) => {
    Object.entries(shortcuts).forEach(([action, { key }]) => {
      bindShortcut(action, key)
    })
    syncShortcuts()
  }
)

ipcMain.handle('updateShortcuts', (_event, _shortcuts: { action: string; key: string }[]) => {
  _shortcuts.forEach((shortcut) => {
    if (shortcuts[shortcut.action]?.key !== shortcut.key) {
      bindShortcut(shortcut.action, shortcut.key)
    }
  })
  syncShortcuts()
})

ipcMain.handle('setShortcutRecording', (_event, recording: boolean) => {
  recordingShortcut = recording
  if (usingPortal()) {
    if (recording) {
      // The portal holds keys system-wide, so they would never reach the recorder
      portalSignature = ''
      if (portalTimer) {
        clearTimeout(portalTimer)
        portalTimer = null
      }
      for (const shortcut of Object.values(shortcuts)) {
        if (shortcut.key) shortcut.status = 'available'
      }
      void portal?.clear()
    } else {
      schedulePortalSync(true)
    }
  }
  syncShortcuts()
})

onSettingsChanged((previous) => {
  // The voice actions need the selected provider's key.
  if (
    voiceApiKey(previous) !== voiceApiKey(settings) ||
    previous.transcriptionProvider !== settings.transcriptionProvider
  )
    syncShortcuts()
  // Runs before settings.ts creates the toolbar window, which then opens at its size
  syncToolbarWidth()
})

// Hidden, the window's place is taken by the phones watching, if any
onMobileViewersChanged(syncShortcuts)

ipcMain.handle('stopSolutionStream', () => stopAnswer())

/**
 * A toolbar click. Only for a button the current mode offers at all: a click on
 * a toolbar still showing the other mode's buttons must not reach an action
 * this mode keeps off the toolbar (对话模式's clearTranscription wipes the
 * conversation). Whether the user has turned the button on is the toolbar's affair
 */
ipcMain.handle('triggerAction', (event, action: string) => {
  // The 极简悬浮条 has buttons of its own, for the mode it shows
  const miniBarMode = miniBarModeOf(event.sender)
  const offered = miniBarMode
    ? MINI_BAR_LAYOUT[miniBarMode].includes(action as ToolbarActionName)
    : TOOLBAR_LAYOUT[toolbarMode()].some((slot) => slot.action === action)
  if (!offered) return false
  callbacks[action]?.()
  return true
})

ipcMain.handle('setToolbarVisible', (_event, visible: boolean) => {
  setToolbarWanted(visible)
})

/**
 * Set click-through from the settings page. A plain `set` rather than the
 * toolbar's toggle, so the switch always lands on the state the user picked.
 */
ipcMain.handle('setIgnoreMouse', (_event, ignore: boolean) => {
  setIgnoreMouse(ignore)
  return state.ignoreMouse
})

ipcMain.handle('pickCaptureRegion', () => pickRegion())

/**
 * Send the 框选 screenshot held for its question (`pendingSnip`), with the
 * question; an empty one sends it as 框选识别 would have. An answer still
 * streaming is replaced only now, as at the end of a pick without Shift
 */
ipcMain.handle('sendSnipQuestion', (_event, question: string) => {
  const mainWindow = global.mainWindow
  const pending = pendingSnip
  if (!mainWindow || mainWindow.isDestroyed() || !pending || !state.inCoderPage) return
  setPendingSnip(null)
  if (!screenshotProfileReady(mainWindow)) return
  startTiming()
  // A screenshot still being captured from before the question was sent loses to this one
  screenshotRequestId++
  const text = typeof question === 'string' ? question.trim() : ''
  // Appending needs a conversation; a new screenshot started one or none was left
  if (pending.append && conversationMessages.length > 0) {
    void appendToConversation(mainWindow, pending.image, text)
  } else {
    void startScreenshotConversation(mainWindow, pending.image, text)
  }
})

// The question box was closed: the held screenshot is dropped, nothing else changes
ipcMain.handle('cancelSnipQuestion', () => setPendingSnip(null))

ipcMain.handle('sendFollowUpQuestion', async (_event, question: string) => {
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed() || !state.inCoderPage) {
    return { success: false, error: 'Invalid state' }
  }
  if (!screenshotProfileReady(mainWindow)) {
    return { success: false, error: 'Missing API key' }
  }

  // Validate that there's an active conversation
  if (conversationMessages.length === 0) {
    return { success: false, error: 'No active conversation' }
  }

  startTiming()
  const streamContext = beginStream()

  // Add a separator before the follow-up response
  sendAnswerChunk(mainWindow, '\n\n---\n\n')
  // The follow-up gets its own reasoning, shown in its own block
  mainWindow.webContents.send('reasoning-round-start')

  await runAnswer(
    mainWindow,
    streamContext,
    (signal) => getFollowUpStream(conversationMessages, question, signal),
    (answer) => {
      // Update conversation history with user question and assistant response
      conversationMessages.push({
        role: 'user',
        content: [
          {
            type: 'text',
            text: question
          }
        ]
      })
      if (answer) {
        conversationMessages.push({ role: 'assistant', content: answer })
        // 追问也可能给出完整解法，同样处理
        handleFinishedAnswer(answer)
      }
    },
    { showLoading: false }
  )

  return { success: true }
})
