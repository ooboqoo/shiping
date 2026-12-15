import { constants } from 'node:fs'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { APP_ID } from '../shared/app-id'

/** Where desktop entries are looked up on this system */
function dataDirs(): string[] {
  const user = process.env.XDG_DATA_HOME || join(homedir(), '.local/share')
  const system = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share')
    .split(':')
    .filter(Boolean)
  return [user, ...system]
}

/** AppImages need FUSE 2 unless the runtime is asked to extract itself */
async function fuseAvailable(): Promise<boolean> {
  try {
    await access('/dev/fuse', constants.F_OK)
    return true
  } catch {
    return false
  }
}

/**
 * The XDG GlobalShortcuts portal only accepts an unsandboxed app whose id
 * resolves to an installed .desktop file (xdg-desktop-portal 1.21+). A deb
 * installs one; an AppImage or an unpacked build may not, so its first run
 * writes the same small entry to the user's application folder.
 */
export async function ensureDesktopEntry(execPath: string): Promise<void> {
  if (process.platform !== 'linux') return
  const file = `${APP_ID}.desktop`
  for (const dir of dataDirs()) {
    try {
      await access(join(dir, 'applications', file), constants.F_OK)
      return
    } catch {
      // Keep looking
    }
  }
  const target = join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'applications')
  // Desktop Entry spec: quote the path, escape \ and ", and double a literal %
  const path = `"${execPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`
  // Without FUSE, the AppImage runtime can still run from an extracted copy
  const extract =
    /\.appimage$/i.test(execPath) && !(await fuseAvailable()) ? ' --appimage-extract-and-run' : ''
  const entry = `[Desktop Entry]
Type=Application
Name=识屏
Comment=截屏 + AI 理解
Exec=${path}${extract}
Terminal=false
Categories=Utility;
StartupWMClass=${APP_ID}
`
  await mkdir(target, { recursive: true })
  await writeFile(join(target, file), entry, 'utf8')
}
