import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, statSync } from 'fs'
import { dirname, resolve } from 'path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Compiles the macOS helper behind 「增强截图」 (src/main/enhanced-capture.ts) for both
 * architectures. It takes Xcode's Command Line Tools: a release must not go without the
 * helper, but a local build may, and then takes ordinary screenshots
 */
function captureHelper(): Plugin {
  const source = resolve('native/capture-helper.m')
  const output = resolve('out/native/capture-helper')
  const frameworks = [
    'Foundation',
    'AVFoundation',
    'CoreGraphics',
    'CoreImage',
    'CoreMedia',
    'CoreVideo'
  ]
  return {
    name: 'capture-helper',
    buildStart() {
      if (process.platform !== 'darwin') return
      if (existsSync(output) && statSync(output).mtimeMs > statSync(source).mtimeMs) return
      mkdirSync(dirname(output), { recursive: true })
      try {
        execFileSync(
          'clang',
          [
            ...['-fobjc-arc', '-O2', '-Wall', '-mmacosx-version-min=13.0'],
            ...['-arch', 'arm64', '-arch', 'x86_64'],
            ...frameworks.flatMap((name) => ['-framework', name]),
            ...[source, '-o', output]
          ],
          { stdio: 'inherit' }
        )
      } catch (error) {
        if (process.env.CI) throw error
        this.warn('clang failed, building without 「增强截图」 (needs `xcode-select --install`)')
      }
    }
  }
}

// main and preload leave `dependencies` to node_modules: `build.externalizeDeps` is on by default
export default defineConfig({
  main: { plugins: [captureHelper()] },
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@': resolve('src/renderer/src')
      }
    },
    build: {
      rollupOptions: {
        // The region picker has its own page, so its windows load none of the app
        input: {
          index: resolve('src/renderer/index.html'),
          picker: resolve('src/renderer/picker.html')
        }
      }
    },
    plugins: [react(), tailwindcss()]
  }
})
