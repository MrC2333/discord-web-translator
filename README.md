# Discord / Telegram / Fluxer / Twitch / YouTube 外语翻译器

**简体中文** | [English](README.en.md)

自动识别 **Discord**、**Telegram 网页版**与 **Fluxer** 里的外语消息，并在消息下方追加译文。面向中文用户设计，默认翻译成简体中文，也可切换目标语言。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.7.1-blue.svg)](CHANGELOG.md)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5865F2.svg)](manifest.json)

> 支持 Chrome / Edge 等 Chromium 内核浏览器（Manifest V3）。支持 Discord 网页版、Telegram Web K（`web.telegram.org/k`）与 Web A（`web.telegram.org/a`）、Fluxer（`fluxer.app` / `fluxer.com`），不适用于桌面客户端。

![效果演示](docs/mock-demo.png)

## 支持平台

| 平台 | 地址 | 支持情况 |
| --- | --- | --- |
| Discord | `discord.com` | 消息正文、引用、已编辑、链接卡片、划词翻译、发送前翻译 |
| Telegram Web | `web.telegram.org`（K / A） | 消息正文、媒体说明、划词翻译、发送前翻译 |
| Fluxer | `fluxer.app` / `fluxer.com` | 消息正文、引用消息、**论坛帖子列表**、划词翻译、发送前翻译 |
| Twitch | `www.twitch.tv` | **直播弹幕**（正文、被表情切分的句子、纯表情跳过） |
| YouTube | `www.youtube.com` | **直播聊天**（普通消息、超级留言、会员消息；聊天在 iframe 里也能翻） |

## 目录

