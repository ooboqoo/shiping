# 识屏 Linux 版使用说明

这份文档讲 Linux 上怎么装、怎么开始用，以及几处和 Windows / macOS 不一样的地方。功能本身和另外两个平台一样，先看 [README](../README.md) 的「功能一览」和「常用快捷键」。

## 一、安装与启动

| 发行版 | 下载 | 安装 / 启动 |
| ------ | ---- | ----------- |
| 任意发行版 | `shiping-*.AppImage` | `chmod +x shiping-*.AppImage`，然后双击或 `./shiping-*.AppImage` |
| Debian / Ubuntu | `shiping-*.deb` | `sudo apt install ./shiping-*.deb` |
| Fedora / RHEL / openSUSE | `shiping-*.rpm` | `sudo dnf install ./shiping-*.rpm` |

**AppImage 提示 `AppImages require FUSE to run`** 表示系统里没有 FUSE 2，二选一：

```bash
sudo dnf install fuse-libs      # Fedora / RHEL；Debian/Ubuntu 用 sudo apt install libfuse2
```

或者不装 FUSE，直接让 AppImage 自己解包运行：

```bash
./shiping-*.AppImage --appimage-extract-and-run
```

装好并启动一次后，程序会在 `~/.local/share/applications/io.github.ooboqoo.shiping.desktop` 写入启动项（deb / rpm 由安装包自带）。这个启动项有两个用途：让系统认识「识屏」这个应用（Wayland 授权全局快捷键时要用），以及让应用菜单 / 桌面环境里能找到它。没有 FUSE 时这个启动项会自动带上 `--appimage-extract-and-run`。

Wayland 会话下第一次启动会自己重启一次（约一两秒），换成 XWayland 运行，窗口才能置顶、定位、提到前台；双击 AppImage、从应用菜单或终端启动都一样，不是崩溃。想用原生 Wayland 就启动时加 `--ozone-platform=wayland`。

