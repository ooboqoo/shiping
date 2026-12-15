import { app, Menu, nativeImage, Tray } from 'electron'
import type { NativeImage } from 'electron'
import templateIconPath from '../../resources/trayTemplate.png?asset&asarUnpack'
import windowsIconPath from '../../resources/tray.ico?asset&asarUnpack'
import appIconPath from '../../resources/icon.png?asset&asarUnpack'
import { settings, onSettingsChanged } from './settings'
import { state, onPageChange } from './state'
import {
  hasScreenshotConversation,
  inMiniBar,
  isMainWindowShown,
  registeredShortcut,
  revealMainWindow,
  runShortcutAction
} from './shortcuts'
import { isMiniBarVisible } from './mini-bar-window'

/**
 * The tray icon (macOS menu bar, Windows notification area). It is there for
 * 框选识别: a click starts it like the shortcut, so the app can stay hidden in
 * the background and still be used with the mouse alone. Right-click (or
 * Control-click on macOS) opens a menu with 框选识别 too, 框选追加截图, show /
 * hide, the settings and quit. Both platforms behave alike: a left click is
 * the primary action on Windows as well, and the menu is its usual right-click.
 *
 * Shown by default, but like the Dock icon it waits for the renderer's
 * `hideTrayIcon`: main does not know the persisted value at startup, and a
 * user who keeps it hidden must not see it flash. No tooltip: it is drawn
 * outside content protection and would name the app on a shared screen.
 */
let tray: Tray | null = null

function openSettings(): void {
  const mainWindow = global.mainWindow
  if (!mainWindow || mainWindow.isDestroyed()) return
  revealMainWindow(mainWindow)
  // The renderer owns the routes
  mainWindow.webContents.send('open-settings')
}

/** 框选追加截图's item; without a conversation it would only repeat 框选识别, so it says why it is off */
function snipAppendLabel(): string {
  if (!state.inCoderPage) return '框选追加截图（需在截图模式下）'
  return hasScreenshotConversation() ? '框选追加截图' : '框选追加截图（当前没有对话）'
}

/**
 * What `hideOrShowMainWindow` will do. While the 极简悬浮条 stands in for the
 * window it hides / shows the bar, so 显示窗口 would only make the bar vanish
 */
function windowItemLabel(): string {
  if (inMiniBar()) return isMiniBarVisible() ? '隐藏悬浮条' : '显示悬浮条'
  return isMainWindowShown() ? '隐藏窗口' : '显示窗口'
}

/** Built on every opening, so it reflects the window and the shortcuts as they are now */
function buildMenu(): Menu {
  return Menu.buildFromTemplate([
    {
      // Like the shortcut, it works only with 截图模式's page loaded, hidden or not
      label: state.inCoderPage ? '框选识别' : '框选识别（需在截图模式下）',
      enabled: state.inCoderPage,
      accelerator: registeredShortcut('snipScreenshot'),
      registerAccelerator: false,
      click: () => runShortcutAction('snipScreenshot')
    },
    {
      label: snipAppendLabel(),
      enabled: state.inCoderPage && hasScreenshotConversation(),
      accelerator: registeredShortcut('snipAppendScreenshot'),
      registerAccelerator: false,
      click: () => runShortcutAction('snipAppendScreenshot')
    },
    { type: 'separator' },
    {
      label: windowItemLabel(),
      accelerator: registeredShortcut('hideOrShowMainWindow'),
      registerAccelerator: false,
      click: () => runShortcutAction('hideOrShowMainWindow')
    },
    { label: '设置…', click: openSettings },
    { type: 'separator' },
    { label: '退出识屏', click: () => app.quit() }
  ])
}

function createTray(): Tray {
  let icon: NativeImage
  if (process.platform === 'darwin') {
    // A template image: macOS tints it to match the menu bar, light or dark
    icon = nativeImage.createFromPath(templateIconPath)
    icon.setTemplateImage(true)
  } else if (process.platform === 'linux') {
    // Linux trays take a PNG; the template image is monochrome and vanishes on
    // dark panels, so the coloured app icon is scaled down instead
    icon = nativeImage.createFromPath(appIconPath).resize({ width: 22, height: 22 })
  } else {
    // The app icon's small sizes, for Windows to pick by the screen's scaling
    icon = nativeImage.createFromPath(windowsIconPath)
  }
  const created = new Tray(icon)
  const popUp = () => created.popUpContextMenu(buildMenu())
  if (process.platform === 'linux') {
    // AppIndicator (the usual Linux tray) never emits a click: the context menu
    // is the only way in. It is rebuilt on page and settings changes to keep
    // its labels and accelerators current.
    created.setContextMenu(buildMenu())
  } else {
    created.on('click', (event) => {
      // Control-click is the right-click of a one-button mouse. Off 截图模式 a
      // click would do nothing, so it opens the menu, which says why
      if (process.platform === 'darwin' && event.ctrlKey) popUp()
      else if (!state.inCoderPage) popUp()
      else runShortcutAction('snipScreenshot')
    })
    created.on('right-click', popUp)
  }
  return created
}

/** Linux keeps a context menu on the tray, so it has to be rebuilt to stay true */
function refreshTrayMenu(): void {
  if (process.platform !== 'linux' || !tray || tray.isDestroyed()) return
  tray.setContextMenu(buildMenu())
}

function applyTrayVisibility(hidden: boolean): void {
  if (hidden) {
    tray?.destroy()
    tray = null
  } else if (!tray) {
    tray = createTray()
  }
}

onPageChange(refreshTrayMenu)

onSettingsChanged(() => {
  applyTrayVisibility(settings.hideTrayIcon)
  refreshTrayMenu()
})
