import { Keyboard } from 'lucide-react'
import { isMac } from '@/lib/utils/env'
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
            点击按键可修改。部分快捷键仅在截图或对话页面生效。
            {isMac && <div>可单独使用 F1–F12。若按键调节了亮度或音量，请一起按住 Fn。</div>}
          </div>
          <ResetDefaultShortcuts />
        </>
      }
    >
      <CustomShortcuts />
    </SettingsCard>
  )
}
