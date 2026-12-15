import { Keyboard } from 'lucide-react'
import { isLinux } from '@/lib/utils/env'
import { CustomShortcuts, ResetDefaultShortcuts } from '../CustomShortcuts'
import { SettingsCard } from '../components'

export function ShortcutsSection() {
  return (
    <SettingsCard
      Icon={Keyboard}
      title="快捷键"
      extra={
        <>
          <div className="text-sm font-light ml-2 mt-1">
            在截图或对话页面才有效，设置页里只有部分快捷键生效。点击按键可修改
          </div>
          <ResetDefaultShortcuts />
        </>
      }
    >
      {isLinux && (
        <p className="mb-4 rounded-lg border border-amber-600/40 bg-amber-100/80 px-3 py-2 text-xs leading-relaxed text-amber-900">
          Wayland 下快捷键通过 XDG GlobalShortcuts 门户注册（GNOME 48+、KDE Plasma
          支持），首次使用或改动后会弹出系统授权窗口，请在窗口里允许；如果一直显示注册失败，请到系统的键盘快捷键设置里允许本应用，或重启应用重新授权。程序默认仍通过
          XWayland 运行，因为原生 Wayland 不允许应用控制窗口位置和置顶；想试原生 Wayland 可加{' '}
          <code>--ozone-platform=wayland</code> 启动。
        </p>
      )}
      <CustomShortcuts />
    </SettingsCard>
  )
}
