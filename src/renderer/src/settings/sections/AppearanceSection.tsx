import { Palette, Shield, TriangleAlert } from 'lucide-react'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore, OPACITY_MIN, OPACITY_MAX, OPACITY_STEP } from '@/lib/store/settings'
import { useAppStore } from '@/lib/store/app'
import type { Theme } from '@/lib/theme'
import { isLinux, isMac } from '@/lib/utils/env'
import { Field, SettingsCard } from '../components'
import { ToolbarButtonsField } from '../ToolbarButtonsField'

const trayIconLabel = isMac ? '隐藏状态栏图标' : '隐藏托盘图标'
const trayIconPlace = isMac ? '屏幕顶部状态栏' : isLinux ? '系统托盘' : '任务栏右下角'

const stealthNote = isLinux
  ? 'KDE Plasma 下通过 KWin 把窗口从录屏和截图中排除（需要 Plasma 6.6 及以上）；GNOME 等其他桌面没有相应接口，只能隐藏窗口标题和任务栏图标'
  : '默认开启，尽量让窗口不出现在截图、录屏和屏幕共享里；关闭后可正常截图和共享，立即生效'

/** What still quits the app once the title bar's ✕ is hidden, on this platform with these settings */
function quitWaysNote(hideTrayIcon: boolean, hideDockIcon: boolean): string {
  const ways = [
    !hideTrayIcon && `${trayIconPlace}图标右键选「退出识屏」`,
    isMac && !hideDockIcon && '程序坞图标右键选「退出」',
    `点一下识屏窗口再按 ${isMac ? 'Cmd+Q' : 'Alt+F4'}`
  ].filter(Boolean)
  const last = ways.pop()
  const list = ways.length > 0 ? `${ways.join('、')}，或${last}` : last
  return `开启后标题栏不显示退出按钮（✕），防止误点。仍可以这样退出：${list}`
}

