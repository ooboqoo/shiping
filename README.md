# 识屏 Shiping

> 屏幕上的内容，截一下、框一下，AI 就看懂：题目、代码、报错、图表、外文资料，按下快捷键就有解答。平时常驻后台，随叫随到。听对话时，对方说完就有提示。隐身模式可以让窗口不出现在屏幕共享和录屏画面里（是否生效因电脑和软件而异，用前请自己测试）。本软件开源免费，用你自己的 AI 平台和 API Key。

> 本项目原名「截屏解题助手」（仓库 `interview-coder-cn`），2026 年 10 月改名为「识屏 Shiping」。适用面更广，且不丢原有的功能和设置。

## 功能一览

### 框选识别

按 `⌥⇧ S`（Windows 为 `Ctrl+Alt+S`）或单击菜单栏（Windows 为通知区域）里的识屏图标，拖出要识别的一块，松开鼠标就有解答；看完按 `Esc`，窗口隐藏，键盘回到原来的应用。看不懂的代码、报错、图表、外文，框出来就有解释或翻译。还有下一部分就按 `⌥⇧ A`（Windows 为 `Ctrl+Alt+A`）框选追加截图，接在当前对话后面一起解答。想针对框出的这块问点什么，就按住 `Shift` 再松开鼠标：截图先不发，写好问题按 `Enter` 一起发给 AI；习惯每次都先提问的，在「设置 → 截图模式 → 框选后」选「先输入问题」，这时按住 `Shift` 松开就是直接发送。识屏因此可以常驻后台，窗口隐藏时只占用「隐藏 / 显示窗口」「框选识别」「框选追加截图」三个快捷键。

![框选识别演示：框出一段英文，出中文翻译](docs/demo-videos/2-snip.gif)

### 截图模式

按 `⌥ Enter`（Windows 为 `Ctrl+Enter`）截取屏幕，视觉模型流式给出解答。题目一屏放不下就按 `⌥⇧ Enter`（Windows 为 `Ctrl+Shift+Enter`）追加截图，也可以追问，上下文连续。

![截图模式演示](docs/demo-videos/1-screenshot-mode.gif)

### 对话模式

实时识别对方说的话，对方说完一句，右侧就出提示：一句能直接说出口的开场，加几个要点。采集的是系统音频，线上会议里就是对方的声音，自己说话不会触发；也可以按 `⌥ G`（Windows 为 `Ctrl+G`）随时出提示。

使用前在「设置 → 语音」选择识别服务并填写对应的 API Key，点窗口顶部的「对话」切过去，按 `⌥ T`（Windows 为 `Ctrl+T`）开始监听。

