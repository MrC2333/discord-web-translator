# Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.8.5] - 2026-12-31

### 性能
- Telegram Web A/K 和 Fluxer 优先翻译可见消息，每轮最多安排 30 条正文。切换语言或翻译源时，新请求无需等待旧批次返回。
- MyMemory 按 500 个 UTF-8 字节的上限分批，计入中文、表情和分隔符。指定翻译源出现鉴权、限流或额度错误时，停止发送同批剩余分块。

### 修复
- 发送前翻译期间连续按回车不会抢先发出原文。切换聊天、改写草稿或关闭功能后，迟到的译文不会覆盖或发送新草稿。
- 修复五站点编辑消息、复用节点和重新挂载时的译文错位。通过浏览器前进或后退恢复页面时，重新读取设置并恢复翻译。
- 修复字幕乱序和标签页语音识别结果未送达的问题。商店版补齐离屏音频文件，并在打包时检查。
- 接口超时覆盖响应正文读取。测试翻译源时绕过聊天缓存，DeepLX 兼容服务根地址和完整的 `/translate` 地址。划词翻译也会应用术语表。

### 测试
- 287 项静态检查与离线单元测试通过。新增发送前翻译、消息复用、接口异常和标签页音频等回归用例。
- 在各含 200 条消息的 Telegram Web A/K 和 Fluxer 模拟列表中，首轮排队量从 200 条降至 30 条，后续分轮处理其余消息。该结果衡量首轮工作量，不代表网络耗时或翻译费用降低 85%。

## [1.8.4] - 2026-12-16

### 性能
- 满批立即发送，积压时使用两个并发槽。等空闲槽位时由完成事件唤醒，取消轮询。
- 批量请求按 20,000 字符上限拆分。同批成功项立即显示，失败项最多两路逐条回退。
- 长列表凑满 30 条屏内消息后停止布局测量。忽略译文自身引起的 DOM 变动，减少 Telegram 克隆与无关扫描。

### 修复
- 消息编辑、节点复用、卸载和旧请求晚到时，避免旧译文覆盖新消息或重复显示。
- Twitch / YouTube 空消息节点补上正文后可以翻译，失败消息遵循退避间隔。
- 手动重试清除本页失败缓存，保留成功缓存。Fluxer 切换语言后清除论坛已翻译标记。
- 内置翻译无响应时释放队列槽位。固定内置模式超时不会改用网络翻译。
- 关闭翻译或切换设置后停止补发旧批次的回退请求。

### 测试
- 201 项静态检查与单元测试通过，新增 23 项调度和消息生命周期回归测试。
- 固定每批 400ms 的模拟中，100 条短消息从 2,090ms 降至 1,200ms，两版均为 5 批。此数据为模拟调度结果，尚未完成五站点真实页面的长时间压力测试。

## [1.8.3] - 2026-12-16

### 新增
- **译文位置** — 自动模式将短句放在原文旁，长句和多行消息另起一行。也能指定「跟在原文后」或「另起一行」。单独切换排版无需重新翻译。
- **五站点主题联动** — Discord、Telegram Web A/K、Fluxer、Twitch 和 YouTube 的页内面板跟随网页明暗，菜单与划词卡片同步换色。毛玻璃可在「外观」关闭。
- **设置导航** — 页内面板分为常用、外观、词库、字幕、接口、工具。支持跨组搜索，底部固定「翻译当前页」。完整设置页增加分类导航、译文预览与未保存提示。

### 修复
- 重绘时保留 Twitch / YouTube 弹幕、Fluxer 帖子样式和译文折叠状态。Telegram 将译文插在气泡尾部时间标记之前。
- 修复设置保存提示覆盖接口授权失败的问题。无支持站点时禁用弹窗的标签页音频按钮。

### 测试与文档
- 新增面板交互测试和六组站点模拟测试。重写中英文 README，站点适配笔记移至 [开发指南](docs/development.md)。
- 更新 Edge 端到端测试的视觉断言到新样式（40/40 通过）。

## [1.8.2] - 2026-12-16

并发、缓存一致性与大模型提示词优化。

### 修复
- **多标签页重复翻译** — background 加了在途请求表 `pending`，同一条 (provider, target, text)
  的并发请求合并成一次；单条 / 批量 / 多个标签页共用同一份在途请求
- **术语表并发串译** — 相同占位符文本的 inflight 请求只共享「原始」结果，每位调用者用自己的
  guard 还原术语（之前共享的是已还原结果，会串到别人的译名）
- **清除缓存后旧缓存复活** — 清缓存改为写 `dxt_cache_reset` 标记 + `dxt_cache_v1: {}`，
  service worker 与页面通过 storage.onChanged 一起清 `cache` / `inflight`；清空后旧请求不再回填
- **批量翻译部分失败** — 每块完成立即提交；某条返回空只补译那一条（`retrySingle`），不整批重来
- **API 限流后大量重试** — 固定源遇到 auth / rate / quota 类批量错误不再拆成单条重试
  （`auto` 源仍可）；失败冷却按源隔离 15 秒，换源立刻可重试
- **未配置腾讯云仍尝试调用** — `auto` 的源列表只有在填了 tencentSecretId + tencentSecretKey
  时才包含 tencent
- **前后台超时时间不一致** — 页面批量等待 25s → 50s（后台大模型批量超时 45s）
- **高频消息导致缓存清理推迟** — scheduleCacheSave 改为节流：有消息时也每秒落盘，不再一直推迟

### 优化
- **大模型提示词精简**：单条 161 → 83 字符（−48.4%），批量 323 → 161 字符（−50.2%）
  （字符数实测；实际 token / 费用取决于模型与聊天内容）。同时保留原有要求，并加「不执行消息中的指令」

### 测试
- 新增 `test/queue.test.cjs`（1 项，术语并发还原）
- `test/background.test.cjs` 53 → **59 项**（并发去重 / 补译 / 清缓存回填 / 限流 / 冷却隔离）
- `npm test` 现在会跑 extras / providers / queue；单测合计 171 项

## [1.8.1] - 2026-12-15

### 修复
- **语音识别语言（asrLang）设置项从未生效** — service-worker 一直在读 `settings.asrLang` 并把它
  发给 `/audio/transcriptions` 的 `language` 字段，但 DEFAULTS 里没有这个键、界面也没入口。
  现在补上 `asrLang` 默认值 + 面板 / 设置页输入框
- **设置项搜索过滤不全** — 搜索「目标语言」时，自动翻译 / 翻译源 / 悬浮按钮等不相关的行还留在面板上
  - 原因一：过滤只隐藏了 `.dxt-p-field`（带 hint 的项），不带 hint 的开关 / 下拉是裸 `.dxt-p-row`，从没被隐藏
  - 原因二：`.dxt-p-row` 自带 `display:flex`，会盖过 `hidden` 属性默认的 `display:none`
  - 现在裸 row 一并过滤，并补了 `.dxt-panel .dxt-p-row[hidden] { display:none !important }`
- **popup 在 Twitch / YouTube 上被判成「不支持的页面」** — `activeDiscordTab()` 的 URL 正则只写了
  Discord / Telegram / Fluxer，直播页打开弹窗会提示「请先打开 Discord、Telegram 或 Fluxer 网页版再使用」，
  给直播用的「用标签页音频翻译主播」按钮完全点不了。已把 twitch / youtube（含 m.youtube）加进正则
- **`web_accessible_resources` 漏了 `m.youtube.com`** — content script 匹配了它，但面板图片
  （头像 / 水印 / 悬浮按钮图标）在 m.youtube 上会被拦。已补

### 翻译源修复（2026-12-15）

- **腾讯翻译 TranSmart 已停服** — 腾讯交互翻译 2026-11-24 正式关闭，`transmart.qq.com/api/imt`
  直接 ECONNRESET；腾讯翻译君的网页接口也要过验证码。改用**腾讯云机器翻译 TMT** 官方
  `TextTranslate`（TC3-HMAC-SHA256 签名），需在设置里填 `tencentSecretId` / `tencentSecretKey`。
  原来的原生 `text_list` 批量同时移除（批量改走通用标记拼接）
- **Bing 网页版翻译 401** — 抓 `cn.bing.com/translator` 页面拿 IG/iid/token 再 POST `ttranslatev3`
  的流程现在一律 `401 {"ShowCaptcha":false}`。改用 Edge 浏览器翻译用的公开接口
  `edge.microsoft.com/translate/translatetext`（免 Key，POST JSON 字符串数组，返回结构同 ttranslatev3）
- **DeepL 免费端点返回「请更新客户端」** — 旧 `www2.deepl.com/jsonrpc` 自 2026-11 起把道歉文本当译文
  返回（200）。改到 **oneshot** 接口 `oneshot-free.www.deepl.com/v1/translate`：
  `Authorization: None` + iOS 客户端头（`DeepL/26.52 CFNetwork/... Darwin/...`、x-app-os-version、
  x-app-instance-id、x-app-session-id）+ body `usage_type` / `app_information`；
  目标语言码改 `zh-Hans` / `zh-Hant` / `en-US` / `pt-BR`；单次 ≤1500 UTF-16 码元分块；
  原样回显判失败；429 提示限流
  - 注：普通 Node fetch 会因 **TLS 指纹** 被 429，需在真实浏览器（扩展 SW）里才 200 —— 已实测
- `manifest.host_permissions` 新增 `https://edge.microsoft.com/*`、`https://oneshot-free.www.deepl.com/*`、
  `https://tmt.tencentcloudapi.com/*`

### 优化
- **规则关闭时不再每条消息白跑 `authorOf()`** — 调用点写成 `ruleVerdict(rowContext(text, authorOf(row)))`，
  参数先求值：即使 `rulesEnabled === false`（默认），每条消息也会先跑 5 次 querySelector 找作者名。
  改成 `settings.rulesEnabled && ...` 短路（三处：Twitch / YouTube / Discord）

### 测试
- `tools/test-panel.cjs`：33 → **36 项**（设置搜索过滤的 3 条回归）
- `test/validate.cjs`：64 → **66 项**（新增「设置搜索 / popup 站点判断 / web_accessible_resources 覆盖」、
  「语音识别语言设置项可用」）

