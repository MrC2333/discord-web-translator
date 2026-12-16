# 开发与站点适配

[返回首页](../README.md) · [English](development.en.md)

## 本地检查

使用与 CI 一致的 Node.js 20 运行 `npm test`。该命令会执行静态校验和离线单测，无需浏览器或 API Key。安装 Edge 后可另跑 `npm run test:e2e`。测试某个站点时，用 `test/mock-*.html` 和 `tools/test-*.cjs` 中对应的用例。

## 修改界面

- `content/content.js` 负责站点识别、提取、译文插入与设置面板。`watchSiteTheme` 观察主题属性，`translationLayout` 根据站点与文本长度估算排版。新增站点时同步添加 `themeRoots` 和主题回归用例。
- `content/content.css` 中的 `data-dxt-site` 控制站点色，`data-dxt-theme` 控制明暗。`data-layout` 只决定译文位置。
- 默认值在 `shared/settings.js`，中英文案在 `shared/extras.js`。修改设置时同时检查 `options/`、`popup/` 与页内面板。
- 先用 `test/adaptive-ui.test.cjs` 验证排版与主题逻辑，再用真实网页检查气泡、弹幕和菜单。

## 站点适配笔记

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

## 加一个新站点

1. `content/content.js` 顶部加选择器常量，在 `SITE` 里识别域名
2. 写 `xxxScan()` 与 `processXxxRow()`，在 `scanAll()` 里分流
3. `MutationObserver` 里接上新增节点
4. `collectDiagnostics()` 加一份 `collectXxxDiagnostics()`（含 `data-*` 清单，方便线上定位）
5. `manifest.json` 加 `matches` 与 `web_accessible_resources`（否则角色图 404）
6. `test/mock-xxx.html` 加模拟页（**必须声明 `<meta name="dxt-site">`**，否则内容脚本不启动）
7. `tools/test-xxx.cjs` 加回归用例，`test/validate.cjs` 加静态校验