| 语音识别服务                                                                            | 特点                                                                                                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [百炼 Fun-ASR](https://help.aliyun.com/zh/model-studio/get-api-key)（默认）             | 适合中文，约 0.02 元/分钟                                                                              |
| [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime-transcription) | `gpt-live-transcribe`，适合英文及多语言，按 OpenAI API 用量计费；需要能直连 OpenAI，不经过「网络代理」 |

两家的 API Key 分开填写，和 AI 模型的 Key 也互不影响；切换服务后重新开始监听生效。音频会发给所选服务，请先征得对话参与者同意。

下图是客服答疑：场景提示词在「设置 → 对话模式」里自己写，产品资料在「设置 → 资料库」里导入，提示就照着资料答，不是模型自己编的。

![对话模式演示：客服接到售前咨询电话，右侧实时给出答复和要点](docs/demo-videos/3-conversation-mode.gif)

### 手机同步

解答和提示实时同步到手机浏览器，电脑屏幕上可以不留窗口：按 `⌥⇧ H`（Windows 为 `Ctrl+Shift+H`）把主窗口收成一个小条，剩下的在手机上看。手机底部的按钮能让电脑截图、追加截图、出提示、开始 / 停止监听、停止生成和上下翻页，顶部的标签还能切换电脑当前的模式；电脑上按翻页快捷键，手机也跟着翻。

在「设置 → 手机同步」打开，同一 Wi-Fi 下扫二维码即可；用流量看需要自己的服务器跑中转服务（见 [relay/README.md](relay/README.md)）。二维码链接相当于查看和操作密码，别外发，泄露了点「更换二维码」。

![手机同步演示：电脑上只剩一个悬浮条，手机上点「截图」，解答实时同步到手机](docs/demo-videos/4-mobile-sync.gif)

### 隐身模式：共享屏幕时保护隐私

开会演示、远程协作、直播录屏时，屏幕上难免有不想让别人看到的东西：和 AI 的对话、资料库里的简历和笔记。隐身模式让识屏的窗口不出现在屏幕共享和录屏画面里，你照常看、照常用，别人只看到窗口底下的内容（下图左边是你看到的，右边是对方看到的）。

隐身模式默认开启，可以在「设置 → 界面与隐私」关闭。菜单栏 / 托盘图标不在隐身范围内，也可以在同一处隐藏。

> [!WARNING]
> **识屏只提供隐身的能力，不保证它在你的环境里一定有效，需要依赖它时请务必每次都自己实际测试。** 隐身靠的是操作系统和会议软件的配合：换一台电脑、升级识屏或操作系统、换会议软件（或者它升级了、换了共享方式），都可能让隐身失效，对方看到窗口、黑框或窗口边缘。少数会议软件、浏览器和录屏方式本来就能拍到窗口。
>
> 测试方法：用手机或另一台电脑加入同一个会议，按正式使用时的方式共享屏幕（共享整个屏幕还是某个窗口要一致），打开平时要用的设置（鼠标穿透、悬浮工具条等），把截图、追问、切换模式、隐藏再显示窗口、拖动窗口边缘都做一遍，看对方画面里有没有识屏。只是在浏览器里共享屏幕的，也可以打开 [WebRTC 测试页](https://mozilla.github.io/webrtc-landing/gum_test.html) 点「Screen capture」自己看。

![隐身模式演示：左边是你看到的，右边是共享屏幕时对方看到的](docs/demo-videos/5-stealth.gif)

别人测过能用，不代表在你的电脑上也能用；你的测试结果欢迎到 [Telegram 群](https://t.me/shipingexe) 或 [#21](https://github.com/ooboqoo/shiping/issues/21) 分享。

## 适用场景

| 场景                               | 用法                                                         |
| ---------------------------------- | ------------------------------------------------------------ |
| 看不懂的代码、报错、图表、外文资料 | 框选识别（「通用问答」场景）：解释、翻译、总结               |
| 算法笔试 / 在线编程题              | 截图模式「解算法题」：思路和完整代码，默认用 TypeScript      |
| 英语机试 / 能力测评 / 其他在线考试 | 截图模式「英语考试」「能力测评」「通用问答」                 |
| 技术面试                           | 对话模式「技术面试」；对方共享编程题时按 `⌥⇧ M` 切到截图模式 |
| HR 面 / 英文面试                   | 对话模式「行为面试」「英文面试」                             |
| 以上都不是                         | 在设置里新增自定义场景，写自己的提示词                       |

## 快速开始

1. **下载安装**：到 [Releases](https://github.com/ooboqoo/shiping/releases) 下载，Windows 用 `setup.exe`，macOS 用 `.dmg`（需要 macOS 13 及以上；目前只有 Apple 芯片版本，Intel 芯片请[从源码运行](#从源码运行)），Linux 用 `.AppImage`（免安装）或 `.deb`。首次打开的注意事项见 [Wiki 教程](https://github.com/ooboqoo/shiping/wiki/%E7%9B%B4%E6%8E%A5%E4%B8%8B%E8%BD%BD%E5%AE%89%E8%A3%85%E5%8C%85%E4%BD%BF%E7%94%A8)
2. **配置 AI**：首次打开会提示填写 `API Base URL` 和 `API Key`。推荐 [DeepSeek](https://platform.deepseek.com/)，地址已经默认选好，填上 API Key 即可，两种模式都能用；其他兼容 OpenAI API 的平台也可以，如 [OpenRouter](https://openrouter.ai/)、OpenAI 官方（只填 `API Key`）、[硅基流动](https://cloud.siliconflow.cn/i/SG8C0772)。常用平台的填法见 Wiki 的[对照表](https://github.com/ooboqoo/shiping/wiki/AI%E6%A8%A1%E5%9E%8B%E9%85%8D%E7%BD%AE%E4%B8%8E%E8%B0%83%E7%94%A8%E5%A4%B1%E8%B4%A5#%E5%B8%B8%E7%94%A8%E5%B9%B3%E5%8F%B0%E7%9A%84%E5%A1%AB%E6%B3%95)
3. **为两种模式选模型**：「设置 → AI 模型」可以保存多套配置，再到「截图模式」「对话模式」分别选用。截图模式需要**能识图的模型**，对话模式建议选打开「关闭思考」的**快模型**；难题想让模型多想一会儿，可以把「思考强度」调高

AI 请求默认跟随系统代理（含 PAC），可以在「设置 → 网络代理」改成自定义代理（HTTP / HTTPS / SOCKS5）或直连。平台或网关要求额外请求头的（如 Azure 的 `api-key`），在配置的「高级 → 自定义请求头」里每行填一个 `名称: 值`。

## 更多功能

- **资料库**：在「设置 → 资料库」导入简历、项目笔记（PDF、Word、Markdown、TXT），或粘贴准备好的问答，AI 作答时优先参考，每份资料可以分别用于两种模式。资料只保存在本机，但会随每次请求发给 AI 平台，建议每个模式不超过 3 万字
- **外部知识库**：资料多到不适合每次全文发送时，可以在「设置 → 资料库 → 外部知识库」接入自己部署的 [RAGFlow](https://ragflow.io/) 知识库，每次请求前按问题检索几段资料随请求发出。接口地址填 RAGFlow 的访问地址加 `/api/v1/dify`，如 `http://127.0.0.1/api/v1/dify`（RAGFlow 云服务是 `https://cloud.ragflow.io/api/v1/dify`，API Key 需要付费套餐）；API Key 在 RAGFlow 的「设置 → API」里创建；知识库 ID 是知识库页面地址末尾那串 ID。接口沿用 [Dify 外部知识库 API](https://docs.dify.ai/zh/cloud/use-dify/knowledge/external-knowledge-api) 的格式，实现了它的其他服务也能接
- **不打扰手上的事**：窗口置顶半透明，当前页面不会失焦；可以开鼠标穿透，快捷键冲突时用悬浮工具条点按钮操作
- **把自己的回答也记下来**：对话模式默认只听对方（系统音频，或在「设置 → 语音 → 对方音源」选的虚拟声卡等输入）。在「设置 → 对话模式 → 对话音源」选「对方音源 + 自己的麦克风」，自己说的话也会识别出来，标成「我（实际回答）」，后面的提示会顺着你实际说的往下接，但自己说话不会触发或打断提示。两路同时识别会增加识别费用，还需要麦克风权限；外放的会议声音可能被麦克风收进来当成你说的，建议戴耳机，用之前先拿真实会议试一下两边分不分得开
- **对话记录**：在「设置 → 对话模式」打开「保存对话记录到本地」，每段对话存成一个 Markdown 文件，方便复盘

## 常用快捷键

| 操作                       | macOS       | Windows             |
| -------------------------- | ----------- | ------------------- |
| 截图解题（新开对话）       | `⌥ Enter`   | `Ctrl+Enter`        |
| 框选识别（框一块区域解答） | `⌥⇧ S`      | `Ctrl+Alt+S`        |
| 追加截图                   | `⌥⇧ Enter`  | `Ctrl+Shift+Enter`  |
| 框选追加截图               | `⌥⇧ A`      | `Ctrl+Alt+A`        |
| 对话模式：出提示           | `⌥ G`       | `Ctrl+G`            |
| 对话模式：切换自动 / 手动  | `⌥⇧ G`      | `Ctrl+Shift+G`      |
| 语音转录 / 开始停止监听    | `⌥ T`       | `Ctrl+T`            |
| 停止生成                   | `⌥ .`       | `Ctrl+.`            |
| 切换截图 / 对话模式        | `⌥⇧ M`      | `Ctrl+Shift+M`      |
| 隐藏 / 显示窗口            | `⌥ H`       | `Ctrl+H`            |
| 鼠标穿透                   | `⌥ M`       | `Ctrl+M`            |
| 上翻 / 下翻（手机同步翻）  | `⌘J` / `⌘K` | `Ctrl+J` / `Ctrl+K` |

所有快捷键都可以在「设置 → 快捷键」里修改或清除，完整列表见应用内的「帮助中心」。Linux 使用与 Windows 相同的 `Ctrl` 组合键（见下方 [Linux 版说明](#linux-版说明)）。

## Linux 版说明

装好之后的完整操作步骤（包括系统弹出的「添加键盘快捷键」授权窗口怎么点）、快捷键表和常见问题，见 [Linux 版使用说明](docs/linux.md)。下面是几个要点：

- **安装包**：AppImage 免安装，`chmod +x` 后直接运行；deb 用 `sudo apt install ./shiping-*.deb` 安装，Fedora / RHEL / openSUSE 用 `sudo dnf install ./shiping-*.rpm`。AppImage 依赖 FUSE 2：Fedora 提示 `AppImage requires FUSE` 时执行 `sudo dnf install fuse-libs`，或改用 `./shiping-*.AppImage --appimage-extract-and-run` 启动。AppImage 支持应用内更新，deb / rpm 需要到发布页下载新包覆盖安装。
- **隐身模式**：KDE Plasma 下会通过 KWin 脚本把窗口从录屏和截图中排除（需要 Plasma 6.6 及以上；应用会在运行期间通过 D-Bus 加载该脚本）；GNOME 等其他桌面没有相应接口，只能隐藏窗口标题和任务栏图标，**不能阻止录屏或屏幕共享拍到窗口**，可以隐藏窗口后用「手机同步」在手机上看。
- **全局快捷键**：Wayland 下通过 XDG GlobalShortcuts 门户注册（GNOME 48+、KDE Plasma 支持；首次使用或改动快捷键后系统会弹窗请求授权），XWayland 下同样有效，不再依赖 X11 按键抓取。程序默认通过 XWayland 运行，因为原生 Wayland 不允许应用自行定位窗口、置顶或把窗口提到前台；启动时会自动带上 `--ozone-platform=x11` 重启一次（约一两秒，双击 AppImage、从应用菜单或终端启动都一样），这是正常的。想用原生 Wayland，启动时加 `--ozone-platform=wayland`，KDE 下会由 KWin 补上置顶和防录屏，GNOME 下则无法置顶。
- **快捷键授权**：Wayland 下第一次使用（或改动快捷键后）系统会弹出授权窗口，请在窗口里允许。GNOME 50+ / xdg-desktop-portal 1.21+ 还要求应用有已安装的 `io.github.ooboqoo.shiping.desktop`；deb 会自动安装，AppImage / 解压版首次运行会把同样的条目写到 `~/.local/share/applications`，以便系统识别应用身份。从源码 `npm run dev` 运行时不写这个条目，Wayland 全局快捷键可能无法注册，验证该功能请用 AppImage 或 deb。
- **截图**：X11 直接截屏；原生 Wayland 经 xdg-desktop-portal 授权，可能每次截图都弹出授权框，且多屏框选受限。建议在 X11 会话下使用。
- **系统音频**：Linux 的 `getDisplayMedia` 不提供系统音频，程序自动使用 PulseAudio / PipeWire 输出设备的 Monitor 音源；找不到时在「设置 → 语音 → 对方音源」手动选择以 `Monitor` 开头的设备。
- **手机同步**：启用了 ufw / firewalld 时需放行 8790 端口：`sudo ufw allow 8790/tcp` 或 `sudo firewall-cmd --add-port=8790/tcp`。

## 遇到问题

先看报错原文：截图模式在答案区顶部的「API 调用失败」下面，对话模式在提示卡片的「生成失败：……」里。常见问题整理在 Wiki 里：

- [AI 模型配置与调用失败](https://github.com/ooboqoo/shiping/wiki/AI%E6%A8%A1%E5%9E%8B%E9%85%8D%E7%BD%AE%E4%B8%8E%E8%B0%83%E7%94%A8%E5%A4%B1%E8%B4%A5)：404、401、模型名不对、模型看不到截图、一直「正在生成」、中转站的 Key 用不了
- [截图问题](https://github.com/ooboqoo/shiping/wiki/%E6%88%AA%E5%9B%BE%E9%97%AE%E9%A2%98)：截错屏幕、只截题目区域、截图是黑的、截图没保存
- [窗口与快捷键问题](https://github.com/ooboqoo/shiping/wiki/%E7%AA%97%E5%8F%A3%E4%B8%8E%E5%BF%AB%E6%8D%B7%E9%94%AE%E9%97%AE%E9%A2%98)：网页全屏时透明度跳变、启动就崩溃、快捷键没反应
- [语音与对话模式](https://github.com/ooboqoo/shiping/wiki/%E8%AF%AD%E9%9F%B3%E4%B8%8E%E5%AF%B9%E8%AF%9D%E6%A8%A1%E5%BC%8F)：识别不到声音、转录后 AI 不回答、对话模式不出提示
- **手机同步打不开**：电脑能打开、手机打不开，多半是防火墙没放行。Windows 到「Windows 安全中心 → 防火墙和网络保护 → 允许应用通过防火墙」给本应用勾上当前网络那一列（专用 / 公用分开算），macOS 到「系统设置 → 网络 → 防火墙 → 选项」允许传入连接；手机不要连访客网络，先关掉手机上的代理 / VPN。换了 Wi-Fi 需要重新扫码

没找到答案再[提 Issue](https://github.com/ooboqoo/shiping/issues/new)，请附上软件版本、操作系统、所用平台和模型，以及报错原文（API Key 记得打码）。日常使用交流可以加 [Telegram 群](https://t.me/shipingexe)。

## 从源码运行

需要先安装 [Node.js](https://nodejs.org/zh-cn/download)：

```bash
npm install
npm run dev         # 开发模式运行
npm run build:mac   # 打包 macOS 安装包
npm run build:win   # 打包 Windows 安装包
npm run build:linux # 打包 Linux 安装包（AppImage + deb）
```

可以在项目根目录创建 `.env` 预配置 AI 平台，启动时作为默认值：

```env
API_BASE_URL="https://openrouter.ai/api/v1"
API_KEY="sk-1234567890"
MODEL="gpt-5-mini" # 可选
```

## 许可协议

[CC BY-NC 4.0](LICENSE)：可以自由使用、修改和分发，注明出处即可，但不得用于商业用途（包括售卖、集成进商业产品或 SaaS 服务），商业授权请联系作者。请遵守所在场合的规则和相关法律法规，使用本软件产生的后果由使用者自行承担。
