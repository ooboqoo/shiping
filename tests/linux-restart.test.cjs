const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const load = require('./load-source.cjs')

/** Runs the check with the session, the command line and the app's packaging state given */
function run({ packaged = true, argv = [], env = {}, spawnFails = false } = {}) {
  const savedEnv = { ...process.env }
  const savedArgv = process.argv
  for (const key of ['WAYLAND_DISPLAY', 'APPIMAGE', 'SHIPING_XWAYLAND', 'DISPLAY']) {
    delete process.env[key]
  }
  Object.assign(process.env, { XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0' }, env)
  process.argv = ['/opt/shiping/io.github.ooboqoo.shiping', ...argv]

  const spawns = []
  const exits = []
  const child = new EventEmitter()
  child.unref = () => {}
  const mocks = {
    electron: { app: { isPackaged: packaged, exit: (code) => exits.push(code) } },
    'node:child_process': {
      spawn(target, args, options) {
        spawns.push({ target, args, options })
        return child
      }
    }
  }
  try {
    load('src/main/linux-restart.ts', mocks).restartOnXWaylandIfNeeded()
    if (spawnFails) child.emit('error', new Error('spawn ENOENT'))
    else child.emit('spawn')
    return { spawns, exits }
  } finally {
    process.argv = savedArgv
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key]
    }
    Object.assign(process.env, savedEnv)
  }
}

test('a Wayland session restarts the app on XWayland and leaves', () => {
  const { spawns, exits } = run()
  assert.equal(spawns.length, 1)
  assert.equal(spawns[0].target, process.execPath)
  assert.equal(spawns[0].args[0], '--ozone-platform=x11')
  assert.equal(spawns[0].options.env.SHIPING_XWAYLAND, '1')
  assert.deepEqual(exits, [0])
})

test('an AppImage restarts by running the AppImage file again', () => {
  const { spawns } = run({ env: { APPIMAGE: '/home/me/shiping.AppImage' } })
  assert.equal(spawns[0].target, '/home/me/shiping.AppImage')
})

test('the restarted process does not start another one', () => {
  const { spawns, exits } = run({ env: { SHIPING_XWAYLAND: '1' } })
  assert.equal(spawns.length, 0)
  assert.deepEqual(exits, [])
})

test('the arguments of this launch are passed on', () => {
  const { spawns } = run({ argv: ['--no-sandbox', '--enable-logging'] })
  assert.deepEqual(spawns[0].args, ['--ozone-platform=x11', '--no-sandbox', '--enable-logging'])
})

test('an ozone platform on the command line is left alone', () => {
  for (const argv of [['--ozone-platform=wayland'], ['--ozone-platform-hint=x11']]) {
    const { spawns } = run({ argv })
    assert.equal(spawns.length, 0, argv.join(' '))
  }
})

test('nothing restarts without a way to reach XWayland or outside a package', () => {
  assert.equal(run({ env: { DISPLAY: '' } }).spawns.length, 0)
  assert.equal(run({ packaged: false }).spawns.length, 0)
  assert.equal(run({ env: { XDG_SESSION_TYPE: 'x11' } }).spawns.length, 0)
})

test('a restart that fails to start leaves this process running', (t) => {
  t.mock.method(console, 'warn', () => {})
  const { exits } = run({ spawnFails: true })
  assert.deepEqual(exits, [])
})
