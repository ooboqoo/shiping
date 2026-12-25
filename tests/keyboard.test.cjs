const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function keyboard(isMac) {
  return load('src/renderer/src/lib/utils/keyboard.ts', { './env': { isMac } })
}

test('F1 through F12 record and display without a modifier or leading plus', () => {
  for (const isMac of [true, false]) {
    const { getShortcutAccelerator, getShortcutAcceleratorDisplay } = keyboard(isMac)
    for (let n = 1; n <= 12; n++) {
      const code = 'F' + n
      assert.equal(getShortcutAccelerator({ code }), code)
      assert.equal(getShortcutAcceleratorDisplay(code), code)
    }
  }
})

test('bare keys outside the function row still need a modifier', () => {
  for (const isMac of [true, false]) {
    const { getShortcutAccelerator } = keyboard(isMac)
    for (const code of ['KeyF', 'Digit1', 'ArrowUp', 'Enter', 'Escape', 'Backspace', 'Fn', 'F13']) {
      assert.equal(getShortcutAccelerator({ code }), null)
    }
  }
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