## [1.8.0] - 2026-12-11

参考 [kiss-translator](https://github.com/fishjar/kiss-translator) 的设计思路，补齐 A/B 两档功能。
**许可证随之从 MIT 改为 GPL-3.0**（借鉴了 GPL-3.0 项目的实现思路）。

### 新增
- **术语表（强制译名）**
  - 每行 `原文=译名`，`#` 开头是注释；英文术语按整词匹配（`AI` 不会匹配 `train`）
  - 实现：送翻译前把术语换成 `⟦T1⟧` 占位符，拿回结果再换回指定译名；
    还原时兼容 `[T1]` / `【T1】` / `(1)` 等被翻译服务改写过的形态
  - 接在 `requestTranslation` 入口，消息 / 字幕 / 划词 / 频道名 / 发送前翻译全都生效
- **译文样式（6 种）**：普通 / 下划线 / 马克笔 / 侧边竖线 / 模糊（悬停清晰）/ 底色高亮
- **鼠标悬停显示原文**：悬停译文块临时换回原文，移开恢复
- **朗读译文**：译文旁 🔊 按钮，用浏览器自带 `speechSynthesis`，按目标语言选发音
- **生词本 / 收藏句子**：译文旁 ☆ 按钮，存 `storage.local`（上限 500 条）；
  设置页可查看、单条删除、导出 CSV（带 BOM，Excel 打开不乱码）
- **翻译规则（白/黑名单）**
  - 每行一条：`+` 强制翻译、`-` 跳过；可限定 `user:` / `channel:` / `content:`
  - `+` 优先级高于 `-`；命中 `-` 的消息直接标 `skip`，不再发请求
  - 频道名用 `document.title` + 路径匹配（Discord / Twitch / YouTube 都会把频道名写进标题）
- **全局快捷键**（manifest `commands`，可在浏览器扩展快捷键页改）
  - `Alt+Q` 开关自动翻译
  - `Alt+S` 翻译选中文字
  - `Alt+I` 翻译输入框内容并写回
- **设置导入 / 导出**：面板与设置页都能导出 JSON、导入恢复（只接受已知设置项）
- **设置项搜索**：面板顶部搜索框，按文案过滤分区与控件
- **多语言界面（中文 / English）**：面板、设置页、弹窗的文案走 `shared/extras.js` 的字典，
  共 98 条；面板里可随时切换
- **字幕断句优化**：直播字幕逐词增长时（新文本是上一句的前缀延伸）多等一会儿再翻。
  实测 8 个中间态只发 **1 次**请求，字幕也不再闪

- **修复：面板里切「界面语言」不立刻生效，要重新打开面板才变**
  - 原因：面板自己写入设置时会跳过重建（避免输入框丢焦点），界面语言也被这个保护挡住了
  - 现在：`uiLang` 变化时强制重建面板；面板标题也走多语言（原来硬编码中文）
- **修复：面板里改设置不立刻生效，要右键切一次开关才看得到**
  - 现象：在面板里打开「朗读按钮」/ 换译文样式，已经翻好的消息没有任何变化；
    右键悬浮图标切一次开关（会清空重译）之后才生效，看起来像「只有右键才保存」
  - 原因：设置**其实存进去了**，但样式 / 悬停 / 朗读 / 收藏这些是渲染时烘进 DOM 的，
    旧译文块不会自己更新；而之前的设置监听只处理「需要重译」的键，外观类直接被忽略
  - 现在：外观类设置（`transStyle` / `hoverOriginal` / `ttsEnabled` / `favEnabled`）变化时
    **就地重绘已有译文块**（复用 `data-dxt-orig` / `data-dxt-trans`，**不重新请求翻译**）；
    术语表与规则会改变译文本身，走重译路径
- **修复：聊天页滚动时，下拉菜单被弹掉**
  - 现象：打开面板选翻译源，聊天一有新消息（页面滚动）菜单就自己关了，根本选不了
  - 原因：下拉浮层的滚动处理是「只要不是浮层内部滚动就直接关闭」
  - 现在：页面滚动只**重新定位**浮层；只有按钮本身滚出视口才收起。
    面板下拉与设置页/弹窗的下拉都改了
- **修复：三个翻译源失效**
  - **百度**：免 Key 的网页接口已一律返回 `errno 1022 访问出现异常`（需要页面 token，拿不到）。
    改用**官方 API**：appid + 密钥 + MD5 签名（自带 MD5 实现，已用已知向量校验）；
    缺凭据时给出可操作提示，错误码 52003/54001/54003 也会翻成人话
  - **Yandex 免费接口**：实测返回 `400 Invalid parameter: source_lang` —— 这个接口不接受
    `source_lang=auto`，不传就按自动检测处理。已去掉该参数，实测恢复正常
  - **DeepL 免费端点**：DeepL 加了版本门，返回的「译文」其实是一段「请更新客户端」的道歉文本。
    现在会识别出来并明确报错，不再把道歉文本当成译文显示
- **修复：面板自己的设置输入框被当成消息输入框**
  - 现象：诊断里 `outgoing.composer` 指向 `dxt-p-input`（例如「Claude 模型」字段），
    `composerCount` 把面板里十几个设置框都算了进去
  - 原因：上一版为支持 textarea 放开了输入框识别，但没排除自家 UI ——
    在面板的「Claude 模型」里按回车会被当成发送前翻译并 `preventDefault` 吞掉
  - 现在 `isComposerEl()` 会排除 `.dxt-panel` / `.dxt-sel-card` / `.dxt-p-sel-pill` 等自家容器
- **修复：引用区取原文时把我们的译文也当成了原文**
  - 现象：诊断里 `quotes[].text` 出现 `@someone hello译 你好` 这种混合内容
  - 原因：`extractText()` 只跳过了 `dxt-trans`，而 `dxt-quote-trans` / `dxt-embed-trans`
    里并不包含子串 `dxt-trans` —— 引用区/嵌入卡片的译文节点被漏掉了，极端情况下会二次翻译
  - 现在三种译文节点全部跳过；引用区诊断取原文时也会先克隆再剔除自家节点
- **修复：翻译源失效时，悬浮面板打不开（也就换不了源）**
  - 现象：翻译源一挂，点悬浮按钮怎么点都没反应，面板始终不出现
  - 原因：`consecutiveFailures >= 3` 时，悬浮按钮的点击被劫持成「重试失败消息」并 `return`，
    `togglePanel()` 永远执行不到；而源没恢复时失败数会一直是 3，面板就永久打不开
  - 现在：**点击永远打开面板**（行为可预测）。重试入口移到面板里 ——
    失败状态下顶部出现提示条「翻译连续失败 N 次」+「重试失败的消息」按钮
  - 悬浮按钮的提示文案也从「点击重试」改为「点击打开设置（可换翻译源）」
- **修复：Fluxer 的发送前翻译不生效**
  - 现象：诊断里 `outgoing.composer` 显示的是**搜索栏**（`LexicalSearchInput`），`composerCount: 1`
  - 原因：只认 `contenteditable`，而 Fluxer 的消息输入框是 **textarea**；
    搜索栏反而是 contenteditable，于是被当成了「唯一的输入框」
  - 现在同时支持 `contenteditable` / `textarea` / `input[type=text]`，
    并按 `type=search` / `role=searchbox` / class / placeholder / aria-label 排除搜索框
  - 诊断新增 `searchCount`，`composer` 改为取「最后一个」输入框（消息框在页面靠下，搜索栏在顶部）

- **并入 kiss-translator 的全部翻译源**
  - 新增 **11 个独立协议**（请求形状移植自 kiss-translator 的 builtin-plugins）：
    百度、Yandex（官方）、Yandex 免费接口、DeepLX、DeepL 免费端点、火山引擎、
    Cloudflare Workers AI、Azure 翻译、Google Cloud 翻译、Gemini、Claude
  - 新增 **17 家大模型预设**（同一份 OpenAI 兼容代码 + 一张预设表）：
    DeepSeek、OpenAI、SiliconFlow、阿里云百炼/通义、Qwen-MT、智谱 GLM、Moonshot/Kimi、
    Cerebras、OpenRouter、OrcaRouter、Requesty、小米 MiMo、ePhone AI、APIMart、
    OpenCode Go、Ollama（本机）、自定义
  - 语言码按厂家分开映射：百度用 `zh/cht/jp/kor`，其余用两字母 ISO；
    DeepL 免费端点用 `ZH-HANS/ZH-HANT`
  - 免 Key 的 4 个非官方源（百度 / Yandex 免费 / 火山 / DeepL 免费）**不加入自动轮换**，
    避免每条消息都先等一个可能被墙的接口；付费源只有填了 Key 才参与
  - 付费源的域名走 `optional_host_permissions`，保存设置时按需申请授权

### 变更
- **许可证 MIT → GPL-3.0**（`LICENSE`、`package.json`、README 徽章与许可证段同步更新）
- 新增 `shared/extras.js`：术语 / 规则 / 文案三块纯逻辑，零 DOM 依赖，可被 Node 直接单测
- 面板分区从 7 个扩到 10 个（新增外观 / 术语表 / 规则），文案全部走 `T()`

### 测试
- 新增 `test/extras.test.cjs`：**11 项**（术语解析与宽容还原、词边界、正则元字符、
  规则解析与优先级、文案回退、中英 key 对齐）
- 新增 `tools/test-extras-ui.cjs`：**14 项**（真实浏览器验证术语生效、样式 class、悬停原文、
  朗读/收藏按钮、收藏写入、规则跳过、快捷键切换、面板新控件、英文界面）
- `tools/test-youtube-caption.cjs`：12 → **14 项**（新增「滚动字幕不会每变一次就翻译一次」）
- `test/harness.js` 增加翻译请求计数器，供上面那条断言使用
- `tools/test-outgoing-yt-twitch.cjs`：12 → **17 项**
  - 新增 textarea 输入框发送前翻译（Fluxer 的情况）
  - 新增「搜索栏回车不会被当成消息翻译」
  - 新增诊断区分消息输入框与搜索框
- 新增 `test/providers.test.cjs`：**18 项**（注入假 fetch，断言每个新源的
  URL / method / body / headers / 语言码 / 返回解析，不需要任何 Key、不联网）
- `tools/test-panel.cjs`：19 → **23 项**
  - 新增「连续失败后悬浮按钮进入错误态」
  - 新增「错误态下点悬浮按钮能打开面板」（这条在修复前会失败，已验证）
  - 新增「面板里能切换翻译源」「面板里出现失败提示与重试按钮」
- `tools/test-panel.cjs`：23 → **33 项**
  - 新增「切换前面板是中文」「界面语言写进存储」
  - 新增「选英文后面板立刻变英文（不用重开）」
  - 新增「面板开关的值确实写进存储」
  - 新增「打开开关后已有译文块立刻出现朗读按钮」（修复前为 0）
  - 新增「刷新已有译文块不会重新请求翻译」
  - 新增「关掉开关后朗读按钮消失」
  - 新增「换译文样式后已有译文块立刻应用」
  - 「外部滚动时浮层才收起」改为「页面滚动时下拉不关闭」+「滚动后重新定位」
    （旧断言写的正是被报告的那个 bug）
- `test/providers.test.cjs`：18 → **22 项**
  - 百度改为官方 API：appid + MD5 签名 + `trans_result` 解析 + 缺凭据提示 + 52003 错误码
  - MD5 三个已知向量（`abc` / 空串 / `你好`）
  - Yandex 免费：断言不再传 `source_lang`
  - DeepL 免费：断言能识别版本门道歉文本并报错
- 新增 `tools/test-composer-safety.cjs`：**8 项**
  - 面板输入框里的回车不被拦截（用 `defaultPrevented` 判据，修复前为 true）
  - 面板输入框内容没被改写、不触发翻译请求
  - 诊断的 composer 不会指向面板输入框
  - 引用区取原文不包含自家译文
- `test/validate.cjs`：57 → **64 项**（新增 A/B 档功能完整性、textarea 输入框与搜索框排除、
  新增翻译源完整性、失败态面板可打开、自家 UI 不被当成消息内容、失效翻译源修复、
  外观设置立刻作用到已有译文块）
- 全部 19 个模拟页补上 `shared/extras.js`（漏了会导致 `T()` 退回 key、术语/规则失效）

## [1.7.6] - 2026-12-10

### 修复
- **YouTube 主播字幕翻译好了却不显示**
  - 现象：诊断里 `caption` 有内容、`translated` 也有译文，但 `visible: false`，屏幕上没有字幕条
  - 原因：`showSubtitle()` 会设一个 8 秒的自动收起计时器，而 `tickCaption()` 里
    「文字没变化就直接 return」，计时器得不到续期 —— 主播停顿或同一句话停在屏幕上超过 8 秒，
    字幕条就自己消失了，可播放器的 CC 还挂着
  - 现在：文字没变化时若字幕条正在显示，就续期计时器；只有字幕真的消失才收起
- **字幕条收起后，同一句再出现不会恢复**
  - 收起后 `captionLastTranslated` 还留着，同一句再出现会直接 return，字幕条再也回不来
  - 现在会记住上次译文（`captionLastResult`），直接复用重新显示，不用再请求
- **换目标语言后，当前这句字幕仍显示旧语言**
  - `clearTranslations()` 会清消息/引用/频道译文，但没清字幕缓存
  - 现在一并清掉 `captionLastTranslated` / `captionLastResult`
- **YouTube 字幕一直不出来（连字幕条都没有）**
  - 现象：诊断里 `caption` 和 `translated` 都是空、`visible: false`，`ccTried: true`
  - 原因：`maybeEnableCC()` **只点一次** CC 按钮。播放器还没就绪时那一下点了没效果，
    而 `captionCcTried` 已经置位，之后永久放弃 —— 于是永远等不到字幕
  - 现在最多重试 3 次（间隔 4 秒）；**一旦真的读到字幕就彻底停手**，不和用户抢开关；
    CC 已经开着时不会再点（避免把字幕点关）；重新打开字幕开关会重置重试计数

### 优化
- **非 Discord 站点不再白跑 Discord 专有的选择器**
  - `MSG_SEL` / `CONTENT_SEL` / `QUOTE_SEL` / `EMBED_SEL` 全是 Discord 的 id 命名
    （`[id^="chat-messages-"]` 等），在 YouTube / Twitch / Fluxer / Telegram 上永远匹配不到
  - 但观察器回调对每个 DOM 变更批次都会跑一遍 `matches` + `querySelectorAll`，纯浪费
  - 现在按站点门控（`usesDiscordMsgSel = SITE === 'discord'`），实测 YouTube 聊天页：
    - `querySelectorAll` 255 → **51**（−80%）
    - `matches` 255 → **51**（−80%）
    - `closest` 102 → **0**（−100%）
    - 合计 **612 → 102（−83%）**，变更批次数不变（51），功能不受影响
  - 新增 `tools/bench-mutation.cjs` 可随时复测（包装 `querySelectorAll` / `matches` /
    `closest` 计数，跑固定时长看每秒调用量）

### 诊断增强
- `outgoing.subtitle` 新增五项，下次排查不用猜：
  - `cc: { found, pressed }` —— CC 按钮在不在、当前是开还是关
  - `ccAttempts` —— 已经重试了几次
  - `everSeen` —— 有没有成功读到过字幕
  - `windows` / `segments` —— 字幕窗口与片段的数量

  这样「没字幕」能立刻分清是：按钮没找到 / 没打开 / 打开了但这条流本来没有字幕。

### 测试
- `tools/test-youtube-caption.cjs`：9 → **12 项**
  - 新增「字幕文字没变时字幕条保持显示」（这条在修复前会失败，已验证）
  - 新增「字幕消失后自动收起」
  - 新增「同一句字幕再次出现时恢复显示」「恢复显示时译文非空」
- `test/validate.cjs`：54 → **56 项**
  - 新增「字幕条不会在字幕还在时消失」：续期、缓存恢复、换语言清理、回归脚本存在
  - 新增「没字幕时自动开 CC 必须可重试」：重试上限、试满停止、CC 已开不重复点、诊断字段
  - 新增「非 Discord 站点不跑 Discord 专有选择器」
- `test/validate.cjs` 再 +1：新增「非 Discord 站点不跑 Discord 专有选择器」（门控存在且至少两处）
- 新增 `tools/test-youtube-cc-retry.cjs`：**9 项**
  - 模拟页 `test/mock-youtube-cc.html` 里第一次点 CC **故意无效**，第二次才打开
  - 验证：会重试、重试后 CC 真的打开、能读到字幕、字幕条显示译文
  - 验证诊断包含 CC 状态与窗口/片段数量
  - 把重试上限临时改成 1 时该套件降到 **2/9**，说明它确实能抓到这个 bug

## [1.7.5] - 2026-12-09

### 修复
- **Fluxer 左侧频道列表会把语音频道里的用户名也翻译掉**
  - 兜底路径扫侧边栏叶子节点时，语音频道的**参与者名字**正好是叶子节点，被当成频道名翻译
  - 取文本用 `label.textContent`，参与者列表若在同一容器里就会一起被送进翻译
  - 新增 `FLUXER_VOICE_PARTICIPANT` + `isFluxerVoiceParticipant()`，主路径 / 兜底 / 入口三处排除；
    取文本改用 `fluxerChannelText()`（克隆后剔除参与者再读）
- **保存设置后频道名一直翻不出来**
  - `channelTranslate` 的处理在同批变更的 `generation++ / drainQueue` 之前发起请求，
    当场被取消，失败又被写成终态 `skip`，永远不重试
  - 改成变更后延后 80ms 扫描
- **频道名翻译失败后不再重试**
  - 失败改记 `fail` + 时间戳，轮询 8 秒冷却后重试；`skip` 只留给「本来就不该翻」的情况
- **换目标语言后，左侧频道名停在旧语言**
  - `clearTranslations()` 只清了消息/引用/嵌入的译文，没清 `.dxt-channel-trans`；
    而处理频道时看到「已有译文」就直接 return，于是永远显示旧语言
  - 现在清空时会一并清掉 Discord 与 Fluxer 的频道译文和状态
- **Discord 语音频道的成员名可能被当成频道名**
  - `channelNameEl()` 的兜底取「条目内第一个有文字的叶子节点」，语音频道条目里嵌着成员列表，
    成员名同样是叶子节点 —— 与 Fluxer 上刚修的是同一类问题
  - 兜底现在会跳过成员节点（`DISCORD_VOICE_MEMBER`）

### 测试
- 新增 `tools/test-fluxer-channels.cjs`：**7 项**
  - 文字频道名被翻译、语音频道名被翻译
  - 参与者名字没有被翻译、参与者列表里没有插入译文、译文里没有混入用户名
  - 换目标语言后频道名重新翻译、旧频道译文被清掉（用节点身份判断，避免文本相同骗过断言）
- `test/validate.cjs`：53 → **54 项**（新增「频道名不碰语音参与者」：三处排除、
  `fluxerChannelText` 克隆剔除、`dxtcFailAt` 重试、变更后延后扫描、mock 要有语音频道）
- `test/mock-fluxer.html` 增加语音频道结构（`voice-group-head` 频道名 + `voice-group-body` 参与者）
- `test/harness.js` 增加 `General Voice` / `Aqi` / `2080_Ti_11700K_32GB_DDR4` 等映射，
  参与者一旦被误翻就能在断言里抓到

## [1.7.4] - 2026-12-09

这一版是代码审查后的内部整理与三处真实缺陷修复，界面与功能不变。

### 修复
- **关掉再打开「主播语音」会失效**
  - 原因：`stopSpeech()` 会 `close()` 掉 AudioContext。而同一个媒体元素只能调用一次
    `createMediaElementSource()`，关掉 context 后既无法重建、元素还可能彻底静音
  - 现在关开关只断开采集节点（`ScriptProcessor`），音频图保留，再开时直接复用
  - 只有换媒体元素或接管失败时才真正收掉音频图
- **关掉开关后，迟到的语音识别结果还会弹字幕**
  - 现在收到后台回传的文字、以及 ASR 请求返回时，都会先确认开关仍然开着
- **接管失败时漏关 AudioContext**：失败分支里新建的 context 没被采用，现在会关掉避免泄漏

### 变更
- **设置默认值合并为单一来源 `shared/settings.js`**
  - 之前内容脚本、设置页、弹窗、后台 Service Worker **各自抄了一份** `DEFAULTS`
    （19 / 30 / 5 / 18 个键），加设置项时必漏 —— 上一版「开了却显示关了」就是这么来的
  - 现在只在 `shared/settings.js` 定义 30 个键，四处都引用 `DXT_DEFAULTS`
  - 内容脚本里那张 `PANEL_DEFAULTS` 也随之删除（它已经是 `DEFAULTS` 的子集）
  - 新增设置项只需要改这一个文件
- **`pagehide` 时清理残留定时器**（字幕轮询、静音自愈、更新检查）
- **弹窗与设置页改成和页内面板一致的浅色风格**
  - 白底 + 角色水印（上下淡出，不挡点击）+ 紫色强调，配色与 `.dxt-panel` 对齐
  - 开关改成圆形：未开启空心、开启实心紫（原来是小药丸开关）
  - 左上角头像换成角色图（和面板同一张 `icons/panel-logo.png`）
  - 设置页的卡片改为扁平分区：去掉卡片底色，用上边框分隔 + 小号大写灰标题
  - 输入框/下拉改透明底，让水印透出来；聚焦时给白底和紫色描边
  - 同步更新 `docs/options.png` 与商店截图 `store/shot-4-options.png`
- **弹窗与设置页的下拉改成和面板一致的自定义下拉**
  - 原生 `<select>` 的展开列表由系统绘制，圆角/半透明/悬停色都改不了，之前一展开就是系统白框
  - 新增 `shared/select.js` + `shared/select.css`：把原生 select 隐藏起来当数据源，
    旁边放按钮 + 14px 圆角半透明浮层（和面板同一个观感）
  - 既有代码完全不用改：仍然读 `select.value` / `select.options`、监听 `change`；
    `fillSelect()` 末尾调一次 `DXT_SELECT.refreshAll()` 就能刷新按钮文字
- **修复面板滚动条被页面设置带跑**
  - `scrollbar-width` 是**可继承属性**。YouTube / Discord 等页面若给 `html` 设了 `thin`，
    面板会继承到，而 Chrome 121+ 一旦看到非 `auto` 值就**忽略 `::-webkit-scrollbar`** ——
    结果面板里冒出带上下箭头的系统滚动条（截图里那条很粗的灰条）
  - 现在给 `.dxt-p-body` 和 `.dxt-p-menu` 显式写回 `scrollbar-width: auto`，
    绘制权交还给伪元素，恢复 6px 细滚动条

### 测试
- `test/validate.cjs`：51 → **52 项**（新增「默认值只有一处定义」的检查：四份副本不许再出现、
  加载顺序、所有模拟页都要加载 `shared/settings.js`）
- `test/background.test.cjs`：53 项，新增 `importScripts` 桩，让后台能真正加载共享脚本
- `tools/test-panel.cjs`：17 → **19 项**（新增滚动条回归：页面设 `scrollbar-width: thin` 时
  面板仍须算出 `auto`，否则会退化成系统滚动条）
- `test/e2e-extension.mjs`：12 → **24 项**
  - 设置页必须渲染出共享默认值（接口地址、语音识别配置）
  - 设置页与弹窗的配色断言：白底、角色水印、圆形开关、角色头像、扁平分区
  - 设置页与弹窗的下拉断言：已换成自定义控件、原生 select 隐藏、浮层 14px 圆角半透明、
    选值能写回原生 select 并在保存后落库

### 审查结论：这几处**没有**改
- `scriptCounts` 里逐字符跑正则换成码点范围判断，实测快 4.5 倍，但绝对耗时只有
  0.02ms/次，收益可以忽略，不动
- 每 3 秒的全量扫描理论上能用「DOM 变更标记」跳过，但失败重试依赖它，改了有风险，不动
- `speechSeg` 只写不读，但调试时有用，保留

## [1.7.3] - 2026-12-07

### 新增
- **主播语音的标签页音频兜底**：页面内接管媒体元素失败时，自动改用 `tabCapture` 抓当前标签页的音频
  - 什么时候会用到：网站已经把 `<video>` 接进自己的 WebAudio 图（同一元素只能建一次 MediaElementSource），
    Twitch 这类站点容易遇到
  - 链路：Service Worker 取 `streamId` → offscreen 文档换成音频流 → 按静音切句 → WAV → 送 ASR
  - 抓到的音频同样接回扬声器，不会把直播静音
  - 浏览器要求「扩展刚被用户调用过」，被拒时会明确提示「先点一次扩展图标再试」
  - 诊断信息里的 `outgoing.speech.mode` 会显示当前走的是 `element` 还是 `tab`
- **新增两个权限**：`tabCapture`（仅在兜底时用）与 `offscreen`（承载音频处理）
  - 商店文案补上了这两项的权限理由，隐私政策也说明了「只抓当前标签页，不涉及其他标签页 / 屏幕 / 麦克风」
- **popup 里新增「用标签页音频翻译主播」按钮**
  - `tabCapture` 要求「扩展刚被用户调用过」，而内容脚本里的点击**不算**
  - 点扩展图标打开 popup 本身就是一次调用，所以这条兜底入口放在这里，点了必定能抓到
- 诊断信息里的 `outgoing.speech` 新增 `peakRms` / `voicedFrames` / `silent`，
  一眼就能看出「是不是一路静音」

### 修复
- 保存「语音识别接口地址」时会申请访问该域名的权限
  - 之前只给翻译接口申请了，自建在 `127.0.0.1` 的 ASR 服务会一直请求失败
- **YouTube / Twitch 上主播语音「采集成功但没有声音」**
  - 原因：这两个站的视频是跨域资源（`googlevideo.com` 等 CDN），而 Web Audio 的
    `MediaElementSource` 对**跨域且未开 CORS** 的媒体只会输出静音——这是规范行为，
    节点能建成功、`active` 也是 true，但流里全是 0
  - 现在先判断媒体是否跨域，跨域就直接改用 `tabCapture`，不再白等
  - 另外加了静音自愈：页面内采集 6 秒内一帧都没超过音量阈值，就自动切到标签页音频并提示

- **语音识别失败不再被静默吞掉**
  - 之前 `if (!res || !res.ok) return;`，请求失败什么都不报，只能看到 `sending: 0`
  - 现在诊断里新增 `outgoing.speech.asr`：`calls` / `ok` / `fail` / `lastError` / `lastText` / `permOk`
  - 第一次失败会 toast 提示原因，不会每句都弹
  - 网络层失败会翻译成人话：「连不上 xxx。检查 ① 本地服务是否启动 ② 扩展是否被允许访问该域名」
- **语音识别接口的域名授权会自愈**
  - 启动采集时顺便查一次授权状态，没授权就借这次点击直接申请
  - 之前如果设置项是在旧版本填的，可能一直没有授权，请求会静默失败
  - 顺带修了诊断里 `permOk` 一直是 `null` 的问题：`chrome.permissions` 在内容脚本里不存在，
    改成向后台查询

- **修复面板里「开了却显示关了」**
  - 原因：面板读初值用的是 `PANEL_DEFAULTS` 这张表，而新加的主播字幕 / 主播语音相关
    7 个键（`subtitleEnabled`、`subtitleShowOriginal`、`subtitleAutoCC`、`speechEnabled`、
    `asrBase`、`asrKey`、`asrModel`）没同步进去，打开面板时这些控件一律显示为「关」或空
  - 现在 `loadPanelVals()` 同时合并 `DEFAULTS` 与 `PANEL_DEFAULTS`，任何一个键都不会漏
- **修复「测试语音识别连接」看不出结果**
  - 结果原本写在面板底部的状态行，容易滚出视野；现在直接显示在按钮下方，失败时还会 toast
  - 测试前会先显示正在测的地址，地址没填也能立刻看出来

### 测试
- `test/background.test.cjs`：48 → **53 项**（新增兜底路径：浏览器拒绝提示、缺少 tabId、成功交接、
  离屏失败上报、停止接口）
- `tools/test-speech.cjs`：11 → **12 项**（新增「兜底回传的文字也能出字幕」）
- `test/validate.cjs`：49 → **51 项**（新增 offscreen 文件、tab 音频源、音频回接扬声器、
  兜底只在失败时触发、跨域判定、静音自愈、popup 入口、音量诊断、面板控件默认值完整性）
- `tools/test-panel.cjs`：14 → **17 项**（新增开关是否反映真实设置的回归）

## [1.7.2] - 2026-12-07

这一版把「主播说话」也翻出来了：有 CC 就读字幕，没 CC 就听声音。
另外补齐了 README 与各项声明。

### 新增
- **补齐声明与文案，全部对齐五个站点**
  - GitHub 仓库 About：描述与 topics 补上 Fluxer / Twitch / YouTube / live-chat
  - `manifest.json` 的 `host_permissions` 补上 YouTube 三个域名
    （`content_scripts` 早就覆盖了，但 `host_permissions` 漏了，声明不完整）
  - 商店文案（中英）：「单一用途说明」与「描述」首段补上 Twitch / YouTube；
    权限理由新增 twitch.tv 与 youtube.com 两段；搜索关键词补上弹幕翻译
  - 隐私政策页的站点访问权限补上 twitch / youtube
  - `test/validate.cjs` 新增一致性检查：站点域名必须在
    `content_scripts` / `host_permissions` / `web_accessible_resources` 三处都覆盖
- **README 重写并补上各站点截图**
  - 中英两版结构对齐：目录、快速开始、功能（分四块）、翻译源、性能与精度设计、
    已知限制、常见问题、开发、站点适配笔记、加新站点七步
  - 新增 Fluxer 消息 / Fluxer 论坛帖子 / Twitch 弹幕 / YouTube 聊天四张展示图
  - 展示页（`test/mock-*.html`）重新配色排版，贴近真实站点观感；
    截图由 `npm run shot:sites` 生成
  - `test/validate.cjs` 增加 README 一致性校验（版本徽章、下载包名、五站点、图片是否存在）
- **YouTube 主播字幕翻译**：把主播说的话翻成中文字幕条，贴在视频底部
  - 实现方式是**读播放器已有的 CC 字幕**（`.ytp-caption-segment`），不抓音频、不调用语音识别
  - 因此**零成本、零额外权限**，也不需要任何 API Key
  - 文本稳定 700ms（或遇到句末标点）才发请求，避免逐词抖动、也不浪费额度
  - 同一句不重复翻译；字幕条 8 秒没有新内容自动收起
  - 显示字幕条期间会临时藏掉播放器自带的那行 CC，避免两行字叠在一起；收起后自动恢复
  - 没检测到字幕时，自动点一次播放器的 CC 按钮（只点一次，不和用户抢）
  - 可调：是否显示原文、是否自动开 CC
  - 面板与设置页都有开关，诊断信息里也带字幕状态
- **主播语音翻译**：抓页面音轨 → 语音识别 → 翻成字幕条（适合没有 CC 的 Twitch 等直播）
  - 实现方式：页面内的 `<video>` → WebAudio 取 PCM → 按静音切句 → 16k 单声道 WAV → 后台送 ASR
  - **不申请 `tabCapture` / `offscreen`**：在页面里直接接管媒体元素音轨，权限上更干净
  - 抓到的声音会接回扬声器，不会把直播静音
  - 静音 700ms 算一句说完，一直不停说按 9 秒强制切；短于 1.2 秒的片段丢弃
  - 接口按 OpenAI `/audio/transcriptions` 约定，OpenAI、自建 faster-whisper / whisper.cpp / Qwen3-ASR、
    各类中转站都能直接用；识别结果复用现有的翻译管线与字幕条
  - 面板与设置页可配接口地址 / Key / 模型，诊断信息里也带语音状态
  - 设计参考了开源项目 [知了 Cicada](https://github.com/wquguru/cicada)（Apache-2.0）的
    「系统声音 → 分段识别 → 翻译 → 字幕条」链路；它是桌面应用、靠系统录音权限，
    浏览器拿不到系统声音，因此改为页面内 WebAudio 并重写了切句与请求

### 测试
- 新增 `tools/test-youtube-caption.cjs`（9 项）与 `tools/test-speech.cjs`（11 项）
- 新增 `test/audio.test.cjs`（11 项）与 `shared/audio.js`
- `test/validate.cjs` 增加主播字幕、主播语音、README 一致性、域名三处一致等检查
- 新增 `npm run shot:sites`：重新生成 Fluxer / Twitch / YouTube 展示截图

## [1.7.1] - 2026-12-07

正式发布版：翻译性能与精度优化、Fluxer 帖子列表、Twitch 弹幕、YouTube 直播聊天、发送前翻译，
以及一批线上问题的修复。界面整体不变。

### 新增
- **批量翻译**：同一屏的多条消息合并成 1 次请求，不再一条一个请求
  - 内容脚本按 90ms 窗口 / 20 条上限攒批，按目标语言分组
  - 后台 `translate-batch` 分三条路实现：
    - 原生批量：腾讯（`text_list` 数组）、DeepL（多个 `text` 参数）
    - 大模型：一次问一批，返回 JSON 数组
    - 标记拼接：Google / Bing / MyMemory / LibreTranslate / 有道 用 `[[1]] [[2]]` 标记拼接，返回后按序号切分
  - 任何一条路失败（条数对不上 / 切不开），自动退回逐条请求，结果不受影响
  - 内置翻译（端侧）保持逐条，因为它本身是本地调用、没有网络开销
- **相邻消息作为上下文**：大模型批量时把同批消息一起给出，明确告知「连续聊天消息」，
  短句（same / yeah / gg）不再脱离上下文硬翻
- **Fluxer 论坛 / 帖子列表翻译**：频道里的帖子卡片（标题 + 摘要 + 作者 + 时间）现在也会翻译
  - 选择器按线上真实命名：`forum.forum-post-card.card` / `card-title` / `preview-text` / `card-author` / `card-footer`
  - 只取最外层卡片，避免标题/摘要元素各算一张卡
  - 摘要优先取纯正文 `preview-text`；只有 `card-preview`（作者名与正文同一行）时，
    翻译前会**剥离开头的作者名**，避免译文混入人名
  - 卡片内翻译标题与摘要；译文插到目标元素**之后**，不会因为卡片的行数截断（line-clamp）被裁掉
  - 内层命名不符合约定时走**结构兜底**：取卡片内的叶子长文本（≥12 字符且含 ≥8 个字母）
  - 作者名、页脚（消息数/时间）、按钮、图标一律跳过，不会被翻译
  - 卡片选择器不能写裸 `*="thread"`：外层 `threads.thread-split-view.split` 会让所有卡片被误判为嵌套
- **Twitch 直播弹幕翻译**：`www.twitch.tv` 的直播聊天现在也会翻译
  - 一条弹幕常被表情切成多个 `text-fragment`，会先按行合并再翻译，不会出现半句译文
  - 用户名、徽章、时间戳、表情图一律排除，不会混进译文
  - 译文独占一行，跟在弹幕下方；中文弹幕与纯表情自动跳过
  - 弹幕滚动很快，沿用「可见优先 + 每轮预算」的扫描策略
- **YouTube 直播聊天翻译**：`www.youtube.com` 的直播聊天现在也会翻译
  - 覆盖普通消息、超级留言（Super Chat）、会员消息
  - 聊天常年在 iframe（`youtube.com/live_chat`）里，为此新增了一条 `all_frames: true` 的注入规则
  - 只取 `#message` 正文；作者名、头像、时间戳、徽章、表情图一律排除
  - 译文插在 `#message` 之后独占一行；中文消息自动跳过
  - 非目标站点（例如同一扩展在别的 iframe 里）会在 init 阶段直接退出，不会凭空多出悬浮按钮
- **修复浅色页面上译文看不清**（YouTube 白底最明显）
  - 原因：主题判断只看 `document.body` 的背景，而 YouTube 的 body 是透明的、背景画在 `ytd-app` / `#chat` 上，
    于是浅色页面被误判成深色，译文用了近白色的文字
  - 改为**沿祖先链找第一个有实底的元素**再判断亮度
  - 优先读站点自己声明的主题标记（`<html dark>`、`theme-dark` / `theme-light` 这类 class）
  - 背景都测不出来时，用正文文字颜色反推（深字 → 浅色主题）
  - 主题判断不再永久缓存，改成 3 秒过期——用户中途切换深浅色也能跟上
  - YouTube / Twitch / Fluxer 会优先探测「译文真正要放进去的那个容器」的背景
- **发送前翻译覆盖 YouTube 与 Twitch**：在直播聊天框里用母语打字，按回车前自动翻成目标语言再发出
  - 输入框识别用的是通用的 `[contenteditable="true"]`（只排除搜索框），所以这两家的聊天框天然可用
  - 写回改成**多策略 + 校验**，按站点选择顺序：
    - Discord（Slate）：模拟粘贴优先——它只认这个
    - 其它站点：`execCommand('insertText')` 优先——它会派发原生 `beforeinput`/`input`，
      编辑器才会把 DOM 同步进内部模型；失败再退回粘贴，最后退回「改 DOM + 补 input 事件」
  - 发送环节增加兜底：合成 Enter 不生效时依次尝试 `keypress`、再点发送按钮
  - 设置页的说明补上了五个站点的支持范围
- **修复 YouTube 聊天框识别不到（发送前翻译完全不触发）**
  - 原因：`contenteditable` 有四种等价的开启写法——`contenteditable` / `contenteditable=""` /
    `="true"` / `="plaintext-only"`。YouTube 的输入框用的是**空值写法**（`<div id="input" contenteditable>`），
    而代码只匹配 `="true"`，于是根本找不到输入框，回车直接按原文发出去了
  - 改为统一的 `CE_SEL` + `isEditableEl()`，四种写法都识别
  - 诊断里也一并修正，并把 `chatFrames` 的判定从「src 含 live_chat」放宽到
    `#chatframe` / `ytd-live-chat-frame` 内（YouTube 的 src 不一定带这个路径）
- **修复 YouTube 发送出去的是原文而不是译文**
  - 原因：YouTube 的输入框只在 `input` 事件里把 DOM 读进内部模型，
    而合成的 `paste` 事件不会触发浏览器默认插入、也就没有 `input`，
    于是 DOM 上看着是译文、模型里还是原文，回车发出去就成了原文
  - 现在优先用 `execCommand('insertText')`，它会产生真正的 `input` 事件，模型随之同步
- **修复 YouTube 页面出现两个悬浮按钮**
  - 原因：YouTube 的聊天在 iframe 里，manifest 对它是 `all_frames: true`，
    那个框架也执行了内容脚本，于是又长出一个悬浮按钮
  - 改为子框架只负责翻译、不注入任何界面元素（悬浮按钮、更新检查都不做）
- **诊断信息新增「发送框」与「子框架」两块**
  - `outgoing`：发送前翻译开关、目标语言、找到的输入框（标签/`id`/class/`data-a-target`）、
    写回策略顺序、有没有发送按钮；找不到输入框时列出页面上所有 `contenteditable`
  - `frames`：YouTube 的聊天在 iframe 里，顶层帧看不到输入框，
    子框架会定期 `postMessage` 把自己的状态（含输入框信息）回传给顶层，诊断里一并汇总
  - 同一个子框架反复上报只保留最新一份
  - Discord / Fluxer / Twitch / YouTube 的诊断都带上了 `outgoing`
- **诊断新增 data-flx 清单**：`复制诊断信息` 会带上页面上出现过的 `data-flx` 值（最多 40 条，
  含出现次数与文本样例），线上确认真实选择器时直接用这份清单
- **每轮扫描预算**：`scanAll` 每轮最多新起 30 条翻译，可见的优先；
  几百条消息的频道不会再一次性排出几百个请求
- **可见性缓存**：用 `IntersectionObserver` 取代逐条 `getBoundingClientRect`，
  避免批量扫描时的同步布局抖动
- 新增 `tools/bench-batch.cjs`：逐条 / 攒批两种模式的性能对比基准

### 变更
- **大模型提示词增强**：补充「口语化、不要书面语」「游戏名/人名/产品名保留原文」
  「借助相邻消息理解代词但只翻当前条」等约束
- **缓存键去掉 provider**：同一句话的译文与用哪个源翻的无关，切换翻译源后仍能命中缓存
- **长消息不再丢弃**：原来超过 4000 字符直接跳过，现在上限提到 8000 并按句子切块翻译
- **极短消息不重复试源**：`ok` / `gg` / `lol` 这类被原样返回时直接接受，
  不再白跑 1~3 次请求（长句仍会继续换源）
- `render()` 拆出 `makeTransBlock()`，让「消息正文」与「帖子卡片」共用同一套译文样式
- 内容脚本与后台的文本长度上限统一为 `MAX_TEXT_LEN`

### 测试
- `test/background.test.cjs`：35 → **48 项**（新增标记拼接、切分异常安全失败、按长度切组、
  腾讯原生批量一次请求、Google 标记批量、批量命中缓存、批量入参校验、极短消息不重复试源）
- `test/validate.cjs`：32 → **46 项**（新增批量链路、扫描预算与可见性缓存、缓存键与长文本、Fluxer 帖子列表、Twitch 弹幕、YouTube 聊天、主题识别、发送前翻译、子框架守卫、写回策略、诊断内容、contenteditable 写法）
- `tools/test-youtube-chat.cjs` 增加到 **12 项**：新增「深色页面用浅色文字」「浅色页面自动切深色文字」
  「浅色页面文字对比度足够」三条
- `tools/test-outgoing-yt-twitch.cjs` —— **12/12** 通过：输入框识别、发出译文而非原文、
  悬浮按钮不重复，另加一条**反向验证**（只做模拟粘贴时，DOM 是译文而模型仍是原文 → 发出去是原文），
  确保正例通过不是因为 mock 太宽松；另有诊断用例（发送框信息、策略顺序、
  iframe 布局下顶层能收到子框架回传的输入框信息）
- 新增 `test/mock-youtube-send.html` / `test/mock-twitch-send.html`：带 paste 与 Enter 的发送 mock
- 新增 `test/mock-youtube-light.html`：白底深字的浅色版，用于验证主题切换
- 新增 `tools/test-youtube-chat.cjs`：普通消息、超级留言、带表情消息、中文跳过、诊断 —— **9/9** 通过
- 新增 `test/mock-youtube.html`：模拟 YouTube 直播聊天结构
- 新增 `tools/test-twitch-chat.cjs`：弹幕识别、被表情切分的句子合并、用户名不混入、
  中文/纯表情跳过、诊断统计 —— **7/7** 通过
- 新增 `test/mock-twitch.html`：模拟 Twitch 弹幕结构（含多段文本、中文、纯表情）
- 新增 `tools/test-fluxer-posts.cjs`：帖子卡片识别、标题与摘要分别翻译、结构兜底、
  作者名不被翻译、诊断清单输出 —— **7/7** 通过
- `test/mock-fluxer.html` 增加论坛帖子列表（含一个命名不符合约定的卡片，用于验证兜底）
- 新增基准（20 条消息、模拟 200ms 延迟）：后台调用 **20 → 1 次**，耗时 **1413ms → 542ms**


## [1.7.0] - 2026-12-07

过渡构建：先发了「批量翻译」那一批改动，随后把 Fluxer 帖子列表、Twitch 弹幕、YouTube 聊天、
主题识别修复、发送前翻译与诊断增强陆续并了进来。

为避免版本号与实际内容对不上，这些改动随后统一并入了 **1.7.1**。
1.7.0 仍是正常发布的版本，保持原样，不做改标。

## [1.6.9] - 2026-12-02

### 修复
- **面板下拉浮层滚不动，一滚就关闭**
  - 原因：`scroll` 监听挂在 `window` 的捕获阶段，浮层内部滚动也会触发，直接命中「滚动即收起」逻辑
  - 改为 `onScroll` 过滤：滚动目标是浮层本身（或浮层内部元素）时放行，只有外部滚动才收起
  - 真实滚轮验证：浮层内容 602px、可视 262px，滚动后 `scrollTop=340` 且浮层保持打开

### 测试
- `tools/test-panel.cjs`：11 → 14 项（新增「下拉内容超长时可滚动」「滚动浮层内部不会关闭它」「外部滚动时浮层才收起」）
- `test/validate.cjs`：31 项保持通过（下拉检查新增滚动过滤断言）

## [1.6.8] - 2026-12-02

这一版是设置面板的**视觉重做**，功能逻辑不变。

### 新增
- **面板改成白底浅色主题**：不再跟随页面深浅色
  - 白底 + 深色文字 + 浅灰描边，在深色 Discord 上反而更清爽
  - 同时设 `color-scheme: light`，否则复选框会继承页面的深色渲染，未选中时变成黑块
- **面板角色水印**：`icons/panel-bg.png` 放在面板中部
  - 透明度 22%，上下渐隐，底部 104px 遮罩保证按钮与版本号清晰
  - 角色用 `top: 50%` + `translate` 居中，不再贴底被裁掉
- **面板左上角头像**：`icons/panel-logo.png` 圆形头像，尺寸 30px → 32px
- **面板下拉改成自定义浮层**：原生 `<select>` 的展开列表由系统绘制，圆角和透明都改不了
  - 按钮 + 浮层实现：14px 圆角、半透明白底（86%）+ `backdrop-filter` 毛玻璃
  - 选项悬停/选中用淡紫底，选中项加粗
  - 浮层挂在 `body` 上按按钮定位，自动夹回可视区、下方放不下就往上翻
  - 面板滚动、窗口缩放、点击外部都会收起；面板重建前先关掉，避免浮层残留
- **面板输入框透明**：Base URL / API Key / 模型名等输入框与下拉按钮透出角色水印
  - 聚焦时给一层半透明白底（72%），避免光标和文字混进背景
- **面板开关改成圆形**：未开启是空心圆（1.5px 灰描边），开启是实心紫圆
  - 尺寸 15px，比原来的 18px 更小巧
  - 用 `appearance: none` + `border-radius: 50%` 自己画，不再依赖 `accent-color`
  - 键盘聚焦时加一圈光晕，鼠标点击不显示
- **面板滚动条美化**：从浏览器默认的白底带箭头，改成 6px 半透明圆角胶囊
  - 只用 `::-webkit-scrollbar` 系列，不写 `scrollbar-width` / `scrollbar-color`——Chrome 121+ 一旦看到标准属性就会忽略 webkit 伪元素

### 变更
- 面板副标题文案改为自定义内容
- 三张角色图（悬浮按钮 / 背景水印 / 头像）统一通过 `web_accessible_resources` 放行

### 测试
- `test/validate.cjs`：22 → 31 项（新增面板浅色与角色位置、输入框透明、圆形开关、面板头像、下拉浮层等检查）
- `tools/test-panel.cjs`：7 → 11 项（新增下拉展开、点选生效、自动收起、不误关面板）
- `test/background.test.cjs`：35 项保持通过

## [1.6.7] - 2026-12-02

### 新增
- **悬浮按钮可拖动，默认在页面右上角**
  - 鼠标按住「译」圆钮即可拖到任意位置
  - **新增「拖动后吸附到边缘」开关**：默认开启，松手自动贴到最近的左/右边缘；关掉后停在松手的位置
  - 拖动结束后位置写入 `storage.sync`（同时写 `local` 与 `sessionStorage` 兜底），刷新页面、切换标签页都会保持；在别的标签页拖动，本页也会跟着动
  - 窗口缩小或改变尺寸时自动把按钮拉回可视区内
  - 拖过 3px 才算拖动，松手后的那次 `click` 会被抑制，不会误开面板
  - 单击仍是打开设置面板；`Shift`+点击 / 右键仍是快速开关自动翻译
  - 页内设置面板改为跟随按钮定位（按钮下方，放不下就翻到上方）
- **页内设置面板不再折叠**：「更多设置」里的内容全部并入面板，打开就能看到
  - 「设置」：自动翻译、目标语言、翻译源、显示悬浮按钮、拖动后吸附到边缘、跳过目标语言、频道列表翻译
  - 「划词与发送」：选中显示按钮、选中即翻译、发送前翻译、发送目标语言、译文附带原文
  - 「网络与接口」：Google 镜像地址
  - 「大模型（OpenAI 兼容）」：Base URL / API Key / 模型名
  - 「其它翻译源」：腾讯混元、DeepL、有道、LibreTranslate
  - 底部操作：翻译当前页、测试翻译源、清除缓存
  - **新增「复制诊断信息」**：一键把当前页面的消息状态、翻译源、失败原因打包成 JSON 复制到剪贴板（剪贴板被禁用时自动退回 `execCommand`）
  - **新增「检查更新」**：直接查 GitHub 最新版本；有新版本时按钮变成「前往下载」，点一下打开下载页；商店版则提示由商店负责
  - **新增版本号页脚**：显示当前 `vX.Y.Z`，并注明是「自托管版」还是「商店版」
- **悬浮按钮换成自定义图标**：原来是一个蓝底「译」字圆钮，现在换成 `icons/fab.png` 的角色图（透明 PNG 叠在浅色圆盘上，深色页面也看得清）
  - 尺寸 38px → 50px，更好认也更好点
  - 关闭状态：圆盘变灰 + 角色去色；失败状态：红色描边光晕
  - 图片通过 `web_accessible_resources` 放行，只对 Discord / Telegram / Fluxer 生效
- **面板改成白底**：设置面板不再跟随页面深浅色，固定用浅色主题
  - 白底 + 深色文字 + 浅灰描边，在深色 Discord 上反而更清爽
  - 同时设 `color-scheme: light`，否则复选框会继承页面的深色渲染，未选中时变成黑块
  - 角色水印改到面板中部（`top: 50%` + `translate` 居中），不再贴着底边被裁掉；上下都做渐隐
- **面板下拉框改成自定义浮层**：原生 `<select>` 的展开列表由系统绘制，圆角和透明都改不了
  - 换成按钮 + 浮层实现：14px 圆角、半透明白底（86%）+ `backdrop-filter` 毛玻璃，能透出角色图
  - 选项悬停/选中用淡紫底，选中项加粗
  - 浮层挂在 `body` 上并按按钮位置定位，自动夹回可视区、下方放不下就往上翻
  - 面板滚动、窗口缩放、点击外部都会自动收起；面板重建前也会先关掉，避免浮层残留
  - 关闭状态的下拉按钮仍是透明底 + 圆角，和输入框一致
- **面板左上角头像换成角色图**：原来是紫底「译」字方块，现在换成 `icons/panel-logo.png` 的圆形头像
  - 尺寸 30px → 32px，圆形裁切，加一圈极淡的描边避免和白色面板糊在一起
  - 同样用 `chrome.runtime.getURL()` 注入绝对地址
- **面板开关改成圆形**：原来是原生方块复选框
  - 未开启：空心圆（2px 灰色描边，透明底）
  - 开启：实心紫圆（`#5865f2`）
  - 用 `appearance: none` + `border-radius: 50%` 自己画，不再依赖 `accent-color`（那个只能出方块）
  - 键盘聚焦时加一圈光晕，鼠标点击不显示
- **面板输入框改成透明**：Base URL / API Key / 模型名等输入框与下拉框不再是不透明浅灰底，可以透出角色水印
  - 聚焦时给一层半透明白底（72%），避免光标和文字混进背景
  - 下拉展开的选项列表仍用不透明白底，否则会和页面内容叠在一起看不清
- **面板滚动条美化**：原来是浏览器默认的白色带上下箭头的滚动条，在深色面板里非常出戏
  - 改成 6px 宽、半透明圆角胶囊（`rgba(255,255,255,.24)`），悬停/拖动时逐级提亮
  - 去掉上下箭头按钮与轨道底色，只留一条细线
  - 浅色主题用 `rgba(0,0,0,.26)`
  - 只用 `::-webkit-scrollbar` 系列，不写 `scrollbar-width` / `scrollbar-color`——Chrome 121+ 一旦看到标准属性就会忽略 webkit 伪元素
- **面板加了角色背景**：`icons/panel-bg.png` 作为水印放在设置面板中部
  - 透明度 22%，上下都做渐隐遮罩，不影响设置项阅读
  - 底部 104px 加一层渐变遮罩，让操作按钮与版本号落在干净底色上
  - 同样用 `chrome.runtime.getURL()` 注入绝对地址（相对路径在注入的 CSS 里会 404）
- 更新提示条与内置翻译包提示从 `bottom: 84px` 调到 `bottom: 20px`（原来是为了避开右下角的按钮，现在按钮在右上角了）

### 修复
- **悬浮按钮只显示白圆盘、看不到角色图**
  - 原因：内容脚本注入的 CSS 里，相对路径 `url('../icons/fab.png')` 会按**页面地址**解析（变成 `https://discord.com/icons/fab.png`），不是按扩展地址解析，所以图片 404
  - 改为由 JS 用 `chrome.runtime.getURL()` 算出 `chrome-extension://` 绝对地址，通过 CSS 自定义属性 `--dxt-fab-icon` 传给样式
  - 新增 e2e 断言：在真实 discord.com 页面上检查 `::after` 的 `background-image` 是扩展地址且 `fetch` 返回 200
- 悬浮按钮的 `left: auto` 在 Chrome 里会被当成 `0`，导致固定到右上角会跑到左上角；改用纯 `right` + `top` 定位
- **自动更新装不上 / 跑了不生效**（三处独立原因）
  - `install-autoupdate.ps1` 写启动文件夹被拒绝时直接抛 `UnauthorizedAccessException`，`.bat` 只 `pause` 就退出，看起来「一闪而过」。现在改为启动项 + 计划任务双保险，任一成功即成功，两个都失败才报错并给出管理员运行指引
  - `Find-ExtensionDir` 会把 `-ExtDir` 传入的路径先做 `manifest.json` 校验，不合格就**静默丢弃**，然后报「找不到扩展目录」。现在显式路径优先，不合格只警告
  - `Write-Log` 受 `$ErrorActionPreference = 'Stop'` 影响，日志写不进去会让整个脚本中断。现在日志失败只警告一次
  - 补 `TLS 1.2` 强制（老版 PowerShell 5.1 握手 GitHub 会失败）、`UseBasicParsing`（不依赖 IE 引擎）
  - 复制后校验 `manifest.version`，对不上就回滚 manifest，不会留半个坏包
  - 本地版本高于线上时不再降级
  - `install-autoupdate.bat` 现在会返回并显示真实退出码
- CI 在「逐文件提交」过程中不再因为中间提交缺少新测试文件而报红

### 测试
- `test/validate.cjs`：22 → 31 项（悬浮按钮定位、拖动、吸附开关、位置持久化、面板跟随、面板全展开、自定义图标、面板角色背景、滚动条样式、面板浅色与角色位置、输入框透明、圆形开关、面板头像、四处版本号一致）
- 新增 `tools/test-panel.cjs`：真实点击面板按钮，验证版本号、复制诊断、检查更新 —— **7/7** 通过
- `tools/test-fab-drag.cjs`：CDP 模拟真实鼠标拖动 —— **8/8** 通过（含「关闭吸附后不贴边」）
- `tools/test-autoupdate.cjs`：真下载 GitHub 上的 zip、真覆盖到临时扩展目录 —— **8/8** 通过

## [1.6.6] - 2026-12-02

### 新增
- **页内设置面板**：点右下角「译」按钮直接弹出设置面板，不用再跳到扩展的设置页
  - 「设置」区：自动翻译开关、目标语言、翻译源、显示悬浮按钮、跳过目标语言、频道列表翻译
  - 「更多设置」区（可折叠）：划词翻译开关、发送前翻译与目标语言、译文附带原文、Google 镜像地址、大模型（Base URL / API Key / 模型名）、腾讯混元、DeepL、有道、LibreTranslate
  - 底部操作：翻译当前页、测试翻译源、清除缓存
  - 所有改动直接写入 `chrome.storage.sync`，与设置页共用同一份数据，**改完立即生效**，内容脚本会自己重译
  - 跟随页面深浅色主题；按 `Esc` 或点击面板外部收起
- **快速开关保留**：按住 `Shift` 点击悬浮按钮、或在按钮上右键，仍然是原来的「一键开关自动翻译」
- **Microsoft Edge 加载项商店上架准备**
  - `tools/pack-store.cjs`：产出纯运行时的商店包 `dist-store/discord-translator-store-<ver>.zip`
    - 只打 `manifest.json`、`background/`、`content/`、`popup/`、`options/`、`shared/`、`icons/`，不带测试、脚本、文档
    - 自动移除 `downloads` 权限与 GitHub 域名（商店版用不到）
    - 自检 MV3、无 `eval` / `new Function` / 远程脚本，任一不通过直接失败
    - `--store-url` 可回填商店详情页地址
  - `shared/build.js`：新增构建标记，`store=true` 时关闭扩展内的自更新链路
    - 内容脚本不再排期检查更新
    - `checkUpdate` 直接返回 `{ ok: false, store: true }`，不请求 GitHub
    - 弹窗不显示「下载更新包」卡片，点「检查更新」改为提示由商店负责
  - `tools/make-store-assets.py`：生成 300×300 徽标、440×280 与 1400×560 促销磁贴
  - `tools/gen-store-shots.cjs`：用真实 Edge 渲染 1280×800 商店截图（Discord / Telegram / Fluxer / 面板 / 设置页）
  - `tools/shot-panel.cjs`：单独渲染页内面板截图（深色 / 浅色）
  - `docs/privacy.html`：可直接发布的隐私政策页（GitHub Pages 可用）
  - `store/listing-zh.md` / `store/listing-en.md`：Partner Center 表单文案，逐字段可复制
  - `SUBMIT-EDGE.md`：从注册开发者账号到提交审核的操作手册
- `test/store-e2e.mjs`：把打好的商店包装进 Edge 跑一遍，验证 `store=true` 生效、不访问 GitHub、无 `downloads` 权限

### 变更
- 悬浮按钮的提示文案改为「点击打开设置（Shift+点击快速关闭）」
- `shared/build.js` 作为内容脚本的第一个文件加载，弹窗与设置页也先引入它
- 内容脚本新增依赖 `shared/langs.js`（面板的下拉框需要语言与翻译源列表）
- 划词翻译的选区处理会忽略面板内部的鼠标事件，在面板里选文字不会触发划词翻译
- CI 增加「商店包可构建」一步

### 测试
- `test/validate.cjs`：17 → 22 项（构建标记、商店版隔离、打包脚本、素材尺寸、页内面板）
- `test/background.test.cjs`：33 → 35 项（商店版跳过更新、自托管版仍正常检查）

## [1.6.5] - 2026-12-01

### 修复
- **Telegram 译文里混入发送者名字**：频道/群组消息会把作者名渲染在气泡内部，导致译文出现 `Omokey VIStream will be...`。现在抽取正文时会先移除作者节点，再按「正文是否以作者名开头」做一次文本剥离

## [1.6.4] - 2026-12-01

### 新增
- **全自动更新**：运行一次 `install-autoupdate.bat` 后，每次开机自动检查 GitHub 新版本并**直接覆盖扩展文件**，只需在扩展页点「重新加载」
  - 使用启动文件夹快捷方式（无需管理员权限）
  - GitHub API 被限流时自动回退到 releases 页面解析
  - 覆盖前备份 manifest，失败自动还原
  - 更新完成弹出系统通知，日志在 `%LOCALAPPDATA%\dxt-updater\update.log`
  - 卸载：`install-autoupdate.bat --remove`

## [1.6.3] - 2026-12-01

### 修复
- **Fluxer 频道译文覆盖原文**：频道行是横向 flex，译文插入后会挤掉原文。现在容器显式 `display:flex; flex-direction:column`，原文在上、译文在下
- **Fluxer 译文被当作频道名再翻一次**：扫描时排除自家译文节点
- **Fluxer 目录复制嵌套**：自动更新脚本按内容复制，避免 `content/content/` 嵌套

## [1.6.2] - 2026-12-01

### 新增
- **频道列表翻译**（Discord + Fluxer）：在设置里开启后，频道名下方显示译文
- Fluxer 频道翻译支持前缀匹配与结构兜底；侧边栏登录后才渲染时每 2 秒轮询补译

### 修复
- 频道译文强制换行（`flex: 0 0 100%` + 宿主 `flex-wrap: wrap`），不再挤在同一行
- 频道名多层嵌套导致译文重复：只取最内层名字节点，追加前检查是否已有译文
- 分类标题（Essential / Important 等）不再被翻译
- **Fluxer 频道译文覆盖原文**：频道行是横向 flex，译文插入后会挤掉原文。现在把容器显式设为 `display:flex; flex-direction:column`，原文在上、译文在下
- **Fluxer 译文被当作频道名再翻一次**：扫描时排除自家译文节点，避免 `general → 一般 → 一般` 这种重复
- Fluxer 诊断新增 `counts.channels`、`channels`、`channelNodes`

## [1.6.1] - 2026-12-01

### 新增
- **自动检查更新**：打开弹窗或聊天页面时静默检查 GitHub Release（缓存 6 小时）
- 发现新版本弹出提示卡片，显示版本号与**更新内容**，可「前往下载」或「稍后提醒」（同一版本当天不再打扰）
- 弹窗底部新增「检查更新」手动入口
- API 被限流时自动回退到 releases 页面解析

### 修复
- **译文看不清（对比度太低）**：译文块不再整体降透明度，底色加深、文字颜色改为明确值，左侧强调条加粗
- 自动识别页面主题：深色主题用浅色字，浅色主题用深色字；正文、引用、卡片三种译文都会跟随
- 新增浅色主题模拟页与对比度校验

## [1.6.0] - 2026-11-29

### 新增
- **Fluxer 支持**（`fluxer.app` / `fluxer.com`）：消息正文、引用消息、划词翻译、发送前翻译与诊断信息
- 引用兼容两种结构：`replied-text-content` 与 `replied-text-preview` 按钮变体

### 修复
- Fluxer 同一条消息出现两段译文 / 作者名被翻译：按消息行去重，只取一个正文节点；处理包装层时剔除作者行，并按 `data-flx-author-name` 兜底剥离
- Fluxer 弹窗与「复制诊断信息」不可用：补齐 `host_permissions`（此前读不到标签页地址）
- 诊断新增 `transN`、`counts.blocksInContents`、`counts.quotes`、`quotes` 等字段

## [1.5.0] - 2026-11-27

### 新增
- **发送前翻译（输入框）**：在 Discord / Telegram 聊天框输入母语，按回车发送前自动翻译成设定语言；支持 `en: 你好` 前缀临时指定目标语言，可选「附带原文」
- 弹窗新增「发送前翻译」开关与「发送目标语言」
- 下载内置翻译语言包时同时下载反向语言包（en→zh 与 zh→en）

### 修复
- 发送前翻译写入编辑器：只使用模拟 `paste` 事件并等待选区同步，确保 Slate 内部模型真正更新（否则会出现「显示译文、发出原文」或输入框卡死）
- 输入法选词回车不再被误判为发送
- 写入失败时取消发送并提示，不再发送「原文 + 译文」混合内容
- 内置翻译源无法处理发送目标语言时自动回退到网络源

### 说明
- 已在 Slate 官方示例验证：`execCommand` 只改 DOM、不改模型，会导致发送错乱甚至崩溃

## [1.4.10] - 2026-11-27

### 新增
- **腾讯混元翻译源**：接入混元 OpenAI 兼容接口 `https://api.hunyuan.cloud.tencent.com/v1`，只需一个 API Key；默认模型 `hunyuan-lite`（免费），可改为 `hunyuan-turbos-latest` 提升质量
- 填写混元 Key 后自动加入「自动」切换，作为国内直连的兜底源

### 说明
- `hunyuan.ai.tencentcloudapi.com` 是腾讯云 TC3 签名接口（需 SecretId/SecretKey）；本次接入的是同一服务的 OpenAI 兼容入口（一个 API Key 即可）

## [1.4.9] - 2026-11-27

### 修复
- **Bing 翻译恢复可用**：旧的 `edge.microsoft.com/translate/auth` 鉴权接口已 404，改用 `cn.bing.com` 网页版 translator 接口（免 Key、国内可直连）；自动跟随重定向域名，401/空响应时轮换节点并重试
- **Google 增加 `tk` 令牌**：优先 `client=webapp` + `tk`（经典 TKK 算法），失败自动回退 `gtx`；网络层错误不再多试一轮

### 新增
- **Google 镜像地址**：设置里可填反向代理地址（Cloudflare Worker 等），用于官方接口被验证码拦截的网络；保存时自动申请该域名权限

### 优化
- 端到端测试新增 `E2E_HEADFUL=1` 开关（无头浏览器会被 Bing 风控返回 401）

### 说明
- Google 官方接口在部分出口 IP 会被跳验证码页，属 IP 级风控；`tk` 可提高普通网络成功率，但无法绕过封锁
- 腾讯免费接口在部分网络不可达，新接口需要验证码，属服务端限制

## [1.4.8] - 2026-11-27

### 新增
- **浏览器内置翻译（端侧、离线、免 Key）**：基于 Chrome/Edge 138+ 的 Translator API，语言包下载一次后完全离线可用，不走任何网络
- 自动模式会优先使用已就绪的内置翻译；网络源全部失效时，页面会弹出「下载内置翻译包」一键兜底入口
- 新增内置翻译模拟页（可用 / 需下载两条链路）

### 优化
- 失败提示更短，并直接提供离线翻译入口，不再只显示一长串错误
- 内置翻译下载完成后自动清除失败退避与缓存，消息立即重译

## [1.4.7] - 2026-11-25

### 新增
- 支持 **Telegram 网页版**（web.telegram.org/k 与 /a）：自动翻译消息正文与媒体说明
- 弹窗同时识别 Discord / Telegram 标签页

### 修复
- Telegram 译文混入时间、播放量、反应数、时长角标等界面元素；纯媒体消息（no-text）不再送翻
- Telegram A 正文根节点带 `has-reactions` 时被误判为噪音而整条跳过（本次发布前最重要的修复）
- Telegram 重渲染移除译文后（state 仍为 done）自动补译，消息被编辑会自动重译
- 浅色主题下译文颜色过淡：译文块改为继承宿主文字颜色，Discord / Telegram 深浅主题都适配
- 熔断后翻译卡死：可用源被熔断、其余源（Google 被墙 / MyMemory 429）持续失败时，现在会每 10 秒轮换探测一个熔断源；只剩 0~1 个健康源时每条消息都会带一个熔断源一起试
- 腾讯翻译：降低请求频率、`系统繁忙/请求频繁` 自动重试一次、超时不再重试
- MyMemory 限速到 1.5 秒一次，避免批量翻译自己打出 429
- 免费源超时统一压到 5~6 秒，加快回退
- 已编辑消息时间戳不再混入正文；翻译源原样返回时自动换源
- 链接预览 / 机器人卡片（embed）标题与描述翻译

## [1.4.6] - 2026-11-24

### 新增
- 支持翻译链接预览 / 机器人卡片（embed）里的标题与描述，译文显示在卡片下方

### 修复
- embed 作者名/页脚不再参与翻译，避免把站点名和日期送去翻译

## [1.4.5] - 2026-11-24

### 修复
- 已编辑消息：排除「(已编辑)」标记及其附带的编辑时间戳，避免「Good 2026年11月24日…」这类文本被整段送去翻译后原样返回
- 翻译源原样返回（如 `thank u` → `thank u`）时不再直接放弃，改为继续尝试下一个翻译源

## [1.4.4] - 2026-11-24

### 改进
- 诊断信息改为自动收集所有「未翻译」消息，包含文本预览、跳过原因，便于定位个例

## [1.4.3] - 2026-11-24

### 新增
- 弹窗「复制诊断信息」按钮，一键导出当前页面状态用于排查

### 修复
- 调整文本抽取与中文判定，减少「(已编辑)」导致的误跳过

## [1.4.2] - 2026-11-24

### 修复
- 更稳健地剔除「(已编辑)」标记
- 中文判定阈值放宽到 80%，避免短外语消息被误判为中文

## [1.4.1] - 2026-11-24

### 修复
- 「(已编辑)」消息不翻译的问题

## [1.4.0] - 2026-11-24

### 新增
- 引用消息正文（回复里被引用的内容）单独翻译
- 新增翻译源：DeepL、有道智云、LibreTranslate
- 已配置的付费/自建源自动加入「自动」切换队列

### 修复
- 回复消息只翻译引用、不翻译回复正文的问题（改为逐内容节点处理）
- 修复 CSS 编码错误导致扩展无法加载的问题

## [1.3.0] - 2026-11-24

### 新增
- 划词翻译：选中消息文字后点「译」按钮翻译，支持复制、Esc 关闭
- 设置项：选中后立即翻译

### 修复
- 按语种能力选择翻译源（腾讯不支持俄语等不再白试）
- 「自动」模式支持大模型兜底

## [1.2.0] - 2026-11-24

### 修复
- 熔断误伤：语种不支持不再熔断整个源
- 全部熔断时自动恢复
- 成功一次即解除全页失败锁定
- 手动触发/切回标签页会重试失败消息

## [1.1.0] - 2026-11-24

### 新增
- 翻译源熔断、令牌桶限速、可见消息优先、失败退避重试

## [1.0.0] - 2026-11-24

### 新增
- 首个版本：Discord 网页版消息自动翻译
- 翻译源：Google、腾讯翻译君、Bing、MyMemory、大模型
- 弹窗、设置页、悬浮开关、缓存
