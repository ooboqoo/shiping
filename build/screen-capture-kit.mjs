import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const sourcePath = fileURLToPath(new URL('../native/screen-capture-kit.mm', import.meta.url))
const devOutput = fileURLToPath(new URL('./compiled/screen-capture-kit.node', import.meta.url))

function nodeIncludeDir() {
  const path = resolve(dirname(realpathSync(process.execPath)), '../include/node')
  if (!existsSync(join(path, 'node_api.h'))) {
    throw new Error(
      `Node-API headers are missing from ${path}. Use a Node.js distribution with headers.`
    )
  }
  return path
}

export function buildScreenCaptureKit(output, targetArch = process.arch) {
  const architectures = {
    arm64: ['arm64'],
    x64: ['x86_64'],
    universal: ['arm64', 'x86_64']
  }[targetArch]
  if (process.platform !== 'darwin' || !Array.isArray(architectures)) {
    throw new Error(`Unsupported ScreenCaptureKit build target: ${process.platform}/${targetArch}`)
  }

  const outputDir = dirname(output)
  mkdirSync(outputDir, { recursive: true })
  const temporaryDir = mkdtempSync(join(outputDir, '.screen-capture-kit-'))
  const temporaryAddon = join(temporaryDir, 'screen-capture-kit.node')
  try {
    execFileSync(
      '/usr/bin/xcrun',
      [
        '--sdk',
        'macosx',
        'clang++',
        ...architectures.flatMap((arch) => ['-arch', arch]),
        '-std=c++17',
        '-O2',
        '-DNAPI_VERSION=8',
        '-fobjc-arc',
        '-fblocks',
        '-mmacosx-version-min=13.0',
        '-Werror=unguarded-availability',
        '-bundle',
        '-undefined',
        'dynamic_lookup',
        '-I',
        nodeIncludeDir(),
        '-framework',
        'AppKit',
        '-framework',
        'CoreGraphics',
        '-framework',
        'CoreVideo',
        '-weak_framework',
        'ScreenCaptureKit',
        sourcePath,
        '-o',
        temporaryAddon
      ],
      { stdio: 'inherit', timeout: 120_000, killSignal: 'SIGKILL' }
    )
    const builtArchitectures = execFileSync('/usr/bin/lipo', ['-archs', temporaryAddon], {
      encoding: 'utf8'
    })
      .trim()
      .split(/\s+/)
    if (
      builtArchitectures.length !== architectures.length ||
      !architectures.every((arch) => builtArchitectures.includes(arch))
    ) {
      throw new Error(`Unexpected ScreenCaptureKit architectures: ${builtArchitectures.join(', ')}`)
    }
    renameSync(temporaryAddon, output)
  } finally {
    rmSync(temporaryDir, { recursive: true, force: true })
  }
}

/** Check the actual Electron loader without starting the UI or capturing a display. */
export function smokeScreenCaptureKit(executable, addon) {
  execFileSync(
    executable,
    [
      '-e',
      `const assert = require('node:assert/strict');
const addon = require(process.argv[1]);
for (const method of ['preflight', 'prepare', 'capture']) {
  assert.equal(typeof addon[method], 'function', method);
}`,
      '--',
      addon
    ],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
      timeout: 15_000,
      killSignal: 'SIGKILL'
    }
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const require = createRequire(import.meta.url)
  buildScreenCaptureKit(devOutput)
  smokeScreenCaptureKit(require('electron'), devOutput)
}
