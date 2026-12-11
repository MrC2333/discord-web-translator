# 五站点外语翻译器

**简体中文** ｜ [English](README.en.md)

> 在 **Discord**、**Telegram 网页版**、**Fluxer**、**Twitch**、**YouTube** 上，把外语消息、帖子、弹幕、直播聊天就地翻成你的语言。
> 译文贴在原文下方，原文一个字都不动。

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.8.0-blue.svg)](CHANGELOG.md)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5865F2.svg)](manifest.json)
[![No Build](https://img.shields.io/badge/build-none-success.svg)](#从源码安装)
[![Tests](https://img.shields.io/badge/tests-176%20passed-brightgreen.svg)](#测试)

**支持平台**

| Discord | Telegram Web | Fluxer | Twitch | YouTube |
| :---: | :---: | :---: | :---: | :---: |
| 消息 / 引用 / 卡片 | K 与 A 两套界面 | 消息 + 论坛帖子 | 直播弹幕 | 直播聊天 |

适用 Chrome / Edge 等 Chromium 内核浏览器（Manifest V3，需 138+ 才能用内置离线翻译）。
**不适用于各家的桌面客户端**——它们不走网页 DOM，扩展无法注入。

![Discord 实际效果](docs/real-discord.png)

---

## 目录

| 想做什么 | 去看 |
| --- | --- |
| 先装上再说 | [快速开始](#快速开始) |
| 看看都能干什么 | [功能](#功能) |
| 弄明白它怎么翻的 | [翻译源](#翻译源) |
| 让翻译更快更准 | [性能与精度设计](#性能与精度设计) |
| 出问题了 | [常见问题](#常见问题) |
| 想改代码 / 加站点 | [开发](#开发) · [站点适配笔记](#站点适配笔记) |

---

## 快速开始

### 三十秒装好

1. 到 [Releases](../../releases) 下载最新的 `discord-translator-*.zip`，解压
2. 打开 `chrome://extensions`（Edge 用 `edge://extensions`），打开右上角「**开发者模式**」
3. 点「**加载已解压的扩展程序**」，选中解压出来的文件夹（里面有 `manifest.json` 那一层）
4. 刷新 Discord / Telegram / Fluxer / Twitch / YouTube 页面

右上角出现一个角色头像，就装好了。点它打开设置面板。

> **Edge 加载项商店版**会由浏览器自动更新，不需要手动覆盖文件。
> 上架流程见 [SUBMIT-EDGE.md](SUBMIT-EDGE.md)。

### 从源码安装

本扩展**没有构建步骤**，源码就是产物。

```bash
git clone https://github.com/<your-name>/discord-web-translator.git
```

然后按上面第 2–4 步，选中 `discord-web-translator` 文件夹即可。

---

## 功能

### 翻译能力

| 能力 | 说明 |
| --- | --- |
| **自动翻译** | 新消息出现即翻译；已是你目标语言的消息、纯 emoji、纯链接自动跳过 |
| **批量合并** | 同一屏的多条消息合并成 1 次请求，一屏 20 条从 20 次请求降到 1 次 |
| **发送前翻译** | 在聊天框用母语打字，回车前先翻成目标语言再发出；`en: 你好` 前缀可临时指定目标语言 |
| **划词翻译** | 选中消息里的任意文字，点选区旁的「译」按钮翻译，结果可复制；也可设「选中即翻译」 |
| **频道名翻译** | 可开启左侧频道列表翻译，切换服务器 / 展开分类时自动补译 |
| **主播字幕翻译**（YouTube） | 读播放器已有的 CC 字幕并翻译，贴在视频底部做字幕条；不抓音频、不额外花钱。直播字幕逐词增长时会等这句说完再翻，中间态不重复请求 |
| **主播语音翻译** | 抓页面音轨 → 语音识别 → 翻译成字幕条。适合没有 CC 的直播（Twitch 等），需要你自备语音识别接口 |
| **21 种翻译源** | 浏览器内置、Google、腾讯、Bing、MyMemory、DeepL、有道、LibreTranslate、混元、大模型，外加百度、Yandex（免费/官方）、火山引擎、DeepL 免费端点、DeepLX、Azure、Cloudflare AI、Google Cloud、Gemini、Claude |
| **17 家大模型预设** | DeepSeek、OpenAI、SiliconFlow、百炼/通义、Qwen-MT、智谱、Kimi、Cerebras、OpenRouter、OrcaRouter、Requesty、小米 MiMo、ePhone、APIMart、OpenCode、Ollama、自定义 |
| **自动切换** | 某个源失败、限流或语种不支持时自动换下一个，已配置的付费源自动加入切换队列 |
| **缓存** | 相同文本只请求一次，翻页 / 滚动 / 切换频道不重复消耗额度 |
| **术语表** | 每行 `原文=译名`，强制统一人名 / 游戏名 / 社区黑话；英文术语按整词匹配，`AI` 不会误伤 `train` |
| **翻译规则** | 每行一条：`+` 强制翻、`-` 跳过，可限定 `user:` / `channel:` / `content:`；`+` 优先于 `-` |

### 各站点专属适配

| 站点 | 专门处理了什么 |
| --- | --- |
| **Discord** | 消息正文、引用区被引用正文（单独翻，紧凑样式）、已编辑消息（「(已编辑)」标记不混进译文）、链接卡片 / 机器人卡片 |
| **Telegram Web** | K 与 A 两套完全不同的 DOM 都支持；消息正文与媒体说明 |
| **Fluxer** | 消息正文、引用消息、**论坛帖子列表**（卡片标题 + 摘要，作者名与页脚不参与翻译） |
| **Twitch** | **直播弹幕**：一句话被表情图切成多段时先按行合并再翻；用户名、徽章、时间戳、表情图全部排除 |
| **YouTube** | **直播聊天**：普通消息、超级留言（Super Chat）、会员消息；聊天在 iframe 里也生效。另有**主播字幕**（读 CC）与**主播语音**（听声音）两条路 |

### 交互与界面

| 能力 | 说明 |
| --- | --- |
| **页内设置面板** | 点角色图标直接弹出面板，全部设置一次可见，改完立即生效，**不用跳扩展页** |
| **悬浮按钮可拖动** | 拖到任意位置，松手吸附最近的左右边缘（可关闭吸附），位置跨标签页记住 |
| **原文保留** | 译文以带「译」标记的块追加在原文下方；点「译」可收起 / 展开 |
| **深浅色自适应** | 自动判断页面主题选文字颜色；用户中途切换主题也会跟上 |
| **快捷开关** | 按住 Shift 点角色图标，或右键，快速开关自动翻译 |
| **全局快捷键** | `Alt+Q` 开关翻译、`Alt+S` 翻译选中文字、`Alt+I` 翻译输入框；可在浏览器扩展快捷键页改 |
| **译文样式** | 普通 / 下划线 / 马克笔 / 侧边竖线 / 模糊（悬停清晰）/ 底色高亮，六选一 |
| **悬停看原文** | 鼠标停在译文上临时显示原文，移开恢复 —— 不确定翻得对不对时很方便 |
| **朗读译文** | 译文旁 🔊 按钮，用浏览器自带语音按目标语言朗读 |
| **生词本** | 译文旁 ☆ 收藏句子，设置页可查看、删除、导出 CSV |
| **设置搜索 / 备份** | 面板顶部可按文案搜设置项；设置可导出 JSON、导入恢复 |
| **中英界面** | 面板、设置页、弹窗支持中文 / English 切换 |
| **诊断工具** | 面板底部「复制诊断信息」，一键拿到结构化 JSON，排查「为什么不翻」 |

### 截图

| 页内设置面板 | 面板底部（诊断 / 更新 / 版本） |
| --- | --- |
| ![页内设置面板](docs/panel.png) | ![面板底部](docs/panel-bottom.png) |

| 下拉浮层（圆润 + 半透明） | 划词翻译 |
| --- | --- |
| ![下拉浮层](docs/panel-menu.png) | ![划词翻译](docs/select-demo.png) |

| 浅色主题面板 | 设置页 |
| --- | --- |
| ![浅色主题面板](docs/panel-light.png) | ![设置页](docs/options.png) |

**各站点效果**

| Fluxer · 消息 | Fluxer · 论坛帖子列表 |
| --- | --- |
| ![Fluxer 消息](docs/fluxer-demo.png) | ![Fluxer 论坛帖子](docs/fluxer-forum-demo.png) |

| Twitch · 直播弹幕 | YouTube · 直播聊天 |
| --- | --- |
| ![Twitch 弹幕](docs/twitch-demo.png) | ![YouTube 聊天](docs/youtube-demo.png) |

| YouTube · 主播字幕条 |
| --- |
| ![YouTube 主播字幕](docs/youtube-subtitle-demo.png) |

| Telegram 网页版 | 频道名翻译 |
| --- | --- |
| ![Telegram 效果](docs/telegram-demo.png) | ![频道名翻译](docs/channel-flex.png) |

> 上表 Fluxer / Twitch / YouTube 三张截图取自仓库内按**真实 DOM 结构**搭建的展示页
> （`test/mock-fluxer.html`、`test/mock-twitch.html`、`test/mock-youtube.html`）——
> 这三家需要登录或受网络限制，无法在自动环境里抓真实页面。
> 选择器、渲染位置与译文样式都与真实站点一致；截图用 `node tools/shot-sites.cjs` 重新生成。

---

## 使用

| 想做的事 | 怎么做 |
| --- | --- |
| 开 / 关自动翻译 | 点角色图标（或 Shift + 点击、右键） |
| 改设置 | 点角色图标 → 面板里直接改，立即生效 |
| 手动翻整页 | 工具栏扩展图标 → 「翻译当前页消息」 |
| 划词翻译 | 选中文字 → 点选区旁的「译」 → 弹出译文卡片（可复制，Esc 关闭） |
| 发送前翻译 | 设置里打开「发送前翻译」，在聊天框打完字直接回车 |
| 翻译主播说话（有 CC） | 面板里打开「翻译主播说话的字幕」（仅 YouTube，需要直播开着 CC） |
| 翻译主播说话（没 CC） | 面板里打开「翻译主播说话的声音」，填好语音识别接口与 Key |
| 换目标语言 | 面板里选，或用 `ja: 你好` 这样的前缀临时指定 |

### 常用设置

| 设置项 | 默认 | 说明 |
| --- | --- | --- |
| 自动翻译 | 开 | 关掉后只保留手动翻译 |
| 目标语言 | 简体中文 | 可换繁体、英、日、韩、俄等 |
| 翻译源 | 自动 | 见 [翻译源](#翻译源) |
| 发送前翻译 | 关 | 打开后回车前先翻译输入框内容 |
| 频道名翻译 | 开 | 翻译左侧频道列表 |
| 选中即翻译 | 关 | 选中文字直接出结果，不用点按钮 |
| 按钮吸附边缘 | 开 | 拖动松手后自动贴边 |
| 主播字幕翻译 | 关 | 仅 YouTube，读 CC 字幕；不抓音频 |
| 没字幕时自动开 CC | 开 | 只点一次播放器的 CC 按钮 |
| 主播语音翻译 | 关 | 抓音轨送语音识别，需要接口地址与 Key；接管失败会自动改用标签页音频 |
| 语音识别接口 | `https://api.openai.com/v1` | 兼容 OpenAI `/audio/transcriptions` 的任意服务 |
| 语音识别模型 | `whisper-1` | 例如 `whisper-1`、`whisper-large-v3` |

---

## 翻译源

| 翻译源 | 需要 Key | 国内直连 | 说明 |
| --- | :---: | :---: | --- |
| **浏览器内置** | 否 | — | 端侧翻译，完全离线，无额度限制（Chrome / Edge 138+） |
| **Google** | 否 | ✗ | 质量稳定，大陆需代理；可填「Google 镜像地址」 |
| **腾讯翻译君** | 否 | ✓ | 常用语种够用；俄语等少数语种不支持，会自动回退 |
| **Bing** | 否 | ✓ | 用网页翻译的免费接口，可能随微软调整失效 |
| **MyMemory** | 否 | ✓ | 免费额度约 5000 字符/天 |
| **DeepL** | 是 | ✗ | 官方 API，质量高，免费 Key 每月 50 万字符 |
| **有道智云** | 是 | ✓ | 官方 API，国内可直连，免费额度较小 |
| **LibreTranslate** | 视实例 | 视部署 | 自建或私有实例，地址可配置 |
| **腾讯混元** | 是 | ✓ | OpenAI 兼容接口，`hunyuan-lite` 免费 |
| **大模型** | 是 | 视服务 | 兼容 OpenAI 接口，推荐 DeepSeek；**质量最好**。内置 17 家预设一键填好 |
| **百度翻译** | 否 | ✓ | 用网页翻译接口，免 Key，语种覆盖全 |
| **Yandex 免费** | 否 | ✗ | 免 Key，俄语/欧洲语种表现好 |
| **火山引擎** | 否 | ✓ | 用网页翻译接口，免 Key |
| **DeepL 免费端点** | 否 | ✗ | 逆向的免费接口，可能随 DeepL 调整失效 |
| **DeepLX** | 自建 | 视部署 | 自建 DeepLX 实例，填地址即可 |
| **Yandex 官方** | 是 | ✗ | 需 API Key + folderId |
| **Azure 翻译** | 是 | ✗ | 需 Key + 区域，质量稳定 |
| **Cloudflare AI** | 是 | ✗ | Workers AI 的 m2m100 模型，免费额度大 |
| **Google Cloud 翻译** | 是 | ✗ | 官方 API，需 Key |
| **Gemini** | 是 | ✗ | 走 generateContent，可自定义模型 |
| **Claude** | 是 | ✗ | 走 Messages API，可自定义模型 |

### 大模型预设（17 家）

选一个预设会自动填好 Base URL 与默认模型，也可以手改：

```
DeepSeek · OpenAI · SiliconFlow · 阿里云百炼/通义 · Qwen-MT · 智谱 GLM ·
Moonshot/Kimi · Cerebras · OpenRouter · OrcaRouter · Requesty · 小米 MiMo ·
ePhone AI · APIMart · OpenCode Go · Ollama（本机）· 自定义
```

这些服务商的协议相同，所以是一份代码 + 一张预设表。

### 「自动」模式的尝试顺序

```
浏览器内置（已就绪时）→ Google → 腾讯翻译君 → Bing → MyMemory
  →（已配置的 DeepL / 有道 / LibreTranslate / 混元 / 大模型
     / DeepLX / Yandex / Azure / Cloudflare / Google Cloud / Gemini / Claude）
```

> 免 Key 的**百度 / Yandex 免费 / 火山 / DeepL 免费端点**不参与自动轮换 ——
> 它们是非官方接口，可能被墙或不稳定，让自动模式默认去试只会拖慢每条消息。
> 想用就在「翻译源」里直接选。

某个源失败、语种不支持、或原样返回时，自动换下一个。

> **想要最好的效果**：设置里选「大模型」，填 DeepSeek 的 Key（`https://api.deepseek.com/v1` + `deepseek-chat`）。
> 大模型还会把相邻消息作为上下文一起给它，短句（`same` / `yeah` / `gg`）能翻对。

---

## 性能与精度设计

这一节写给想看实现的人。都是已经落到代码里的东西，不是设想。

### 批量翻译：一屏一次请求

聊天一屏常有 15–25 条消息。逐条请求要跑好几轮 RTT，批量之后请求数从 O(条数) 降到 O(1)。

- 内容脚本按 **90ms 窗口 / 单批 20 条** 攒批，按目标语言分组
- 后台按源的能力选最优路径：

| 路径 | 适用源 | 做法 |
| --- | --- | --- |
| 原生批量 | 腾讯、DeepL | 腾讯用 `text_list` 数组，DeepL 用重复 `text` 参数 |
| JSON 批量 | 大模型、混元 | 一次问一批，返回 `{"translations":[...]}` |
| 标记拼接 | Google / Bing / MyMemory / LibreTranslate / 有道 | `[[1]] [[2]]` 拼接，返回后按**序号**切分（乱序也能还原） |

**任何一条路失败（条数对不上、标记被吞），自动退回逐条请求**，结果不受影响。
内置翻译保持逐条——它是本地调用，合并反而多一次拼接开销。

实测（20 条消息，模拟 200ms 网络延迟）：

```
  模式        后台调用      译文数    耗时
  逐条        20            20        1522ms
  攒批        1             20        542ms
```

**调用次数 20 → 1 是确定值**；耗时是模拟延迟下的量级参考。

### 扫描预算与可见性

大频道的 DOM 里可能挂着几百条消息，全量排队会瞬间打出几百个请求。

- 每轮扫描**最多新起 30 条**，可见的优先，其余下一轮补
- 可见性用 `IntersectionObserver` 缓存，不再逐条 `getBoundingClientRect`（避免同步布局抖动）

### 熔断与限速

| 机制 | 参数 |
| --- | --- |
| 熔断 | 连续失败 2 次进入冷却（普通错误 3 分钟 / 限流 30 秒） |
| 探测 | 每 10 秒额外放一个熔断源出来试，避免长期卡死 |
| 令牌桶 | Google 突发 2 / 160ms，腾讯 1 / 280ms，Bing 2 / 180ms，MyMemory 1 / 1500ms |
| 失败退避 | 10 秒起按 2 倍退避，最多 60 秒 |
| 快速失败 | 网络级错误（被墙 / DNS）只试一次，429 / 5xx 才重试 |

### 精度相关的几处细节

- **上下文**：大模型批量时把同批消息一起给它，明确说明「这是连续聊天记录，只翻当前那条」
- **提示词**：要求口语化、不书面化；游戏名 / 人名 / 产品名保留原文；保留 @提及、#频道、链接、代码、emoji
- **原样返回兜底**：某个源把俚语原样吐回来（`thank u` → `thank u`）时换下一个源；
  但 `ok` / `gg` / `lol` 这类 ≤3 字符的直接接受，不白跑请求
- **长消息不丢**：上限 8000 字符，超长按句子边界切块翻译
- **缓存键不含翻译源**：同一句话的译文与用哪个源翻的无关，切换源后仍能命中

### 主播说话怎么翻：两条路线

直播里「主播说的话」有两种拿法，本扩展两条都做了，按有没有字幕自动选：

| | 路线 A：读 CC 字幕 | 路线 B：抓音轨做语音识别 |
| --- | --- | --- |
| 适用 | YouTube 有自动字幕的直播 | Twitch，以及没有 CC 的 YouTube |
| 成本 | **0** | 按你选的 ASR 服务计费 |
| 权限 | 不需要 | 默认不需要（页面内 WebAudio）；接管失败时退回 `tabCapture` |
| 延迟 | ~1 秒 | 2–4 秒（要等一句话说完） |
| 需要 Key | 否 | **是**（自建服务可免） |

路线 B 的链路：

```
页面 <video> → WebAudio 取 PCM → 按静音切句 → 16k 单声道 WAV
  → 后台 POST /audio/transcriptions → 文字 → 翻译 → 字幕条
```

几个实现上的取舍：

- **优先在页面内接管媒体元素的音轨**：不需要额外权限；只有当该元素已被网站自己的 WebAudio 图占用、
  同一元素无法再建 MediaElementSource 时，才**自动退回 `tabCapture` + offscreen 文档**兜底
  （此时浏览器会要求你先点一次扩展图标，这是浏览器的硬性要求）
- **抓到的声音要接回扬声器**，否则用户会听不到
- **按静音切句**（静音 700ms 算一句结束），比固定时长切片更贴合说话节奏；一直不停说就按 9 秒强制切
- **过短片段丢弃**（<1.2 秒），避免把咳嗽、音效送去识别
- 接口按 **OpenAI `/audio/transcriptions`** 约定做，所以 OpenAI、自建 faster-whisper / whisper.cpp / Qwen3-ASR、各类中转站都能直接用

> 这套思路参考了开源项目 [知了 Cicada](https://github.com/wquguru/cicada)（Apache-2.0）：
> 它把「系统声音 → 分段识别 → 翻译 → 字幕条」这条链路做得很完整，也支持任意的 OpenAI 兼容服务。
> 但它是桌面应用（Swift，靠系统级录音权限），浏览器里拿不到系统声音，所以这里换成了页面内 WebAudio，
> 并按浏览器的限制重新实现了切句与请求。

### 深浅色识别

浅色页面上用浅色文字会看不清，所以主题判断做了四层：

1. 读站点自己的主题标记（`<html dark>`、`theme-dark` / `theme-light` 这类 class）
2. 沿祖先链找第一个**有实底**的元素再算亮度（YouTube 的 body 是透明的，背景画在 `ytd-app` / `#chat` 上）
3. 优先探测「译文真正要放进去的那个容器」的背景
4. 都测不出来时，用正文文字颜色反推

判断结果缓存 3 秒——用户中途切换深浅色也能跟上。

---

## 隐私

- 消息文本只发送给**你自己选择的翻译服务**，不经过任何中转服务器
- 扩展不收集、不上传任何其它数据；没有统计、没有远程配置、没有埋点
- 翻译缓存存在浏览器本地（`chrome.storage.local`），30 天过期，最多 1200 条
- 需要访问哪些域名，全部写在 `manifest.json` 的 `host_permissions` 里，可自行审阅
- 隐私政策页：[docs/privacy.html](docs/privacy.html)

---

## 已知限制

**平台层面**

- 仅网页版，不适用于 Discord / Telegram / Twitch / YouTube 的桌面或移动客户端
- **YouTube 的聊天在 iframe 里**：扩展对 YouTube 单独开启 `all_frames` 注入；子框架只做翻译，不再注入任何界面元素
- **Twitch / YouTube 的输入框是富文本编辑器**：发送前翻译依赖「模拟粘贴」或 `execCommand` 写入，个别改版可能失效，可用诊断信息定位

**翻译层面**

- **代码块**：整条消息连代码一起送翻译，通常能保留代码，但注释可能被翻译
- **剧透**（Discord spoiler）不翻译，避免剧透外泄
- **纯图片 / 附件消息**没有文字可翻，跳过
- **译文与原文相同**时不显示译文块（拼写错误、专有名词常见）
- **内置翻译需 Chrome / Edge 138+**：首次要点一次「下载内置翻译包」，之后离线可用

**维护层面**

- **选择器会随站点改版失效**：Discord 用稳定的 `id` 前缀，Telegram / Fluxer / Twitch / YouTube 各有一套约定，见 [站点适配笔记](#站点适配笔记)
- 站点大改 DOM 时可能需要更新 `content/content.js` 顶部常量——诊断信息里的清单就是为此准备的

---

## 常见问题

**消息下方没有译文？**

先确认面板里的开关是开着的，再刷新页面。如果只有个别消息不翻，点「复制诊断信息」看 `rows[].state`：

| state | 含义 |
| --- | --- |
| `done` | 已翻译（但可能译文与原文相同而被跳过） |
| `skip` | 判定为目标语言 / 纯 emoji / 纯链接 |
| `fail` | 翻译失败，看 `error` |
| `busy` | 还在队列里 |

**所有源都失败，提示「当前免费源均不可用」？**

当前网络访问不了这些免费源。两条路：点提示里的「下载内置翻译包」用浏览器离线翻译，或在设置里配 DeepSeek / 混元 的 Key。

**Google 一直失败？**

Google 在大陆无法直连；另外部分出口 IP 会被跳验证码页。可填「Google 镜像地址」（Cloudflare Worker 等反向代理）。

**发送前翻译发出的是原文？**

按版本排查：

- **1.7.1 之前**：YouTube 的输入框是 `<div contenteditable>`（空值写法），旧代码只认 `="true"`，压根找不到输入框。1.7.1 已修
- **仍然发原文**：复制诊断信息，看 `outgoing.composerCount`
  - `0` → 没找到输入框，把 `outgoing.editables` 和 `frames` 发出来
  - `1` → 找到了，问题在写回或发送环节，看 `outgoing.strategy`

**YouTube 上出现两个悬浮按钮？**

1.7.1 已修（子框架不再注入界面）。如果还有，确认版本并在 `edge://extensions` 重新加载。

**浅色页面上译文看不清？**

1.7.1 已修（主题识别改为沿祖先链取底色）。仍看不清的话，看一眼诊断里的 `site` 是否正确。

**Fluxer 没有反应？**

需要登录并打开频道。Fluxer 的帖子列表用 `forum.forum-post-card.*` 这组标记；若改版，把诊断里的 `flxTags` 发出来。

**自动更新脚本（`install-autoupdate.bat`）是干什么的？**

运行一次后，每次开机（以及可选的计划任务）会检查 GitHub 最新 Release，自动把新版本文件覆盖到扩展目录。
它**只覆盖文件，没法替你点「重新加载」**——浏览器扩展管理页不接受外部程序操作。所以更新后需要在
`chrome://extensions` / `edge://extensions` 点一下「重新加载」，再刷新聊天页面。

日志在 `%LOCALAPPDATA%\dxt-updater\update.log`，出问题先看它。
提示 Access denied 时，右键该 bat → 以管理员身份运行，或改用 `tools/install-autoupdate.ps1`。

---

## 许可证

本项目采用 **GPL-3.0** 许可证。功能设计参考了 [kiss-translator](https://github.com/fishjar/kiss-translator)
（同为 GPL-3.0）的思路，实现为独立重写。

## 开发

本扩展没有构建步骤，浏览器直接加载源码即可调试。

### 命令

```bash
npm test              # 静态校验 + 单元测试（无需网络）
npm run test:e2e      # 真实浏览器端到端（需要本机安装 Edge）
npm run test:store    # 商店包冒烟测试（先打包，再装进 Edge 跑一遍）
npm run assets        # 生成商店素材（图标、磁贴、1280x800 截图）
npm run shot:sites    # 重新生成 Fluxer / Twitch / YouTube 的展示截图
```

### 测试

| 文件 | 覆盖 | 数量 |
| --- | --- | :---: |
| `test/validate.cjs` | manifest、文件引用、脚本语法、UTF-8、权限域名三处一致、商店素材尺寸、README 一致性、各类结构约束 | 47 |
| `test/background.test.cjs` | 翻译源解析、回退、熔断、缓存、批量拼接与切分、语音识别请求、标签页音频兜底 | 53 |
| `test/audio.test.cjs` | WAV 编码、音量、按静音切句、过短丢弃、超长强制切 | 11 |
| `test/e2e-extension.mjs` | 真实 Edge：Service Worker、设置页、discord.com 注入、引用 / 已编辑、划词、Telegram | 17 |
| `test/store-e2e.mjs` | 商店包：`store=true` 生效、不请求 GitHub、无 `downloads` 权限 | 8 |
| `tools/test-panel.cjs` | 页内面板：下拉浮层、滚动、浅色主题、头像 | 14 |
| `tools/test-fab-drag.cjs` | 悬浮按钮拖动与吸附、窗口缩放 | 8 |
| `tools/test-fluxer-posts.cjs` | Fluxer 帖子卡片、结构兜底、作者名排除 | 8 |
| `tools/test-twitch-chat.cjs` | Twitch 弹幕合并、用户名排除、跳过规则 | 7 |
| `tools/test-youtube-chat.cjs` | YouTube 聊天、超级留言、深浅色对比度 | 12 |
| `tools/test-outgoing-yt-twitch.cjs` | 发送前翻译、模型同步、诊断、iframe 回传 | 12 |
| `tools/test-youtube-caption.cjs` | 主播字幕：CC 读取、防抖、字幕条、自动收起 | 9 |
| `tools/test-speech.cjs` | 主播语音：音轨缺失提示、音频→识别→翻译→字幕条、诊断 | 11 |
| `tools/bench-batch.cjs` | 逐条 vs 攒批的性能对比基准 | — |

> 端到端默认无头运行；要验证真实翻译源用 `set E2E_HEADFUL=1`（无头浏览器会被 Bing 等站点风控返回 401）。
> `e2e-extension.mjs` 在受限容器 / 沙箱中可能无法启动 Chromium，需要在普通桌面环境运行。

### 目录结构

```
discord-translator/
├── manifest.json               # MV3 清单
├── background/
│   └── service-worker.js       # 翻译调度：多源回退、批量合并、熔断、限速、缓存
├── content/
│   ├── content.js              # 消息发现、攒批队列、译文渲染、划词、发送前翻译
│   └── content.css             # 译文块 / 面板 / 划词卡片样式
├── popup/                      # 工具栏弹窗
├── options/                    # 设置页
├── shared/
│   ├── langs.js                # 公用语言与翻译源列表
│   └── build.js                # 构建标记（商店版由打包脚本改写）
├── icons/                      # 图标（tools/make-icons.py 生成）
├── store/                      # 商店素材与上架文案（listing-zh/en.md）
├── test/                       # 单元测试、静态校验、E2E、各站点模拟页
├── tools/                      # 测试脚本、基准、商店打包、截图
├── docs/                       # README 截图 + 隐私政策页
├── .github/workflows/ci.yml    # GitHub Actions：npm test + 商店包可构建
├── SUBMIT-EDGE.md              # 上架 Microsoft Edge 加载项的操作手册
├── CHANGELOG.md / CONTRIBUTING.md / LICENSE
```

### 站点适配笔记

各站点的选择器都只用「稳定的约定」，不用带构建哈希的 class。

**Discord** — class 名是构建哈希（`messageContent_2i8Bfm`），只能用 `id` 前缀：

```
消息行   li[id^="chat-messages-"]
消息正文 [id^="message-content-"]        （回复里可能有两个：引用正文 + 回复正文）
引用区   [id^="message-reply-context-"]
```

**Telegram Web** — K 与 A 两套结构完全不同：

```
Web K    .bubble[data-mid]:not(.is-date) → .bubble-content .message / .caption
Web A    [data-message-id]               → .message-content
```

**Fluxer** — React + `data-flx` 语义标记：

```
消息行   [data-flx-message-id]
消息正文 channel.user-message.render-message-content.div
帖子卡片 forum.forum-post-card.card / card-title / preview-text
         card-author（作者名，跳过）/ card-footer（页脚，跳过）
频道名   app.channel-item.channel-item-core.channel-item-label
```

> 卡片选择器**不能写裸 `*="thread"`**：外层 `threads.thread-split-view.split` 会让所有卡片被误判成嵌套而全部跳过。

**Twitch** — 官方 `data-a-target` 属性：

```
弹幕行   [data-a-target="chat-line-message"]
正文     [data-a-target="chat-message-text"] / .text-fragment
用户名   [data-a-target="chat-message-username"]（排除）
```

> 一句话会被表情图切成多个文本片段，必须**按行合并**再翻译，否则出现半句译文。

**YouTube** — Web Components 自定义标签 + 固定 `id`：

```
消息     yt-live-chat-text-message-renderer
超级留言 yt-live-chat-paid-message-renderer
会员消息 yt-live-chat-membership-item-renderer
正文     #message
排除     #author-name / #author-photo / #timestamp / #chat-badges / img.emoji
```

> 聊天在 iframe（`youtube.com/live_chat`）里，所以 YouTube 单独一条 `all_frames: true` 注入规则。
> 输入框是 `<div id="input" contenteditable>`——**空值写法**，选择器必须覆盖
> `[contenteditable=""]` / `="true"` / `="plaintext-only"` / 裸属性四种等价形式。

### 加一个新站点

1. `content/content.js` 顶部加选择器常量，在 `SITE` 里识别域名
2. 写 `xxxScan()` 与 `processXxxRow()`，在 `scanAll()` 里分流
3. `MutationObserver` 里接上新增节点
4. `collectDiagnostics()` 加一份 `collectXxxDiagnostics()`（含 `data-*` 清单，方便线上定位）
5. `manifest.json` 加 `matches` 与 `web_accessible_resources`（否则角色图 404）
6. `test/mock-xxx.html` 加模拟页（**必须声明 `<meta name="dxt-site">`**，否则内容脚本不启动）
7. `tools/test-xxx.cjs` 加回归用例，`test/validate.cjs` 加静态校验

---

## 发布

### 两条发布通道

| | 自托管版（GitHub Release） | 商店版（Microsoft Edge 加载项） |
| --- | --- | --- |
| 更新方式 | `install-autoupdate.bat` 开机自动覆盖 | 浏览器自动更新 |
| 扩展内更新提示 | 有 | 无（`DXT_BUILD.store` 为真时关闭） |
| `downloads` 权限 | 需要 | 不需要，打包时移除 |
| 打包 | 全量目录 | `node tools/pack-store.cjs` |
| 产物 | `discord-translator-1.8.0.zip` | `dist-store/discord-translator-store-1.7.1.zip` |

商店版的上架流程见 [SUBMIT-EDGE.md](SUBMIT-EDGE.md)。

### 版本号约定

发版前需要一起改的地方（`test/validate.cjs` 会检查一致性）：

```
manifest.json          "version"
package.json           "version"
popup/popup.html       <span class="ver">
background/service-worker.js   ping 响应里的 version
test/harness.js        模拟 manifest 的 version
README.md / README.en.md      徽章与下载链接
store/listing-zh.md / listing-en.md   文案对应版本
```

自动更新读的是 GitHub 的 `/releases/latest`。

> 发布约定：**已经发布过的版本保持原样，不改标、不改名**。发新版就新建一个 Release，
> 旧的不要动。`latest` 会自动指向最新发布的那个。

---

## 贡献

欢迎提交 Issue 与 PR，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

提 Issue 时如果能附上「复制诊断信息」的 JSON，定位问题的速度会快很多。

## 许可证

[GPL-3.0](LICENSE)

功能设计参考了 [kiss-translator](https://github.com/fishjar/kiss-translator)（同为 GPL-3.0）的思路：
术语表、译文样式、悬停看原文、生词本、规则、设置导入导出、多语言界面。实现为独立重写，
未直接复制其源码。

## 免责声明

本项目为个人学习 / 自用工具，与 Discord、Telegram、Fluxer、Twitch、YouTube、Google、腾讯、微软、DeepL、有道均无关联。
使用的免费翻译接口均为各站点网页版内部接口，可能随时变更或限流；请遵守对应服务条款，勿用于商业用途。