启动后主窗口出现，同时托盘（通知区域）出现识屏图标。GNOME 默认不显示托盘图标，需要装 [AppIndicator 扩展](https://extensions.gnome.org/extension/615/appindicator-support/) 才能看到（Fedora 默认已装并启用）；KDE、Xfce、Cinnamon 等自带。

## 二、第一次打开要做的三件事

1. **填 API Key**：首次打开会弹出配置提示，选平台、填 `API Key`。推荐 DeepSeek，地址已默认填好；换成其他兼容 OpenAI 接口的平台时，`API Base URL` 和模型名一起改。见 [README 快速开始](../README.md#快速开始)。
2. **给两种模式各选一个模型**：`设置 → AI 模型` 保存配置，再到 `截图模式`、`对话模式` 分别选用。截图模式必须选**能识图**的模型。
3. **允许全局快捷键**：如果用的是 Wayland 会话，系统会弹出一个「添加键盘快捷键 / Add Keyboard Shortcuts」的窗口，点右上角的 **添加（Add）** 就行。这个窗口的细节见下一节。

## 三、系统弹出的「添加键盘快捷键」窗口怎么用

Wayland 下不允许应用自己抢键盘，全局快捷键必须交给桌面分配，所以第一次绑定（以及之后每次改动快捷键）系统会问你一次。窗口长这样：

- 标题：**添加键盘快捷键 / Add Keyboard Shortcuts**
- 上面一行说明：这些快捷键会在全局生效，之后可以在应用自己的设置页里改
- 中间列表：每一行是一项功能。**左列是程序内部的按键名**（如 `CommandOrControl+Alt+S`），**右列是它在系统里实际生效的按键**（如 `Ctrl+Alt+S`）
- 右上角两个按钮：
  - **添加 / Add**：允许，把这些按键交给识屏。之后关掉窗口、切到别的应用，按键一样有效
  - **取消 / Cancel**：这次不授权。识屏拿不到系统级快捷键，`设置 → 快捷键` 里会显示注册失败；下次启动识屏、或在设置里改一次快捷键，会重新弹窗

几个常见疑问：

- **为什么左列是英文？** 那是应用内部传给系统的按键标识，不是给人读的名字；以右列（`Ctrl+Alt+S` 这种）为准，和 README 里的快捷键表一致。
- **为什么列表里有很多项？** 程序把当前配置的全部快捷键一次交给系统，列表就是 `设置 → 快捷键` 里的全部条目；某项暂时用不上也会列出来，不会影响使用。
- **点了取消 / 顺手关掉了窗口怎么办？** 重启识屏会重新弹窗；也可以到 `设置 → 快捷键` 把某个键改一下再改回来，触发一次重新绑定。Wayland 下不授权基本就拿不到全局快捷键，所以这一步别跳过。
- **每次都要点一次吗？** 只在「第一次」和「快捷键有改动」时问，正常使用不会每次启动都弹。
- **能不能事后在系统设置里改？** 部分桌面（如 KDE）会在系统快捷键设置里列出这些条目；GNOME 没有对应界面，改键请回识屏的 `设置 → 快捷键`。

## 四、Linux 快捷键

和 Windows 用同一套 `Ctrl` 组合键（macOS 上的 `⌥` 对应 Linux 的 `Ctrl`）：

| 操作 | Linux |
| ---- | ----- |
| 截图解题（新开对话） | `Ctrl+Enter` |
| 框选识别 | `Ctrl+Alt+S` |
| 追加截图 | `Ctrl+Shift+Enter` |
| 框选追加截图 | `Ctrl+Alt+A` |
| 对话模式：出提示 | `Ctrl+G` |
| 对话模式：切换自动 / 手动 | `Ctrl+Shift+G` |
| 语音转录 / 开始停止监听 | `Ctrl+T` |
| 停止生成 | `Ctrl+.` |
| 切换截图 / 对话模式 | `Ctrl+Shift+M` |
| 隐藏 / 显示窗口 | `Ctrl+H` |
| 鼠标穿透 | `Ctrl+M` |
| 上翻 / 下翻 | `Ctrl+J` / `Ctrl+K` |

全部快捷键都能在 `设置 → 快捷键` 里改或清空。

## 五、Linux 上各功能的实际表现

| 功能 | Linux 上的情况 |
| ---- | -------------- |
| 截图 / 框选 | X11 会话直接截屏，和 Windows 一样。原生 Wayland 会话（启动时加了 `--ozone-platform=wayland`）走 xdg-desktop-portal，**每次截图都可能弹一次授权框**，多屏框选也受限 |
| 窗口置顶 / 定位 | 程序通过 XWayland 运行（启动时自己重启一次换成 XWayland），所以置顶、移动窗口、半透明、窗口出现在当前显示器上都正常。原生 Wayland 下应用不能自己定位和置顶，KDE 会由 KWin 补上置顶，GNOME 下窗口可能出现在别的显示器且不会自己跳到前面 |
| 隐身模式（防录屏） | **KDE Plasma 6.6 及以上有效**：通过 KWin 脚本把窗口从录屏和截图中排除。GNOME 等其他桌面没有给普通应用的接口，只能隐藏窗口标题和任务栏图标，**挡不住录屏和屏幕共享**——这种桌面请隐藏窗口后改用「手机同步」在手机上看 |
| 系统音频（对话模式） | Linux 的屏幕采集不提供系统声音，程序自动选用 PulseAudio / PipeWire 输出设备的 `Monitor` 音源；识别不到声音时到 `设置 → 语音 → 对方音源` 手动选以 `Monitor of ...` 开头的设备 |
| 手机同步 | 开了防火墙要放行 8790 端口：`sudo ufw allow 8790/tcp` 或 `sudo firewall-cmd --add-port=8790/tcp`（firewalld 加 `--permanent` 并 reload 才会持久） |
| 应用内更新 | AppImage 支持自动更新；deb / rpm 到发布页下载新包覆盖安装 |

## 六、常见问题速查

| 现象 | 原因与处理 |
| ---- | ---------- |
| 双击 AppImage 没反应 / 提示 FUSE | 见第一节，装 `fuse-libs` 或加 `--appimage-extract-and-run` |
| 双击后要等一两秒窗口才出来，屏幕闪一下 | Wayland 下程序会自动以 XWayland 重启一次，正常现象 |
| 启动后在当前屏幕找不到窗口 | 自己加了 `--ozone-platform=wayland` 的话，GNOME 会把窗口放到别的显示器且不会跳到前台；去掉这个参数（默认走 XWayland） |
| 快捷键全部没反应 | Wayland 下多半是没在系统的「添加键盘快捷键」窗口点「添加」。重启识屏重新授权，或到 `设置 → 快捷键` 改一次键触发重绑 |
| `设置 → 快捷键` 显示注册失败 | 该键被别的软件占用了（如 `Ctrl+Alt+A` 是 QQ 截图键），换一个键；或者上次授权被取消 |
| 托盘里找不到识屏图标 | GNOME 需要 AppIndicator 扩展；也检查 `设置 → 界面与隐私 → 显示托盘图标` 是否被关掉 |
| 退出软件 | 托盘图标上右键 →「退出识屏」（GNOME 装好扩展后同样在托盘菜单里） |
| 原生 Wayland 下窗口不能置顶、截图老弹授权框 | 去掉 `--ozone-platform=wayland`，用默认的 XWayland 模式 |
| 对话模式收不到对方声音 | 到 `设置 → 语音 → 对方音源` 选 `Monitor of ...`；PipeWire 下没有 Monitor 设备时先 `pactl list short sources` 确认 |
| 手机打不开二维码里的地址 | 防火墙没放行 8790；手机别连访客网络、先关掉手机上的代理 / VPN |
| 隐身没生效 | 只有 KDE Plasma 6.6+ 支持；其它桌面请用「手机同步」代替。任何时候都要自己实测，见 [README 隐身模式](../README.md#隐身模式共享屏幕时保护隐私) |

还是不行的话，[提 Issue](https://github.com/ooboqoo/shiping/issues/new) 时附上：识屏版本、`echo $XDG_SESSION_TYPE` 和 `echo $XDG_CURRENT_DESKTOP` 的输出、发行版和版本号、报错原文（API Key 记得打码）。

## 七、从源码运行

```bash
npm install
npm run dev         # 开发模式
npm run build:linux # 打包 AppImage + deb + rpm
```

注意：`npm run dev` 不会写上面说的 `.desktop` 启动项，Wayland 全局快捷键可能注册不上，要验证这部分请用打包后的 AppImage、deb 或 rpm。
