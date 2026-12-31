# 五站点外语翻译器

**简体中文** ｜ [English](README.en.md)

[![Version](https://img.shields.io/badge/version-1.8.5-blue.svg)](CHANGELOG.md)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5865F2.svg)](manifest.json)
[![Tests](https://img.shields.io/badge/tests-287%20passed-brightgreen.svg)](https://github.com/MrC2333/discord-web-translator/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)

在 **Discord、Telegram Web、Fluxer、Twitch 和 YouTube** 里直接读译文。短句跟在原文后，长句另起一行。想自己试着读，点一下「译」就能收起答案。

**[下载 discord-translator-1.8.5.zip](https://github.com/MrC2333/discord-web-translator/releases/download/v1.8.5/discord-translator-1.8.5.zip)** · [安装与更新](#安装与更新) · [翻译源](#翻译源) · [常见问题](#常见问题) · [更新日志](CHANGELOG.md)

![自动排版示意，Ready 旁边显示短译文，较长的消息在下一行显示译文](docs/translation-layout.svg)

> **v1.8.5**　修复发送前翻译时连按回车可能误发原文的问题。长聊天优先翻译可见消息，切换聊天后旧译文不再覆盖新草稿。修复标签页语音字幕和接口超时。

## 安装与更新

适用于 Chrome、Edge 等 Chromium 桌面浏览器的**网页版**。扩展使用 Manifest V3，最低 Chrome 版本为 116。浏览器内置翻译还需要设备和语言对支持。

1. 下载上方的 ZIP，解压到打算长期保留的位置。
2. 打开 `chrome://extensions` 或 `edge://extensions`，开启「开发者模式」。
3. 点「加载已解压的扩展程序」，选择含有 `manifest.json` 的 **`discord-translator`** 文件夹。
4. 刷新聊天页，点角色头像，在「常用」里选择目标语言和翻译源。默认翻成简体中文，使用自动选源。

**从旧版升级**　将新文件覆盖到原来的扩展目录，确认没有多套一层文件夹。在扩展管理页点「重新加载」，再刷新已打开的聊天页。历史安装包见 [Releases](https://github.com/MrC2333/discord-web-translator/releases)。

## 五个站点怎么显示

| 站点 | 支持内容 | 排版细节 |
| --- | --- | --- |
| **Discord** | 消息、回复引用、链接预览、机器人卡片 | 引用单独翻译，可选翻译左侧频道名 |
| **Telegram Web** | [K 版](https://web.telegram.org/k/) 和 [A 版](https://web.telegram.org/a/) | 译文沿用气泡文字颜色，识别到时间标记时插在它前面 |
| **Fluxer** | 消息、引用、论坛帖子、频道列表 | 帖子译文放在标题或摘要外，避免被原文的行数限制裁掉 |
| **Twitch** | 直播弹幕 | 把被表情分开的文字拼成一句，再翻译一次 |
| **YouTube** | 直播聊天、超级留言、会员消息、CC 字幕 | 聊天子框架独立适配主题，窄栏里的长句更早换行 |

<details>
<summary>查看各站点的历史截图</summary>

以下截图用于说明支持的页面区域。新版面板与译文位置见上方排版示意。

| Discord | Telegram Web |
| --- | --- |
| ![Discord 消息与回复](docs/mock-demo.png) | ![Telegram 聊天气泡](docs/telegram-demo.png) |
| **Fluxer 论坛** | **Twitch 弹幕** |
| ![Fluxer 论坛帖子](docs/fluxer-forum-demo.png) | ![Twitch 聊天](docs/twitch-demo.png) |

![YouTube 直播字幕](docs/youtube-subtitle-demo.png)

</details>

## 常用操作

页内面板分为 **常用、外观、词库、字幕、接口、工具**，可以跨组搜索。面板里的改动自动保存。打开浏览器扩展图标里的「更多设置」时，记得点「保存设置」。

| 想做什么 | 操作 |
| --- | --- |
| 暂停或恢复自动翻译 | `Alt+Q`，也可以按住 Shift 点角色头像 |
| 翻译当前页已有消息 | 点面板底部的「翻译当前页」 |
| 只翻一句 | 选中文字，点「译」或按 `Alt+S` |
| 翻译输入框内容 | 按 `Alt+I`。需要回车时自动翻译，在「常用」开启「发送前翻译」 |
| 临时换发送语言 | 开启发送前翻译后，输入 `ja: 你好` 指定日语，Shift+Enter 仍可换行 |
| 固定术语或跳过刷屏 | 「词库」中每行写一条。术语示例 `Zelda=塞尔达`，规则示例 `-刷屏`、`+公告` |
| 边读边学 | 「外观」可选模糊、下划线、马克笔等样式，也可开启朗读或收藏。生词本支持导出 CSV |

开启**发送前翻译**后，翻译失败或草稿超过 2000 字时，扩展会拦下回车并保留草稿。等待翻译时如果修改了内容或切换聊天，旧译文不会自动发出。想先检查译文，可以按 `Alt+I` 翻译草稿。

## 翻译源

| 需求 | 建议选择 | 需要注意 |
| --- | --- | --- |
| 先试用 | 自动 | 优先尝试可用的浏览器内置翻译，再按可用性尝试网络服务。已配置的付费源也可能参与 |
| 希望本地处理收到的消息 | 浏览器内置 | 首次可能需要下载语言包。发送前翻译指定其他目标语言时，可能回退到网络服务 |
| 翻译俚语和对话 | 大模型（DeepSeek / OpenAI 兼容） | 在「接口」选预设，核对地址和模型，填入自己的 Key，再到「常用」选择大模型 |
| 已有翻译服务 | 腾讯云 TMT、DeepL、有道、Azure、Google Cloud 等 | 按服务填写所需凭据，腾讯云需要 SecretId 和 SecretKey |
| 使用自己的服务 | LibreTranslate、DeepLX、Ollama 等 | 首次使用自定义地址时，到「更多设置」保存并授予对应域名权限 |

完整列表见 [翻译源与模型预设](shared/langs.js)。「工具」里的「测试翻译源」会跳过聊天缓存，使用当前配置测试。普通消息仍会跨翻译源复用成功译文，要对比同一句话时可先清除缓存。

免费接口可能限流。[MyMemory](https://mymemory.translated.net/doc/spec.php) 每次最多接收 500 个 UTF-8 字节。多条消息会按字节分批，单条超过限制时请改用其他翻译源或自动模式。

### 看直播时怎么选

- **只看弹幕**　普通消息翻译就够了，不需要抓取音频。
- **YouTube 有 CC 字幕**　在「字幕」启用字幕翻译，可选择同时显示原文。
- **没有 CC，需要听懂主播**　配置兼容 `/audio/transcriptions` 的语音识别接口后开启主播语音翻译。页面无法直接读取音轨时，可点扩展图标里的「翻译标签页音频」。语音识别与翻译服务可能分别计费。

## 隐私

- 网络翻译会把待翻译文本发给相应服务。自动模式可能依次尝试多个服务，批量请求可能包含相邻消息。
- 语音翻译默认关闭。开启后，音频片段会发送到配置的语音识别接口。标签页音频可能包含同页的其他声音。
- 设置和 API Key 使用浏览器的 `chrome.storage.sync`，是否跨设备同步取决于浏览器设置。翻译缓存和生词本保存在本地。**导出的设置可能包含密钥，请勿公开上传。**
- GitHub 版会检查新版本。详见 [权限清单](manifest.json) 和 [隐私说明](docs/privacy.html)。

## 常见问题

**安装后没有头像？**　确认打开的是网页版，刷新页面，再到「更多设置」检查是否开启「显示页面悬浮开关」。

**为什么有些消息没有译文？**　同语种消息、纯图片和译文与原文相同的内容可能被跳过。先选一条明确的外语消息试译，再检查规则和翻译源。

**想让译文永远换行？**　在「外观 → 译文位置」选择「另起一行」。如果背景太花，关闭同一页的「毛玻璃面板」。

**站点改版后失效？**　请在 [Issues](https://github.com/MrC2333/discord-web-translator/issues) 提供站点、浏览器版本和复现步骤。如需附上「工具 → 复制诊断信息」的内容，请先移除聊天文本、账号标识及其他私人信息。

## 开发与测试

源码无需构建，克隆后直接加载仓库根目录。使用 Node.js 20 运行 `npm test`，包括静态检查、模拟请求、队列和面板测试，以及五站点的六组模拟场景。真实浏览器测试另跑 `npm run test:e2e`，需要 Edge。

[开发与站点适配](docs/development.md) · [贡献指南](CONTRIBUTING.md) · [Edge 商店打包](SUBMIT-EDGE.md) · [更新日志](CHANGELOG.md)

## 许可证

[GPL-3.0](LICENSE) · 术语表、规则、译文样式和生词本等功能的设计参考了 [kiss-translator](https://github.com/fishjar/kiss-translator)。

本项目由个人维护，与所支持的平台及翻译服务商无隶属关系。使用第三方服务时，请遵守其条款。
