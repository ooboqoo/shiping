const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

const linuxOnly = { skip: process.platform !== 'linux' }

test(
  'KWin bridge keeps the app above others and toggles the capture exclusion',
  linuxOnly,
  async (t) => {
    t.mock.method(console, 'warn', () => {})
    const previous = process.env.XDG_CURRENT_DESKTOP
    process.env.XDG_CURRENT_DESKTOP = 'KDE'
    const calls = []
    const scripts = []
    let failLoad = false
    const mocks = {
      'node:child_process': {
        execFile(command, args, options, callback) {
          calls.push(args)
          if (failLoad && args.includes('org.kde.kwin.Scripting.loadScript')) {
            return callback(new Error('org.kde.KWin is not running'))
          }
          const method = args.find((arg) => arg.startsWith('org.kde.kwin.'))
          callback(null, method?.endsWith('.loadScript') ? '(7,)' : '(true,)', '')
        }
      },
      'node:fs/promises': {
        mkdtemp: async () => '/tmp/shiping-kwin-test',
        writeFile: async (file, source) => {
          scripts.push(source)
        }
      }
    }
    try {
      const kwin = load('src/main/kwin-capture.ts', mocks)
      assert.equal(kwin.isKwinSession(), true)

      assert.equal(await kwin.setKwinWindowState(true), true)
      assert.doesNotThrow(() => new Function(scripts[0]))
      assert.match(scripts[0], /keepAbove = true/)
      assert.match(scripts[0], /onAllDesktops = true/)
      assert.match(scripts[0], /const stealth = true/)
      const loaded = calls.find((args) => args.includes('org.kde.kwin.Scripting.loadScript'))
      assert.deepEqual(loaded.slice(-2), [
        '/tmp/shiping-kwin-test/shiping-windows.js',
        'shiping-windows'
      ])
      assert.ok(
        calls.some(
          (args) => args.includes('/Scripting/Script7') && args.includes('org.kde.kwin.Script.run')
        )
      )

      calls.length = 0
      assert.equal(await kwin.setKwinWindowState(false), true)
      assert.doesNotThrow(() => new Function(scripts[1]))
      assert.match(scripts[1], /const stealth = false/)
      // The script stays loaded: new windows still need keepAbove
      const loadIndex = calls.findIndex((args) =>
        args.includes('org.kde.kwin.Scripting.loadScript')
      )
      assert.ok(loadIndex >= 0)
      assert.ok(
        !calls
          .slice(loadIndex + 1)
          .some((args) => args.includes('org.kde.kwin.Scripting.unloadScript'))
      )

      failLoad = true
      assert.equal(await kwin.setKwinWindowState(true), false)
    } finally {
      if (previous === undefined) delete process.env.XDG_CURRENT_DESKTOP
      else process.env.XDG_CURRENT_DESKTOP = previous
    }
  }
)

test('the KWin bridge stays out of the way on other desktops', linuxOnly, async () => {
  const previous = process.env.XDG_CURRENT_DESKTOP
  delete process.env.XDG_CURRENT_DESKTOP
  delete process.env.KDE_FULL_SESSION
  try {
    const kwin = load('src/main/kwin-capture.ts', {
      'node:child_process': {
        execFile() {
          throw new Error('must not talk to D-Bus')
        }
      }
    })
    assert.equal(kwin.isKwinSession(), false)
    assert.equal(await kwin.setKwinWindowState(true), false)
  } finally {
    if (previous !== undefined) process.env.XDG_CURRENT_DESKTOP = previous
  }
})