[功能](#功能) · [安装](#安装) · [使用](#使用) · [翻译源](#翻译源与网络要求) · [隐私](#隐私) · [已知限制](#已知限制) · [常见问题](#常见问题) · [开发](#开发)

---

## 功能

- **五站点支持**：Discord 网页版 + Telegram Web（K / A 两套界面）+ Fluxer + Twitch 直播弹幕 + YouTube 直播聊天
- **频道列表翻译**：可开启左侧频道名翻译，切换服务器/展开分类时自动补译
- **自动翻译**：新消息出现即翻译，译文显示在原文下方；中文、纯 emoji、纯链接会自动跳过
- **发送前翻译**：在聊天框输入母语、按回车发送前自动翻译成设定语言，可选附带原文；`en: 你好` 前缀可临时指定目标语言
- **划词翻译**：用鼠标选中消息里的任意文字，点选区旁的「译」按钮即可翻译，支持复制；也可设为「选中即翻译」
- **引用消息翻译**（Discord / Fluxer）：回复消息里被引用的内容会单独翻译，显示在引用行下方
- **已编辑消息**（Discord）：带「(已编辑)」标记的消息照常翻译，标记和时间戳不会混进译文
- **链接卡片翻译**（Discord）：链接预览 / 机器人卡片里的标题与描述会翻译，显示在卡片下方
- **多种翻译源**：Google、腾讯翻译君、Bing、MyMemory、DeepL、有道智云、LibreTranslate、大模型、腾讯混元（`hunyuan-lite` 免费），以及**浏览器内置端侧翻译（离线、免 Key）**
- **离线兜底**：所有网络翻译源都不可用时，点一次「下载内置翻译包」即可用浏览器自带翻译离线工作（Chrome/Edge 138+）
- **自动切换**：某个源失败、限流或语种不支持时自动换下一个；已配置的 DeepL / 有道 / LibreTranslate / 大模型会自动加入切换队列
- **原文保留**：译文以「译」块追加，不覆盖原文；点击「译」可收起/展开
- **悬浮按钮可拖动**：页面右上角的角色图标（`icons/fab.png`）可以用鼠标拖到任意位置，默认松手后吸附到最近的左右边缘（可在设置里关掉吸附），位置会记住（跨标签页同步）
- **页内设置面板**：点「译」按钮直接弹出设置面板（白底 + 角色水印），全部设置一次可见（设置 / 划词与发送 / 网络 / 大模型 / 其它翻译源），底部还带「复制诊断信息」「检查更新」和版本号，改完立即生效，**不用跳转到扩展页**；按住 Shift 点击或右键则快速开关自动翻译
- **缓存**：相同文本只请求一次，翻页/滚动/切换频道不重复消耗额度
- **编辑跟随**：消息被编辑后自动重新翻译
- **诊断工具**：弹窗内置「复制诊断信息」，方便排查个别消息不翻译的问题

### 截图

| 页内设置面板 | 面板底部（诊断 / 更新 / 版本） |
| --- | --- |
| ![页内设置面板](docs/panel.png) | ![面板底部](docs/panel-bottom.png) |

| 下拉浮层（圆润 + 半透明） |
| --- |
| ![下拉浮层](docs/panel-menu.png) |

| 划词翻译 | 设置页 |
| --- | --- |
| ![划词翻译](docs/select-demo.png) | ![设置页](docs/options.png) |

| 浅色主题下的面板 |
| --- |
| ![浅色主题面板](docs/panel-light.png) |

![Telegram 网页版效果](docs/telegram-demo.png)

![真实 Discord 页面效果](docs/real-discord.png)

---

## 安装

### 30 秒上手

1. 下载最新的 Release 压缩包并解压
2. 打开 `chrome://extensions`（Edge 用 `edge://extensions`），开启右上角「开发者模式」
3. 点「加载已解压的扩展程序」，选择解压后的文件夹（含 `manifest.json` 那一层）
4. 打开并刷新 Discord / Telegram / Fluxer / Twitch / YouTube 页面，右上角出现角色图标即成功

### 方式一：下载 Release（推荐给普通用户）

1. 到 [Releases](../../releases) 下载最新的 `discord-translator-*.zip` 并解压
2. 打开浏览器扩展管理页：
   - Chrome：`chrome://extensions`
   - Edge：`edge://extensions`
3. 打开右上角「开发者模式」
4. 点击「加载已解压的扩展程序」，选择解压后的 **discord-translator** 文件夹（含 `manifest.json` 的那一层）
5. 打开或刷新 <https://discord.com>，右下角出现蓝色「译」按钮即安装成功

> 已经上架 Microsoft Edge 加载项商店，商店版会由浏览器自动更新，不需要手动覆盖文件。
> 上架进度与打包方式见 [SUBMIT-EDGE.md](SUBMIT-EDGE.md)。

### 方式二：从源码安装

```bash
git clone https://github.com/<your-name>/discord-web-translator.git
```

然后按上面第 2–5 步加载 `discord-web-translator` 文件夹即可。本扩展没有构建步骤，源码就是产物。

---

## 使用

- **自动模式**：打开 Discord 即可，外语消息会自动出现译文
- **手动翻译**：点击工具栏扩展图标 → 「翻译当前页消息」
- **划词翻译**：选中消息里的文字 → 点「译」→ 弹出译文卡片（可复制、Esc 关闭）
- **临时关闭**：点击页面右下角的「译」按钮（灰色表示已关闭）
- **修改设置**：点扩展图标 → 「更多设置」，或 `chrome://extensions` 里点「扩展程序选项」

---

## 翻译源与网络要求

| 翻译源 | 是否需要 Key | 说明 |
| --- | --- | --- |
| Google | 否 | 质量稳定，但**中国大陆网络无法直连**，需代理；接口被限流时会自动跳过 |
| 腾讯翻译君 | 否 | **国内可直连**，支持中/英/日/韩/法/德/西等常用语种；俄语等少数语种不支持，会自动回退 |
| Bing | 否 | 使用 Edge 网页翻译的免费接口，接口可能随微软调整而失效 |
| MyMemory | 否 | 免费额度约 5000 字符/天，适合偶尔使用 |
| DeepL | 是 | 官方 API，质量高，免费 Key 每月 50 万字符（api-free.deepl.com） |
| 有道智云 | 是 | 官方 API，国内可直连，免费额度较小；适合无代理用户 |
| LibreTranslate | 视实例 | 自建或私有实例，地址可配置 |
| 腾讯混元 | 是 | 混元 OpenAI 兼容接口（`api.hunyuan.cloud.tencent.com/v1`），一个 API Key 即可，`hunyuan-lite` 免费 |
| 大模型 | 是 | 兼容 OpenAI 接口，推荐 DeepSeek（`https://api.deepseek.com/v1` + `deepseek-chat`），质量最好 |
| 浏览器内置 | 否 | 浏览器端侧翻译，首次点一次「下载内置翻译包」，之后完全离线（Chrome/Edge 138+） |

「自动」模式会按 **浏览器内置（已就绪时）→ Google → 腾讯翻译君 → Bing → MyMemory →（已配置的 DeepL / 有道 / LibreTranslate / 混元 / 大模型）** 依次尝试；某个源失败、语种不支持或原样返回时自动换下一个。

> 想获得最佳效果：在设置里选择「大模型」，填入 DeepSeek 或 OpenAI 的 API Key。

---

## 性能设计

- **翻译源熔断**：某个源连续失败 2 次后进入冷却（普通错误 3 分钟、限流 30 秒），「自动」模式会跳过它
- **令牌桶限速**：允许 2 个突发请求、每 160ms 补充令牌，兼顾并发与礼貌
- **可见优先**：屏幕内的消息优先翻译，长频道不会先翻屏幕外的历史消息
- **失败退避重试**：失败消息 10 秒起按 2 倍退避重试；切回标签页、点「翻译当前页消息」或点「译」按钮都会立即解除熔断并重试
- **原样返回兜底**：某个源对俚语/缩写原样返回（如 `thank u`）时，自动换下一个源
- **快速失败**：网络级错误（被墙/DNS）只尝试一次，429/5xx 才重试

---

## 隐私

- 消息文本只会发送给**你选择的翻译服务**（Google / 腾讯 / Bing / MyMemory / DeepL / 有道 / 你自建的 LibreTranslate 或大模型接口）
- 扩展不收集、不上传任何其它数据；没有统计、没有远程配置
- 翻译缓存保存在浏览器本地（`chrome.storage.local`），30 天过期，最多 1200 条
- 需要访问的域名见 `manifest.json` 的 `host_permissions`

---

## 已知限制

- **代码块**：整条消息会连代码一起送翻译，模型/接口通常会保留代码，但注释可能被翻译
- **剧透**：带 spoiler 的文本不会被翻译（避免剧透外泄）
- **纯图片/附件消息**：没有文字可翻，会跳过
- **翻译结果与原文相同**：如拼写错误（`goos`）或专有名词，接口原样返回时不会显示译文
- **Discord 改版**：选择器基于稳定的 `id` 前缀（`chat-messages-*`、`message-content-*`、`message-reply-context-*`），若官方大改 DOM，可能需要更新 `content/content.js` 顶部常量
- **虚拟列表**：消息滚出屏幕会被回收，重新滚回时从缓存恢复译文，几乎无感
- **仅网页版**：不适用于 Discord / Telegram 桌面客户端
- **Telegram 暂不支持引用与卡片**：目前只翻译消息正文和媒体说明文字；Discord 专属的引用正文、链接卡片翻译尚未适配 Telegram
- **Telegram 虚拟列表**：消息滚出屏幕会被回收，重新滚回时从缓存恢复译文
- **内置翻译需 Chrome/Edge 138+**：语言包首次需要点一次「下载内置翻译包」，之后离线可用
- **Google 需代理或镜像**：部分网络/出口 IP 会被 Google 跳验证码页，可在设置里填「Google 镜像地址」（Cloudflare Worker 等反向代理）
- **Fluxer 选择器**：基于稳定的 `data-flx` 标记（消息行 `data-flx-message-id`、正文 `channel.user-message.render-message-content.div`）；Fluxer 大改 DOM 时可能需要更新 `content/content.js` 顶部常量

---

## 常见问题

**消息下方没有译文？**
先确认工具栏弹窗里的开关是开启状态，并刷新页面。若只有个别消息不翻，点「复制诊断信息」看 `reason` 字段：`same-language` 表示已是目标语言，`empty` 表示没有可翻译文字，`fail` 表示翻译失败。

**所有翻译源都失败，提示「当前免费源均不可用」？**
说明当前网络访问不了这些免费源。可以在页面提示里点「下载内置翻译包」用浏览器离线翻译，或在设置里配置 DeepSeek / 腾讯混元等 API Key。

**Google 一直失败？**
Google 在中国大陆无法直连；另外部分出口 IP 会被 Google 跳验证码页。可在设置里填「Google 镜像地址」（Cloudflare Worker 等反向代理）。

**发送前翻译发出的是原文，或输入框卡住？**
确认版本是 1.6.0+，并在更新后刷新过 Discord 页面。发送前翻译通过模拟粘贴更新编辑器状态；若宿主拒绝写入会取消发送并提示，不会发送「原文 + 译文」混合内容。

**Fluxer 没有反应？**
需要登录 Fluxer 并打开频道；Fluxer 的选择器基于 `data-flx` 标记，若其大改 DOM 可能需要更新扩展。

**Telegram 的引用消息为什么不翻译？**
目前 Telegram 只翻译消息正文与媒体说明，引用与链接卡片尚未适配。

**自动更新（`install-autoupdate.bat`）干什么的？**
运行一次后，每次开机（以及可选的计划任务）会检查 GitHub 最新 Release，自动把新版本文件覆盖到扩展目录。
它只覆盖文件，**没法替你点「重新加载」**——浏览器扩展管理页不接受外部程序操作，所以更新后需要在
`chrome://extensions` 或 `edge://extensions` 点一下「重新加载」，再刷新聊天页面。
日志在 `%LOCALAPPDATA%\dxt-updater\update.log`，出问题先看它。
如果提示 Access denied，右键该 bat → 以管理员身份运行，或改用 PowerShell 直接执行 `tools/install-autoupdate.ps1`。

---

## 开发

本扩展没有构建步骤，浏览器直接加载源码即可调试。

```bash
# 静态校验 + 单元测试（无需网络）
npm test

# 真实浏览器端到端测试（需要本机安装 Edge）
npm run test:e2e

# 商店包冒烟测试：先打包，再把产物装进 Edge 跑一遍
npm run test:store

# 生成商店素材（图标、磁贴、1280x800 截图）
npm run assets
```

- `test/validate.cjs`：manifest、文件引用、脚本语法、UTF-8 编码、权限域名、商店素材尺寸
- `test/background.test.cjs`：翻译源解析、回退、熔断、缓存等（mock fetch）
- `test/e2e-extension.mjs`：真实 Edge 加载扩展，验证 Service Worker、设置页、discord.com 注入、引用/已编辑消息、划词翻译与 Telegram
- `test/store-e2e.mjs`：加载 `dist-store/` 里打好的商店包，验证 `store=true` 生效、不请求 GitHub、无 `downloads` 权限
- 端到端默认无头运行；需要验证真实翻译源时用 `set E2E_HEADFUL=1`（无头浏览器会被 Bing 等站点风控返回 401）
- `test/mock-discord.html`：模拟 Discord DOM 的交互测试页（自带 chrome API 桩，直接用浏览器打开）
- `test/mock-telegram-k.html` / `test/mock-telegram-a.html`：模拟 Telegram Web K / A 的消息结构

> `e2e-extension.mjs` 在受限容器/沙箱中可能无法启动 Chromium，需要在普通桌面环境运行。

### 目录结构

```
discord-translator/
├── manifest.json               # MV3 清单
├── background/
│   └── service-worker.js       # 翻译调度：多源回退、熔断、限速、缓存
├── content/
│   ├── content.js              # 消息发现、语言判断、译文渲染、划词翻译
│   └── content.css             # 译文块 / 划词卡片样式
├── popup/                      # 工具栏弹窗
├── options/                    # 设置页
├── shared/
│   ├── langs.js                # 公用语言与翻译源列表
│   └── build.js                # 构建标记（store 版由打包脚本改写）
├── icons/                      # 图标（tools/make-icons.py 生成）
├── store/                      # 商店素材与上架文案（listing-zh/en.md）
├── test/                       # 单元测试、静态校验、E2E、模拟页面
├── tools/                      # 图标、预览、商店打包与截图脚本
├── docs/                       # README 截图 + 隐私政策页
├── .github/workflows/ci.yml    # GitHub Actions：npm test + 商店包可构建
├── package.json
├── SUBMIT-EDGE.md              # 上架 Microsoft Edge 加载项的操作手册
├── CHANGELOG.md
├── CONTRIBUTING.md
└── LICENSE
```

### 适配 Discord 的要点

Discord 的 `className` 是构建哈希（如 `messageContent_2i8Bfm`），不能作为选择器。扩展只用稳定的 `id` 前缀：

- 消息行：`li[id^="chat-messages-"]`
- 消息正文：`[id^="message-content-"]`（回复里可能有两个：引用正文 + 回复正文）
- 引用区：`[id^="message-reply-context-"]`

同时用 `MutationObserver` 监听新消息与编辑，并每 3 秒做一次兜底扫描，兜住虚拟列表回收和 SPA 路由切换。

---

## 发布到 GitHub

```bash
git init
git add .
git commit -m "feat: Discord 外语翻译器 v1.4.5"
git branch -M main
git remote add origin https://github.com/<your-name>/discord-web-translator.git
git push -u origin main
```

打 Release 时，把仓库根目录打包为 `discord-translator-1.7.1.zip`（包含 `manifest.json` 及其引用文件即可）上传到 Releases。CI 会在 push/PR 时自动运行 `npm test`。

### 两条发布通道

| | 自托管版（GitHub Release） | 商店版（Microsoft Edge 加载项） |
| --- | --- | --- |
| 更新方式 | `install-autoupdate.bat` 开机自动覆盖 | 浏览器自动更新 |
| 扩展内更新提示 | 有 | 无（`DXT_BUILD.store` 为 true 时关闭） |
| `downloads` 权限 | 需要 | 不需要，打包时移除 |
| 打包命令 | 全量目录 | `node tools/pack-store.cjs` |

商店版的上架流程见 [SUBMIT-EDGE.md](SUBMIT-EDGE.md)。

---

## 贡献

欢迎提交 Issue 与 PR，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)

## 免责声明

本项目为个人学习/自用工具，与 Discord、Rockstar/Take-Two、Google、腾讯、微软、DeepL、有道均无关联。使用的免费翻译接口均为各站点网页版内部接口，可能随时变更或限流；请遵守对应服务条款，勿用于商业用途。
