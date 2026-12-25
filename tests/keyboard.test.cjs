const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function keyboard(isMac) {
  return load('src/renderer/src/lib/utils/keyboard.ts', { './env': { isMac } })
}

test('macOS records and displays F1 through F12 without a modifier or leading plus', () => {
  const { getShortcutAccelerator, getShortcutAcceleratorDisplay } = keyboard(true)
  for (let n = 1; n <= 12; n++) {
    const code = 'F' + n
    assert.equal(getShortcutAccelerator({ code }), code)
    assert.equal(getShortcutAcceleratorDisplay(code), code)
  }
})

test('bare keys outside the macOS function row still need a modifier', () => {
  const { getShortcutAccelerator } = keyboard(true)
  for (const code of ['KeyF', 'Digit1', 'ArrowUp', 'Enter', 'Escape', 'Backspace', 'Fn', 'F13']) {
    assert.equal(getShortcutAccelerator({ code }), null)
  }
  assert.equal(keyboard(false).getShortcutAccelerator({ code: 'F1' }), null)
})

test('modified function keys keep their accelerator and platform display', () => {
  const mac = keyboard(true)
  const key = mac.getShortcutAccelerator({ code: 'F12', metaKey: true, shiftKey: true })
  assert.equal(key, 'Shift+CommandOrControl+F12')
  assert.equal(mac.getShortcutAcceleratorDisplay(key), '⌘+⇧+F12')
  const win = keyboard(false)
  assert.equal(win.getShortcutAccelerator({ code: 'F1', ctrlKey: true }), 'CommandOrControl+F1')
  assert.equal(win.getShortcutAcceleratorDisplay('CommandOrControl+F1'), 'Ctrl+F1')
})