export function AppearanceSection() {
  const {
    theme,
    opacity,
    resizable,
    showOverlayToolbar,
    hideShortcutHints,
    hideHeaderHelp,
    hideHeaderQuit,
    toolbarHoverDelay,
    stealthEnabled,
    hideDockIcon,
    hideTrayIcon,
    updateSetting
  } = useSettingsStore()
  const { ignoreMouse } = useAppStore()

  return (
    <>
      <SettingsCard Icon={Palette} title="界面">
        <div className="space-y-4">
          <Field
            label="背景主题"
            note="做题页面为白色背景时选「浅色」，工具会变为白底黑字，不再显眼"
          >
            <Select value={theme} onValueChange={(val) => updateSetting('theme', val as Theme)}>
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="dark">深色（默认）</SelectItem>
                <SelectItem value="light">浅色（白底黑字）</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field label="窗口透明度" note="拖动可实时预览效果，也可在主界面用快捷键调节">
            <div className="w-60 shrink-0 flex items-center gap-2">
              <span className="text-xs whitespace-nowrap">透明</span>
              <Slider
                min={OPACITY_MIN}
                max={OPACITY_MAX}
                step={OPACITY_STEP}
                value={[opacity]}
                onValueChange={(value) => {
                  updateSetting('opacity', value[0])
                  document.body.style.opacity = value[0].toString()
                }}
              />
              <span className="text-xs whitespace-nowrap">不透明</span>
            </div>
          </Field>

          <Field label="允许调整主窗口大小" note="关闭后鼠标移到窗口边缘不再出现缩放光标">
            <Switch
              className="scale-y-90"
              checked={resizable}
              onCheckedChange={(checked) => updateSetting('resizable', checked)}
            />
          </Field>

          <Field label="隐藏快捷键提醒" note="开启后，主界面底部不再显示各操作的快捷键">
            <Switch
              className="scale-y-90"
              checked={hideShortcutHints}
              onCheckedChange={(checked) => updateSetting('hideShortcutHints', checked)}
            />
          </Field>

          <Field
            label="隐藏帮助按钮"
            note="开启后，标题栏不再显示帮助按钮，可从设置左侧的「帮助」进入"
          >
            <Switch
              className="scale-y-90"
              checked={hideHeaderHelp}
              onCheckedChange={(checked) => updateSetting('hideHeaderHelp', checked)}
            />
          </Field>

          <Field label="隐藏退出按钮" note={quitWaysNote(hideTrayIcon, hideDockIcon)}>
            <Switch
              className="scale-y-90"
              checked={hideHeaderQuit}
              onCheckedChange={(checked) => updateSetting('hideHeaderQuit', checked)}
            />
          </Field>

          <Field
            label="鼠标穿透"
            note="开启后鼠标点击会穿到窗口背后，可直接操作背后的编辑器；不需要悬浮工具条也能使用"
          >
            <Switch
              className="scale-y-90"
              checked={ignoreMouse}
              onCheckedChange={(checked) => {
                void window.api.setIgnoreMouse(checked)
              }}
            />
          </Field>

          <Field
            label="悬浮工具条"
            note="在主窗口上方显示一排按钮，可用鼠标点击替代快捷键操作，按钮随模式变化、可在下方增减，详见帮助中心"
          >
            <Switch
              className="scale-y-90"
              checked={showOverlayToolbar}
              onCheckedChange={(checked) => updateSetting('showOverlayToolbar', checked)}
            />
          </Field>

          {showOverlayToolbar && (
            <Field
              className="pl-4 border-l-2 border-gray-400/70"
              label="悬停触发"
              note="鼠标在按钮上停留指定时间即触发，无需点击；停留过程中按钮下方有进度条"
            >
              <Select
                value={String(toolbarHoverDelay)}
                onValueChange={(val) => updateSetting('toolbarHoverDelay', Number(val))}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">关闭（仅点击触发）</SelectItem>
                  <SelectItem value="500">停留 0.5 秒</SelectItem>
                  <SelectItem value="1000">停留 1 秒</SelectItem>
                  <SelectItem value="2000">停留 2 秒</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}

          {showOverlayToolbar && (
            <div className="pl-4 border-l-2 border-gray-400/70">
              <ToolbarButtonsField />
            </div>
          )}
        </div>
      </SettingsCard>

      <SettingsCard Icon={Shield} title="隐私">
        <div className="flex flex-col gap-5">
          <Field label="隐身模式" note={stealthNote} noteLayout="stacked">
            <Switch
              aria-label="隐身模式"
              checked={stealthEnabled}
              onCheckedChange={(checked) => updateSetting('stealthEnabled', checked)}
            />
          </Field>
          {stealthEnabled && (
            <p className="-mt-2 flex items-start gap-2 rounded-lg border border-amber-600/40 bg-amber-100/80 px-3 py-2 text-xs leading-relaxed text-amber-900">
              <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
              <span>
                {isLinux
                  ? 'Linux 的防录屏只在 KDE Plasma 下生效（由 KWin 排除窗口）；GNOME 等桌面仍可能拍到窗口，可以隐藏窗口后用「手机同步」在手机上看，或关闭屏幕共享。'
                  : '识屏只提供隐身的能力，不保证在你的环境里一定有效。换电脑、升级识屏或系统、换会议软件都可能让它失效，'}
                {!isLinux && (
                  <strong className="font-semibold">需要依赖它时，请每次都先实际测试一遍</strong>
                )}
                {!isLinux && '，方法见「帮助 → 常见问题」'}
              </span>
            </p>
          )}
          {isMac && (
            <Field
              label="隐藏 Dock 图标"
              note="开启后不在程序坞和 Cmd+Tab 切换器中显示，可通过快捷键或状态栏图标唤起窗口"
              noteLayout="stacked"
            >
              <Switch
                aria-label="隐藏 Dock 图标"
                checked={hideDockIcon}
                onCheckedChange={(checked) => updateSetting('hideDockIcon', checked)}
              />
            </Field>
          )}
          <Field
            label={trayIconLabel}
            note={`单击${trayIconPlace}的图标即可框选识别，右键可显示/隐藏窗口、打开设置或退出；共享整个屏幕时对方能看到这个图标，介意可隐藏`}
            noteLayout="stacked"
          >
            <Switch
              aria-label={trayIconLabel}
              checked={hideTrayIcon}
              onCheckedChange={(checked) => updateSetting('hideTrayIcon', checked)}
            />
          </Field>
          <p className="text-xs font-light leading-relaxed">
            图片和语音仅发送到您配置的 AI 或语音识别平台，不经过识屏的服务器。
          </p>
        </div>
      </SettingsCard>
    </>
  )
}
