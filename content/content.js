/* Discord 外语翻译器 — 内容脚本
 *
 * 在 Discord 网页版里发现消息、判断语言、把译文以「译」块追加到消息下方。
 * 适配点：
 *  - Discord 的 className 是哈希过的，因此选择器只用稳定的 id 前缀：
 *      li[id^="chat-messages-"]  消息行
 *      [id^="message-content-"]  消息正文
 *  - 虚拟列表会卸载/重建消息节点：用 text 级缓存避免重复请求
 *  - 新消息、编辑、频道切换：MutationObserver + 低频兜底扫描
 */
(() => {
  'use strict';
  if (window.__DXT_CONTENT__) return;
  window.__DXT_CONTENT__ = true;

  const MSG_SEL = '[id^="chat-messages-"]';
  const CONTENT_SEL = '[id^="message-content-"]';
  const QUOTE_SEL = '[id^="message-reply-context-"]';
  // 链接预览 / 机器人卡片
  const EMBED_SEL = '[class*="embedWrapper"], [class*="embedFull"], [class*="embedCard"]';
  // 频道列表（左侧栏）：Discord 用稳定的 data-list-item-id，类名是构建哈希不可用
  const CHANNEL_ITEM_SEL = '[data-list-item-id^="channels___"]';
  const CHANNEL_NAME_SEL = '[class*="name_"], [class*="channelName"]';
  // 语音频道的成员列表：成员名不是频道名，不能拿去翻译
  const DISCORD_VOICE_MEMBER =
    '[class*="voiceUser"], [class*="voice-users"], [class*="voiceMember"], [class*="member_"]';
  const CHANNEL_TRANS_CLS = 'dxt-channel-trans';
  const TRANS_CLS = 'dxt-trans';
  const QUOTE_TRANS_CLS = 'dxt-quote-trans';
  const EMBED_TRANS_CLS = 'dxt-embed-trans';

  // Telegram Web：K（web.telegram.org/k）与 A（web.telegram.org/a）
  const TG_K_ROW = '.bubble[data-mid]:not(.is-date)';
  const TG_A_ROW = '[data-message-id]';
  // Fluxer（fluxer.app / fluxer.com）：React + data-flx 标记
  const FLUXER_ROW = '[data-flx-message-id]';
  const FLUXER_CONTENT =
    '[data-flx="channel.user-message.render-message-content.div"], [data-flx="channel.user-message.div"]';
  const FLUXER_QUOTE =
    '[data-flx="channel.reply-preview.replied-text-content"], [data-flx^="channel.reply-preview.replied-text-preview"]';
  // Fluxer 左侧频道列表（真实构建可能给 data-flx 加后缀，用前缀匹配更稳）
  const FLUXER_CHANNEL_LABEL = '[data-flx^="app.channel-item.channel-item-core.channel-item-label"]';
  const FLUXER_CHANNEL_CORE = '[data-flx^="app.channel-item.channel-item-core.channel-item-core"]';
  // 兜底：data-flx 完全不存在时，按结构找侧边栏里的频道名
  const FLUXER_SIDEBAR = '[data-flx^="app.channel-list-content.channel-list-scroller"]';
  // 语音频道里的「参与者」不是频道名。以前兜底扫描会把参与者名字当成频道名翻译，
  // 结果用户名被翻掉。真实命名（线上诊断）：app.voice-participant-item.*、
  // app.channel-list-content.voice-group-body（参与者都在 body 里，频道名在 head 里）。
  const FLUXER_VOICE_PARTICIPANT =
    '[data-flx*="voice-participant"], [data-flx*="voice-group-body"]';
  // Fluxer 论坛 / 帖子列表：卡片式布局（标题 + 摘要 + 作者 + 时间），
  // 不是 [data-flx-message-id] 消息行，所以需要单独处理。
  // 真实构建的命名无法离线验证，这里先按 data-flx 里含 post / thread / topic 找卡片，
  // 找不到再用结构兜底（见 fluxerPostTargets）。
  // 真实命名（来自线上诊断的 flxTags）：
  //   forum.forum-post-card.card / card-body / card-main / card-text / card-header
  //   forum.forum-post-card.card-title   帖子标题
  //   forum.forum-post-card.card-preview 作者 + 摘要（含作者名，不能整段翻）
  //   forum.forum-post-card.preview-text 纯摘要正文
  //   forum.forum-post-card.card-author  作者名
  //   forum.forum-post-card.card-footer  消息数 / 时间
  // 注意不能只写 *="thread"：外层 split view 是 threads.thread-split-view.split，
  // 会把所有卡片都当成「嵌套」而全部跳过。
  const FLUXER_POST_CARD =
    '[data-flx*="post-card"], [data-flx*="forum-post"], [data-flx*="thread-item"], [data-flx*="topic-item"]';
  const FLUXER_POST_TITLE = '[data-flx*="card-title"], [data-flx*="post-title"], [data-flx*="card-heading"]';
  // 纯正文优先；card-preview 是「作者 + 正文」，只在没有 preview-text 时兜底使用
  const FLUXER_POST_BODY = '[data-flx*="preview-text"], [data-flx*="post-preview-text"]';
  const FLUXER_POST_PREVIEW = '[data-flx*="card-preview"], [data-flx*="post-preview"]';
  // 结构兜底时排除这些：作者名、计数、时间、按钮、图标
  const FLUXER_POST_SKIP =
    '[data-flx*="author"], [data-flx*="username"], [data-flx*="footer"], [data-flx*="timestamp"], time, button, a, svg, img';
  // Twitch 直播弹幕：React + data-a-target 标记。
  // 一条弹幕的正文会被拆成多个 span（表情图把文本切开），要按行收集后合并再翻。
  const TWITCH_ROW = '[data-a-target="chat-line-message"]';
  const TWITCH_TEXT =
    '[data-a-target="chat-message-text"], [data-a-target="chat-line-message-body"] .text-fragment, .text-fragment';
  const TWITCH_USER = '[data-a-target="chat-message-username"], .chat-author__display-name';
  const TWITCH_SKIP = '[data-a-target="chat-badge"], .chat-badge, button, a, img, time';

  // YouTube 直播聊天：Web Components（自定义标签）+ 固定 id。
  // 注意聊天经常在 iframe 里（youtube.com/live_chat），manifest 需要 all_frames。
  const YOUTUBE_ROW =
    'yt-live-chat-text-message-renderer, yt-live-chat-paid-message-renderer, yt-live-chat-paid-sticker-renderer, yt-live-chat-membership-item-renderer';
  const YOUTUBE_TEXT = '#message';
  const YOUTUBE_SKIP =
    '#author-name, #author-photo, #timestamp, #chat-badges, #menu, #menu-button, yt-img-shadow, img.emoji, button';

  // 是否运行在子框架里。YouTube 的聊天在 iframe 中（manifest 开了 all_frames），
  // 那个框架里只需要翻译，不需要再长出一个悬浮按钮。
  const IN_FRAME = (() => {
    try {
      return window.top !== window.self;
    } catch {
      return true; // 跨域访问 top 抛错，也按子框架处理
    }
  })();

  // 下面这批选择器（MSG_SEL / CONTENT_SEL / QUOTE_SEL / EMBED_SEL）全是 Discord 的
  // id 命名。YouTube / Twitch 上它们永远匹配不到，但每个 DOM 变更批次都会白跑一遍
  // querySelectorAll + matches，实测占了观察器回调里大半的选择器调用。
  const SITE = (() => {
    const meta = document.querySelector('meta[name="dxt-site"]');
    if (meta && meta.content) return meta.content;
    const h = location.hostname;
    if (h.endsWith('discord.com')) return 'discord';
    if (h === 'web.telegram.org' || h.endsWith('.telegram.org')) {
      return location.pathname.startsWith('/a/') ? 'telegram-a' : 'telegram-k';
    }
    if (h === 'fluxer.app' || h.endsWith('.fluxer.app') || h === 'fluxer.com' || h.endsWith('.fluxer.com')) {
      return 'fluxer';
    }
    if (h === 'twitch.tv' || h.endsWith('.twitch.tv')) return 'twitch';
    if (h === 'youtube.com' || h.endsWith('.youtube.com')) return 'youtube';
    return 'other';
  })();

  // 设置默认值来自 shared/settings.js（全项目唯一来源，别在这里再抄一份）
  const DEFAULTS = { ...(window.DXT_DEFAULTS || {}) };

  let settings = { ...DEFAULTS };
  let alive = true;
  let generation = 0; // 设置变更后作废在途请求

  const stats = { translated: 0, failed: 0 };
  const cache = new Map(); // key -> { ok, text, lang, at }
  const inflight = new Map();
  const sources = new WeakMap(); // 译文节点 -> 原文
  const staleTimers = new Map();
  const pendingProcess = new Set();
  let processTimer = null;
  let consecutiveFailures = 0;
  let lastWarnAt = 0;
  let lastLangWarnAt = 0;
  let fab = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------------- 文本抽取 ---------------- */

  function extractText(root) {
    const collect = (skipUiNoise) => {
      let out = '';
      const walk = (node) => {
        if (node.nodeType === 3) {
          out += node.nodeValue;
          return;
        }
        if (node.nodeType !== 1) return;
        const el = node;
        const cls = el.getAttribute && el.getAttribute('class');
        // 自家译文节点一律不参与取文本。
        // 注意 'dxt-quote-trans' / 'dxt-embed-trans' 里并不包含子串 'dxt-trans'，
        // 只判断 TRANS_CLS 会漏掉它们 —— 引用区就会把我们的译文当成原文再翻一次。
        if (cls && (cls.indexOf(TRANS_CLS) !== -1 ||
                    cls.indexOf(QUOTE_TRANS_CLS) !== -1 ||
                    cls.indexOf(EMBED_TRANS_CLS) !== -1)) return;
        if (cls && /spoiler/i.test(cls)) return; // 剧透内容不翻译，避免剧透外泄
        // 「(已编辑)」标记常带隐藏的编辑时间（如 2026年11月24日…）：
        // 这些都不是消息内容，剔除，否则短消息会被误判/翻译成原样
        if (skipUiNoise && cls && /edited|timestamp|tooltip/i.test(cls)) return;
        // embed 的作者名/页脚通常是站点名或日期，翻译没有意义
        if (cls && /embedAuthor|embedFooter|embedProvider/i.test(cls)) return;
        // Fluxer 用 data-flx 标记「已编辑」「时间戳」「剧透」，这些不参与翻译
        const flx = el.getAttribute && el.getAttribute('data-flx');
        if (flx && /edited|timestamp|tooltip|spoiler/i.test(flx)) return;
        // Telegram 的界面噪音：时间、播放量、反应、时长角标、转发/签名等
        // 注意：必须精确到具体类名，不能用裸 reaction/badge/duration，
        // 否则会把正文根节点上的 has-reactions / has-replies 一起误杀
        if (
          el !== root &&
          cls &&
          /message-time|message-views|message-replies|message-pinned|message-signature|message-imported|message-price|message-effect-icon|message-reaction|message-action-buttons|ReactionStaticEmoji|quick-reaction|message-select-control|message-media-duration|message-duration/i.test(
            cls
          )
        ) {
          return;
        }
        // Telegram 频道/群组消息会把「发送者名字」渲染在气泡内部，
        // 不能把它翻进译文。这里按结构排除：位于正文之前、带粗体样式的作者节点。
        if (isTelegram() && el !== root) {
          if (cls && /(?:^|\s)(?:time|MessageMeta|message-meta)(?:\s|$)/.test(cls)) return;
          const authorish = el.getAttribute && el.getAttribute('data-author');
          if (authorish) return;
          // 常见类名（不同版本可能不同，做宽松匹配）
          if (cls && /sender|author|peer-title|channel-name|user-name|full-name|message-author/i.test(cls)) {
            return;
          }
        }
        const tag = el.tagName;
        if ((tag === 'IMG' || tag === 'CANVAS') && isTelegram()) {
          // Telegram 的表情/贴纸/预览图：alt 里是表情名或文件信息，不适合翻译
          return;
        }
        if (tag === 'IMG') {
          const alt = el.getAttribute('alt') || '';
          if (alt && !/^:[^:]+:$/.test(alt)) out += ' ' + alt + ' ';
          return;
        }
        if (tag === 'BR') {
          out += '\n';
          return;
        }
        if (tag === 'PRE') {
          out += '\n```\n' + el.textContent + '\n```\n';
          return;
        }
        if (tag === 'CODE') {
          out += '`' + el.textContent + '`';
          return;
        }
        for (let i = 0; i < el.childNodes.length; i++) walk(el.childNodes[i]);
      };
      walk(root);
      return out;
    };

    const clean = (raw) =>
      raw
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        // 兜底：结构不可预测时，仍去掉 (已编辑)/(edited) 字样
        .replace(/[（(]\s*(已编辑|edited)\s*[）)]/gi, ' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    let text = clean(collect(true));
    // 如果标记恰好包住了整段正文，剔除后为空，退回不剔除的模式
    if (!text) text = clean(collect(false));
    return text;
  }

  const URL_ONLY_RE = /^(https?:\/\/\S+|www\.\S+|discord\.gg\/\S+)$/i;

  function countLetters(t) {
    const m = t.match(/\p{L}/gu);
    return m ? m.length : 0;
  }

  function scriptCounts(text) {
    const c = { latin: 0, cjk: 0, kana: 0, hangul: 0, cyrillic: 0, arabic: 0, thai: 0, devanagari: 0, other: 0 };
    for (const ch of text) {
      const n = ch.codePointAt(0);
      if ((n >= 0x4e00 && n <= 0x9fff) || (n >= 0x3400 && n <= 0x4dbf)) c.cjk++;
      else if (n >= 0x3040 && n <= 0x30ff) c.kana++;
      else if (n >= 0xac00 && n <= 0xd7af) c.hangul++;
      else if (n >= 0x0400 && n <= 0x04ff) c.cyrillic++;
      else if (n >= 0x0600 && n <= 0x06ff) c.arabic++;
      else if (n >= 0x0e00 && n <= 0x0e7f) c.thai++;
      else if (n >= 0x0900 && n <= 0x097f) c.devanagari++;
      else if (/[A-Za-z\u00c0-\u024f]/.test(ch)) c.latin++;
      else c.other++;
    }
    return c;
  }

  const EN_STOPWORDS = new Set([
    'the', 'is', 'are', 'you', 'to', 'and', 'it', 'this', 'that', 'what', 'i', 'we', 'they',
    'not', 'for', 'with', 'have', 'do', 'be', 'on', 'in', 'my', 'your', 'of', 'a', 'an',
  ]);
  function englishScore(text) {
    let n = 0;
    for (const w of text.toLowerCase().split(/[^a-z']+/)) if (EN_STOPWORDS.has(w)) n++;
    return n;
  }

  function isSameLanguage(text) {
    const t = settings.target;
    const c = scriptCounts(text);
    const total = c.latin + c.cjk + c.kana + c.hangul + c.cyrillic + c.arabic + c.thai + c.devanagari + c.other;
    if (!total) return true;
    const r = (n) => n / total;
    if (t === 'zh-CN' || t === 'zh-TW') {
      if (c.kana > 0 && r(c.kana) > 0.12) return false; // 日文
      if (c.hangul > 0 && r(c.hangul) > 0.4) return false; // 韩文
      // 只有中文占绝对多数才跳过；中英混排、短外语消息仍然翻译
      return r(c.cjk) > 0.8;
    }
    if (t === 'ja') return c.kana > 0 && r(c.kana) > 0.03;
    if (t === 'ko') return c.hangul > 0 && r(c.hangul) > 0.3;
    if (t === 'ru' || t === 'uk') return c.cyrillic > 0 && r(c.cyrillic) > 0.4;
    if (t === 'ar') return c.arabic > 0 && r(c.arabic) > 0.4;
    if (t === 'th') return c.thai > 0 && r(c.thai) > 0.4;
    if (t === 'hi') return c.devanagari > 0 && r(c.devanagari) > 0.4;
    if (t === 'en') return c.latin > 0 && r(c.latin) > 0.6 && englishScore(text) >= 2;
    return false;
  }

  function normalize(t) {
    return t.replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function shouldTranslate(text) {
    if (!text || text.length < 2) return false;
    // 长消息不丢弃：后台会按句子边界切块翻译（上限与后台保持一致）
    if (text.length > MAX_TEXT_LEN) return false;
    if (countLetters(text) < 2) return false;
    if (URL_ONLY_RE.test(text)) return false;
    if (settings.skipSameLang !== false && isSameLanguage(text)) return false;
    return true;
  }

  /* ---------------- 翻译请求队列（攒批） ---------------- */

  // 可见区域的消息走优先队列，避免长频道要等到底部才轮到
  const QUEUE_HI = [];
  const QUEUE_LO = [];
  const FAIL_COOLDOWN_MS = 10000; // 首次失败 10 秒后重试，之后按 2 倍退避
  const MAX_TEXT_LEN = 8000; // 与后台一致：超过这个长度才放弃
  const REQUEST_TIMEOUT_MS = 20000;

  // 攒批参数：同一批里最多 BATCH_MAX 条，等 BATCH_WINDOW_MS 或满批就发。
  // 一次扫描通常是同步入队，所以在窗口内基本能凑满一批。
  const BATCH_WINDOW_MS = 90;
  const BATCH_MAX = 20;
  const BATCH_MAX_INFLIGHT = 2;
  const BATCH_TIMEOUT_MS = 50000; // 大模型批量请求后台超时为 45 秒
  let batchPending = [];
  let batchTimer = null;
  let batchInflight = 0;
  // 调试开关：storage.local 里设 dxt_no_batch=true 可退回逐条模式，
  // 用于性能对比（tools/bench-batch.cjs）和排查批量相关问题。
  let noBatch = false;
  const isNoBatch = () =>
    noBatch || (typeof window !== 'undefined' && window.__DXT_NO_BATCH__ === true);
  const batchLimit = () => (isNoBatch() ? 1 : BATCH_MAX);
  const batchWindow = () => (isNoBatch() ? 0 : BATCH_WINDOW_MS);
  // 逐条模式下并发回到改造前的 4，保证性能对比是公平的
  const inflightLimit = () => (isNoBatch() ? 4 : BATCH_MAX_INFLIGHT);

  function cacheKey(text, target) {
    // 译文与「用哪个源翻的」无关，所以 key 里不带 provider：
    // 切换翻译源后同一个句子仍能命中缓存，不用重新请求。
    return `${target || settings.target}|${text}`;
  }

  function nextJob() {
    if (QUEUE_HI.length) return QUEUE_HI.shift();
    if (QUEUE_LO.length) return QUEUE_LO.shift();
    return null;
  }

  function drainQueue(reason) {
    inflight.clear();
    for (const [key, hit] of cache) if (!hit.ok) cache.delete(key);
    while (QUEUE_HI.length) QUEUE_HI.shift().resolve({ ok: false, error: reason });
    while (QUEUE_LO.length) QUEUE_LO.shift().resolve({ ok: false, error: reason });
    clearTimeout(batchTimer);
    batchTimer = null;
    while (batchPending.length) batchPending.shift().resolve({ ok: false, error: reason });
  }

  /** 把队列里的任务搬进批次缓冲，并在窗口到期或满批时发出 */
  function pump() {
    // 逐条模式：一次填满剩余并发槽位，模拟改造前「4 路并发、每条一个请求」
    const limit = isNoBatch()
      ? Math.max(1, inflightLimit() - batchInflight - batchPending.length)
      : batchLimit();
    while (batchPending.length < limit) {
      const job = nextJob();
      if (!job) break;
      batchPending.push(job);
    }
    if (!batchPending.length) return;
    if (batchTimer) return;
    batchTimer = setTimeout(flushBatch, batchPending.length >= limit ? 0 : batchWindow());
  }

  function flushBatch() {
    clearTimeout(batchTimer);
    batchTimer = null;
    if (!batchPending.length) return;
    // 并发批次已满：等一个槽位空出来再发
    if (batchInflight >= inflightLimit()) {
      batchTimer = setTimeout(flushBatch, 40);
      return;
    }
    const jobs = batchPending;
    batchPending = [];
    batchInflight++;
    runBatch(jobs)
      .catch(() => {
        for (const j of jobs) j.resolve({ ok: false, error: '批量翻译异常' });
      })
      .finally(() => {
        batchInflight--;
        pump();
      });
  }

  /** 执行一批翻译：内置优先，其余按目标语言合并成一次网络请求 */
  async function runBatch(jobs) {
    const settled = new Set();
    const done = (job, res) => {
      if (settled.has(job)) return;
      settled.add(job);
      job.resolve(res);
    };
    try {
      // 逐条模式（仅调试/对比用）：并发发单条请求，模拟改造前的行为
      if (isNoBatch()) {
        await Promise.all(
          jobs.map(async (j) => {
            done(j, await requestViaBackground(j.text, j.target || settings.target));
          })
        );
        return;
      }

      let netJobs = jobs;

      // 1) 内置翻译是本地调用，逐条更快，不参与合并
      const useBuiltin = settings.provider === 'builtin' || (settings.provider === 'auto' && builtinSupported());
      if (useBuiltin) {
        netJobs = [];
        for (const j of jobs) {
          const r = await tryBuiltinOnly(j.text, j.target);
          if (r && r.ok) {
            done(j, r);
            continue;
          }
          // 固定用内置源、且不是「发送前翻译」的跨语言覆盖 → 直接报错，不偷偷走网络
          if (settings.provider === 'builtin' && (!j.target || j.target === settings.target)) {
            if (r && r.needsDownload) showBuiltinPrompt(r.pair);
            done(j, { ok: false, error: (r && r.error) || '内置翻译不可用' });
            continue;
          }
          netJobs.push(j);
        }
      }
      if (!netJobs.length) return;

      // 2) 按目标语言分组，同语言的合并成一次请求
      const groups = new Map();
      for (const j of netJobs) {
        const tgt = j.target || settings.target;
        if (!groups.has(tgt)) groups.set(tgt, []);
        groups.get(tgt).push(j);
      }

      for (const [tgt, list] of groups) {
        if (list.length === 1) {
          done(list[0], await requestViaBackground(list[0].text, tgt));
          continue;
        }
        const texts = list.map((j) => j.text);
        let res = null;
        try {
          res = await requestBatchViaBackground(texts, tgt);
        } catch {
          res = null;
        }
        if (res && res.ok && Array.isArray(res.results) && res.results.length === texts.length) {
          for (const [i, j] of list.entries()) {
            const item = res.results[i];
            done(j, item?.retrySingle ? await requestViaBackground(j.text, tgt) : item);
          }
        } else {
          // 批量不可用（切分失败/接口不支持）→ 逐条回退，保证结果正确
          for (const j of list) done(j, await requestViaBackground(j.text, tgt));
        }
      }
    } finally {
      for (const j of jobs) done(j, { ok: false, error: '翻译未完成' });
    }
  }

  /** 一次请求翻译多条（后台合并成 1~2 个 HTTP 请求） */
  function requestBatchViaBackground(texts, target) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        resolve(v);
      };
      const timer = setTimeout(() => finish({ ok: false, error: '批量翻译超时' }), BATCH_TIMEOUT_MS);
      try {
        chrome.runtime.sendMessage(
          {
            type: 'translate-batch',
            texts,
            provider: settings.provider,
            target: target || settings.target,
          },
          (res) => {
            clearTimeout(timer);
            if (chrome.runtime.lastError) {
              finish({ ok: false, error: chrome.runtime.lastError.message || '后台无响应' });
              return;
            }
            finish(res && typeof res === 'object' ? res : { ok: false, error: '后台无响应' });
          }
        );
      } catch (e) {
        clearTimeout(timer);
        finish({ ok: false, error: '扩展已更新，请刷新页面' });
      }
    });
  }

  /* ---------------- 可见性（IntersectionObserver） ---------------- */
  // 以前每条消息都调 getBoundingClientRect，批量扫描时会造成成百上千次同步布局计算。
  // 改用 IntersectionObserver 缓存结果，只有没观察过的元素才退回 rect 测量。

  const VIS_MARGIN = 300;
  let visObserver = null;
  const visCache = new WeakMap(); // el -> boolean

  function ensureVisObserver() {
    if (visObserver) return visObserver;
    if (typeof IntersectionObserver !== 'function') return null;
    try {
      visObserver = new IntersectionObserver(
        (entries) => {
          for (const en of entries) visCache.set(en.target, en.isIntersecting);
        },
        { root: null, rootMargin: `${VIS_MARGIN}px 0px`, threshold: 0 }
      );
    } catch {
      visObserver = null;
    }
    return visObserver;
  }

  function isVisible(el) {
    if (!el) return false;
    const cached = visCache.get(el);
    if (cached !== undefined) return cached;
    const ob = ensureVisObserver();
    if (ob) {
      try {
        ob.observe(el);
      } catch {
        /* ignore */
      }
    }
    try {
      const r = el.getBoundingClientRect();
      const h = window.innerHeight || 800;
      const v = r.bottom > -VIS_MARGIN && r.top < h + VIS_MARGIN;
      visCache.set(el, v);
      return v;
    } catch {
      return false;
    }
  }

  function requestViaBackground(text, target, providerOverride) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        resolve(v);
      };
      const timer = setTimeout(() => finish({ ok: false, error: '翻译超时' }), REQUEST_TIMEOUT_MS);
      try {
        chrome.runtime.sendMessage(
          {
            type: 'translate',
            text,
            provider: providerOverride || settings.provider,
            target: target || settings.target,
          },
          (res) => {
            clearTimeout(timer);
            if (chrome.runtime.lastError) {
              finish({ ok: false, error: chrome.runtime.lastError.message || '后台无响应' });
              return;
            }
            finish(res && typeof res === 'object' ? res : { ok: false, error: '后台无响应' });
          }
        );
      } catch (e) {
        clearTimeout(timer);
        finish({ ok: false, error: '扩展已更新，请刷新页面' });
      }
    });
  }

  /* ---------------- 浏览器内置翻译（端侧，免 Key、可离线） ---------------- */
  // Chrome/Edge 138+ 自带 Translator API；语言包下载需要一次用户手势，
  // 下载完成后完全离线可用，适合「所有网络翻译源都不可用」的场景。
  const BUILTIN_TRANSLATORS = new Map(); // `${src}>${tgt}` -> Promise<Translator>
  const BUILTIN_AVAIL = new Map(); // `${src}>${tgt}` -> { state, at }
  let builtinDetector = null;
  let lastBuiltinPair = null;

  function builtinSupported() {
    return typeof Translator !== 'undefined';
  }

  function builtinTargetLang(override) {
    const t = String(override || settings.target || 'zh-CN');
    if (t === 'zh-TW' || t === 'zh-Hant') return 'zh-Hant';
    return t.split('-')[0];
  }

  /** 粗略按文字脚本判断语种（LanguageDetector 不可用时兜底） */
  function guessLangByScript(text) {
    const c = scriptCounts(text);
    if (c.kana > 0) return 'ja';
    if (c.hangul > 0) return 'ko';
    if (c.cyrillic > 0) return 'ru';
    if (c.arabic > 0) return 'ar';
    if (c.thai > 0) return 'th';
    if (c.devanagari > 0) return 'hi';
    if (c.cjk > 0) return 'zh';
    return 'en';
  }

  async function detectLangForBuiltin(text) {
    if (typeof LanguageDetector !== 'undefined') {
      try {
        if (!builtinDetector) builtinDetector = LanguageDetector.create();
        const d = await builtinDetector;
        const res = await d.detect(text.slice(0, 400));
        const top = res && res[0];
        if (top && top.detectedLanguage && top.detectedLanguage !== 'und') {
          return String(top.detectedLanguage).split('-')[0];
        }
      } catch {
        builtinDetector = null; // 检测器不可用，退回脚本判断
      }
    }
    return guessLangByScript(text);
  }

  async function builtinAvailability(src, tgt) {
    const key = src + '>' + tgt;
    const hit = BUILTIN_AVAIL.get(key);
    if (hit && (hit.state === 'available' || Date.now() - hit.at < 60000)) return hit.state;
    let state = 'unavailable';
    try {
      state = await Translator.availability({ sourceLanguage: src, targetLanguage: tgt });
    } catch {
      state = 'unavailable';
    }
    BUILTIN_AVAIL.set(key, { state, at: Date.now() });
    return state;
  }

  async function getBuiltinTranslator(src, tgt) {
    const key = src + '>' + tgt;
    let p = BUILTIN_TRANSLATORS.get(key);
    if (!p) {
      p = Translator.create({ sourceLanguage: src, targetLanguage: tgt });
      BUILTIN_TRANSLATORS.set(key, p);
      // 创建失败（需要手势/不支持）时清掉缓存，避免一直拿到 rejected promise
      p.catch(() => BUILTIN_TRANSLATORS.delete(key));
    }
    return p;
  }

  function splitForBuiltin(text, max = 3000) {
    if (text.length <= max) return [text];
    const parts = [];
    let rest = text;
    while (rest.length > max) {
      let cut = rest.lastIndexOf('\n', max);
      if (cut < max * 0.5) cut = rest.lastIndexOf('. ', max);
      if (cut < max * 0.5) cut = max;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) parts.push(rest);
    return parts;
  }

  async function builtinTranslate(text, targetOverride) {
    if (!builtinSupported()) throw new Error('当前浏览器不支持内置翻译（需要 Chrome/Edge 138+）');
    const tgt = builtinTargetLang(targetOverride);
    const src = await detectLangForBuiltin(text);
    if (src === tgt) return { ok: true, text, lang: src, provider: 'builtin' };
    lastBuiltinPair = { src, tgt };
    const state = await builtinAvailability(src, tgt);
    if (state !== 'available') {
      const err = new Error(
        state === 'downloadable' || state === 'downloading'
          ? '内置翻译语言包尚未下载（点一下即可下载，之后离线可用）'
          : '内置翻译暂不支持该语言对'
      );
      err.needsDownload = true;
      err.pair = { src, tgt };
      throw err;
    }
    const tr = await getBuiltinTranslator(src, tgt);
    const chunks = splitForBuiltin(text);
    const out = [];
    for (const chunk of chunks) out.push(await tr.translate(chunk));
    return { ok: true, text: out.join('\n'), lang: src, provider: 'builtin' };
  }

  /** 只能在用户点击回调里调用：下载语言包 */
  async function downloadBuiltinPack(pair) {
    const { src, tgt } = pair;
    const tr = await Translator.create({ sourceLanguage: src, targetLanguage: tgt });
    BUILTIN_TRANSLATORS.set(src + '>' + tgt, Promise.resolve(tr));
    BUILTIN_AVAIL.set(src + '>' + tgt, { state: 'available', at: Date.now() });
    return tr;
  }

  function showBuiltinPrompt(pair) {
    if (document.getElementById('dxt-builtin-prompt')) return;
    const box = document.createElement('div');
    box.id = 'dxt-builtin-prompt';
    const tip = document.createElement('div');
    tip.className = 'dxt-bp-tip';
    tip.textContent = '翻译源暂时都不可用。下载浏览器内置翻译包后，可离线翻译（只需一次）。';
    const btn = document.createElement('button');
    btn.className = 'dxt-bp-btn';
    btn.textContent = '下载内置翻译包';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = '下载中…';
      try {
        await downloadBuiltinPack(pair);
        // 同时把反向语言包也下好（如 en→zh 与 zh→en），发送前翻译才能离线用
        if (pair.src !== pair.tgt) {
          try {
            await downloadBuiltinPack({ src: pair.tgt, tgt: pair.src });
          } catch {
            /* 反向包失败不影响阅读 */
          }
        }
        box.remove();
        toast('内置翻译已就绪，正在重新翻译…');
        // 清掉失败缓存与退避，让消息立刻用内置翻译重试
        cache.clear();
        inflight.clear();
        document.querySelectorAll('[data-dxt-state="fail"]').forEach((el) => {
          delete el.dataset.dxtState;
          delete el.dataset.dxtFailAt;
          delete el.dataset.dxtFails;
        });
        setTimeout(() => scanAll(true), 50);
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '重试下载';
        toast('下载失败：' + ((e && e.message) || e));
      }
    });
    box.appendChild(tip);
    box.appendChild(btn);
    (document.body || document.documentElement).appendChild(box);
  }

  /**
   * 只尝试内置（端侧）翻译。
   * 返回 { ok:true, text } 表示成功；返回 { ok:false, error, needsDownload, pair } 表示失败；
   * 返回 null 表示「当前设置不走内置，直接去网络」。
   */
  async function tryBuiltinOnly(text, target) {
    const tgtOverride = target && target !== settings.target ? target : '';
    if (settings.provider === 'builtin') {
      try {
        return await builtinTranslate(text, tgtOverride || undefined);
      } catch (e) {
        return {
          ok: false,
          error: (e && e.message) || String(e),
          needsDownload: !!(e && e.needsDownload),
          pair: e && e.pair,
        };
      }
    }
    if (settings.provider === 'auto' && builtinSupported()) {
      // 内置翻译可用时优先：完全离线、无额度限制
      const tgt = builtinTargetLang(tgtOverride || undefined);
      const src = guessLangByScript(text);
      lastBuiltinPair = { src, tgt };
      if (src !== tgt) {
        try {
          const state = await builtinAvailability(src, tgt);
          if (state === 'available') {
            const r = await builtinTranslate(text, tgtOverride || undefined);
            if (r && r.ok && r.text) return r;
          }
        } catch {
          /* 内置不可用时继续走后台 */
        }
      }
    }
    return null;
  }

  async function translateAnywhere(text, target) {
    const tgtOverride = target && target !== settings.target ? target : '';
    const builtin = await tryBuiltinOnly(text, target);
    if (builtin && builtin.ok) return builtin;

    if (settings.provider === 'builtin') {
      if (builtin && builtin.needsDownload) showBuiltinPrompt(builtin.pair);
      // 发送前翻译（目标语言不同）允许回退到网络源，保证消息能翻出去
      if (tgtOverride) return requestViaBackground(text, tgtOverride, 'auto');
      return { ok: false, error: (builtin && builtin.error) || '内置翻译不可用' };
    }
    return requestViaBackground(text, tgtOverride || undefined);
  }

  /* ---------------- 术语表 / 规则 / 界面文案 ---------------- */

  const X = (typeof window !== 'undefined' && window.DXT_EXTRAS) || {};

  /** 取一条界面文案（跟随 settings.uiLang） */
  function T(key, fallback) {
    if (typeof X.translate !== 'function') return fallback === undefined ? key : fallback;
    return X.translate(settings.uiLang || 'zh', key, fallback);
  }

  // 术语表解析结果按「原文表内容」缓存，改一次才重算
  let termCacheRaw = null;
  let termCacheList = [];
  function currentTerms() {
    if (!settings.termEnabled) return [];
    const raw = String(settings.termTable || '');
    if (raw === termCacheRaw) return termCacheList;
    termCacheRaw = raw;
    termCacheList = typeof X.parseTerms === 'function' ? X.parseTerms(raw) : [];
    return termCacheList;
  }

  let ruleCacheRaw = null;
  let ruleCacheVal = { deny: [], allow: [] };
  function currentRules() {
    if (!settings.rulesEnabled) return { deny: [], allow: [] };
    const raw = String(settings.rulesList || '');
    if (raw === ruleCacheRaw) return ruleCacheVal;
    ruleCacheRaw = raw;
    ruleCacheVal = typeof X.parseRules === 'function' ? X.parseRules(raw) : { deny: [], allow: [] };
    return ruleCacheVal;
  }

  /**
   * 把术语换成占位符，返回 { text, tokens }。
   * 送出去的是占位符版本，拿回结果再用 restoreTerms 换回指定译名。
   */
  function protectByTerms(text) {
    const terms = currentTerms();
    if (!terms.length || typeof X.protectTerms !== 'function') return { text, tokens: [] };
    try {
      return X.protectTerms(text, terms);
    } catch {
      return { text, tokens: [] };
    }
  }

  /** 按规则决定这条消息要不要翻：'allow' / 'deny' / null */
  function ruleVerdict(ctx) {
    if (!settings.rulesEnabled) return null;
    const rules = currentRules();
    if (!rules.deny.length && !rules.allow.length) return null;
    try {
      return typeof X.ruleDecision === 'function' ? X.ruleDecision(ctx, rules) : null;
    } catch {
      return null;
    }
  }

  /**
   * 取一条消息的上下文（正文 / 作者 / 频道），供规则匹配。
   * 频道名用 document.title + 地址：Discord、Twitch、YouTube 都会把当前频道/视频名写进标题，
   * 比猜各站点的 DOM 选择器可靠得多。
   */
  function pageChannelName() {
    try {
      return (document.title || '') + ' ' + (location.pathname || '');
    } catch {
      return '';
    }
  }

  function rowContext(text, author) {
    return {
      text: String(text || ''),
      author: String(author || ''),
      channel: pageChannelName(),
    };
  }

  /** 各站点通用的「作者名」提取（取不到就返回空，规则里 author 就不匹配） */
  function authorOf(node) {
    if (!node || !node.querySelector) return '';
    const sel = [
      '[class*="username"]',
      '[data-a-target="chat-message-username"]',
      '#author-name',
      '[data-flx*="message-author-name"]',
      '[class*="author"]',
    ];
    for (const s of sel) {
      try {
        const el = node.querySelector(s);
        const t = el && (el.textContent || '').trim();
        if (t && t.length <= 64) return t;
      } catch {
        /* 选择器不合法就跳过 */
      }
    }
    return '';
  }

  function requestTranslation(text, priority, target) {
    // 术语保护：把「Zelda」换成 ⟦T1⟧ 再送出去，回来后换成指定译名，
    // 这样各翻译源都会保留我们想要的写法
    const guard = protectByTerms(text);
    const sendText = guard.text;

    const key = cacheKey(sendText, target);
    const hit = cache.get(key);
    if (hit && (hit.ok || Date.now() - hit.at < FAIL_COOLDOWN_MS)) {
      // 命中的是「占位符版本」的结果，也要还原一次再返回
      return Promise.resolve(restoreGuard(hit, guard));
    }
    // 相同占位符文本可共享请求，但每位调用者必须用自己的术语表还原。
    if (inflight.has(key)) return inflight.get(key).then((res) => restoreGuard(res, guard));

    const p = new Promise((resolve) => {
      const job = { text: sendText, target, resolve };
      if (priority) QUEUE_HI.push(job);
      else QUEUE_LO.push(job);
      pump();
    }).then((res) => {
      if (inflight.get(key) !== p) return res;
      cache.set(key, { ...res, at: Date.now() });
      if (cache.size > 3000) {
        const first = cache.keys().next().value;
        cache.delete(first);
      }
      return res;
    });
    inflight.set(key, p);
    return p.finally(() => {
      if (inflight.get(key) === p) inflight.delete(key);
    }).then((res) => restoreGuard(res, guard));
  }

  /** 把翻译结果里的占位符换回指定译名 */
  function restoreGuard(res, guard) {
    if (!res || !res.ok || !res.text) return res;
    if (!guard || !guard.tokens || !guard.tokens.length) return res;
    if (typeof X.restoreTerms !== 'function') return res;
    try {
      return { ...res, text: X.restoreTerms(res.text, guard.tokens) };
    } catch {
      return res;
    }
  }

  /* ---------------- 翻译渲染 ---------------- */

  /** 判断当前页面是深色还是浅色主题（决定译文用深字还是浅字） */
  let pageIsLight = null;
  let pageIsLightAt = 0;
  // 主题可能被用户中途切换（YouTube / Twitch 都能不刷新切深浅色），
  // 所以缓存 3 秒就重新判断一次，不能永久缓存。
  const LIGHT_CACHE_MS = 3000;

  /** 取某个元素的背景亮度（0-255）；透明背景返回 null */
  function bgLuma(el) {
    if (!el) return null;
    try {
      const bg = getComputedStyle(el).backgroundColor;
      if (!bg || bg === 'transparent') return null;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
      if (!m) return null;
      const a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (!(a >= 0.5)) return null; // 太透明，无法判断
      return 0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3];
    } catch {
      return null;
    }
  }

  /** 从元素往上找第一个「有实底」的祖先，拿它的亮度 */
  function effectiveLuma(el) {
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 12) {
      const l = bgLuma(node);
      if (l !== null) return l;
      node = node.parentElement;
      depth++;
    }
    return null;
  }

  function isLightPage() {
    const light = detectPageLight();
    const theme = light ? 'light' : 'dark';
    if (document.documentElement.dataset.dxtTheme !== theme) {
      document.documentElement.dataset.dxtTheme = theme;
      if (panelRoot) paintPanel(panelRoot, light);
    }
    return light;
  }

  function paintPanel(root, light) {
    root.classList.toggle('dxt-light', light);
    root.classList.toggle('dxt-dark', !light);
    root.dataset.glass = String(settings.panelGlass !== false);
  }

  // 只观察主题宿主的属性，不扫描聊天区子树。换色通过根节点 CSS 变量完成。
  const themeRoots = {
    discord: '#app-mount, [class*="appMount"]',
    'telegram-k': '#page-chats, #column-center',
    'telegram-a': '#root, #MiddleColumn',
    fluxer: '#root, #app, [data-flx*="app-layout"]',
    twitch: '#root, .tw-root, .chat-room',
    youtube: 'ytd-app, ytm-app, yt-live-chat-app, yt-live-chat-renderer',
  };

  function watchSiteTheme() {
    const html = document.documentElement;
    html.dataset.dxtSite = isTelegram() ? 'telegram' : SITE;
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    let frame = 0;
    const refresh = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        pageIsLightAt = 0;
        isLightPage();
      });
    };
    const observer = new MutationObserver(refresh);
    const nodes = [html, document.body, ...document.querySelectorAll(themeRoots[SITE])];
    for (const node of nodes) {
      if (node) observer.observe(node, {
        attributes: true,
        attributeFilter: ['class', 'style', 'dark', 'data-dark', 'data-theme', 'data-color-mode', 'data-color-scheme'],
      });
    }
    scheme?.addEventListener?.('change', refresh);
    document.addEventListener('visibilitychange', refresh);
    isLightPage();
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      scheme?.removeEventListener?.('change', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }

  function detectPageLight() {
    const now = Date.now();
    if (pageIsLight !== null && now - pageIsLightAt < LIGHT_CACHE_MS) return pageIsLight;

    const probe = (el) => {
      const l = effectiveLuma(el);
      return l === null ? null : l > 150;
    };

    // 先看站点自己声明的主题标记，比量背景色可靠得多：
    // YouTube 深色模式会给 <html> 加 dark 属性；Twitch / 其它站点多用 class。
    const themeFlag = (() => {
      try {
        const html = document.documentElement;
        const body = document.body;
        if (html.hasAttribute('dark') && html.getAttribute('dark') !== 'false') return false;
        for (const node of [html, body, document.querySelector(themeRoots[SITE])]) {
          if (!node) continue;
          const flag = node.getAttribute('data-dark');
          if (flag !== null) return flag === 'false' || flag === '0';
          const theme = [node.dataset.theme, node.dataset.colorMode, node.dataset.colorScheme]
            .filter(Boolean).join(' ').toLowerCase();
          if (/\b(dark|night|midnight|amoled|darker|onyx)\b/.test(theme)) return false;
          if (/\b(light|day)\b/.test(theme)) return true;
          const cls = String(node.className || '').toLowerCase();
          if (/theme-dark|dark-mode|dark-theme|tw-root--theme-dark|theme-midnight|theme-darker|theme-onyx|(?:^|\s)(?:dark|night|is-night|night-mode)(?:\s|$)/.test(cls)) return false;
          if (/theme-light|light-mode|light-theme|tw-root--theme-light|(?:^|\s)light(?:\s|$)/.test(cls)) return true;
        }
      } catch {
        /* ignore */
      }
      return null;
    })();
    if (themeFlag !== null) {
      pageIsLight = themeFlag;
      pageIsLightAt = now;
      return themeFlag;
    }

    try {
      // 优先看「译文真正要放进去的那个容器」的背景：
      // YouTube / Twitch 的 body 常常是透明的，背景其实画在自定义元素上，
      // 只看 body 会误判成深色，导致浅色页面上出现浅色文字（看不清）。
      const candidates = [
        isYouTube() ? document.querySelector('#chat, yt-live-chat-app, ytd-live-chat-frame') : null,
        isTwitch()
          ? document.querySelector(
              '[data-test-selector="chat-scrollable-area__message-container"], .chat-scrollable-area__message-container, .chat-room'
            )
          : null,
        isFluxer() ? document.querySelector('[data-flx-message-id], main, [data-flx*="channel-list-content"]') : null,
        isTelegram() ? document.querySelector('.bubble:not(.is-out) .bubble-content, .message:not(.is-out) .message-content, #MiddleColumn, #column-center') : null,
        SITE === 'discord' ? document.querySelector('[data-list-id="chat-messages"], main, #app-mount') : null,
        document.querySelector(themeRoots[SITE]),
        document.body,
        document.documentElement,
        document.querySelector('ytd-app, #app-mount, [class*="appMount"], [class*="theme-"], main'),
      ];
      for (const el of candidates) {
        const r = probe(el);
        if (r !== null) {
          pageIsLight = r;
          pageIsLightAt = now;
          return r;
        }
      }
    } catch {
      /* ignore */
    }

    // 最后兜底：背景都测不出来时，用正文颜色反推（深色文字 → 浅色主题）
    try {
      const c = getComputedStyle(document.body || document.documentElement).color;
      const m = c && c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const l = 0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3];
        pageIsLight = l < 110;
        pageIsLightAt = now;
        return pageIsLight;
      }
    } catch {
      /* ignore */
    }

    pageIsLight = false;
    pageIsLightAt = now;
    return false;
  }

  /* ---------------- 频道列表翻译（左侧栏） ---------------- */

  /** 取频道名节点：优先带 name 的 span，否则用条目内第一个文本节点 */
  /**
   * 取频道名节点：只返回「承载名字的最内层节点」。
   * Discord 的频道名/分类标题可能嵌套多层都带 name_ 类，
   * 若每层都追加译文就会出现「gamedrive · 游戏驱动器 · 游戏驱动器」这种重复。
   */
  function channelNameEl(item) {
    const candidates = Array.from(item.querySelectorAll(CHANNEL_NAME_SEL)).filter(
      (el) => (el.textContent || '').trim()
    );
    if (candidates.length) {
      // 取最深的那个（它才是真正显示名字的元素）
      let deepest = candidates[0];
      for (const el of candidates) {
        if (el !== deepest && deepest.contains(el)) deepest = el;
      }
      // 若最深节点还包含其它候选，说明它只是容器，退回最后一个叶子
      if (!candidates.some((el) => el !== deepest && deepest.contains(el))) return deepest;
      return candidates[candidates.length - 1];
    }
    // 兜底：跳过图标容器，找第一个有文字的元素。
    // 语音频道条目里会嵌成员列表，成员名同样是叶子节点 —— 必须排除，
    // 否则会把用户名当频道名翻译（Fluxer 上就踩过这个坑）。
    for (const el of item.querySelectorAll('div, span')) {
      if (el.children.length !== 0) continue;
      if (!(el.textContent || '').trim()) continue;
      if (el.closest && el.closest(DISCORD_VOICE_MEMBER)) continue;
      return el;
    }
    return null;
  }

  /** 去掉名字里已有的译文，避免重复追加 */
  function stripChannelTrans(text) {
    return String(text || '')
      .replace(/\s*[·•]\s*[\u4e00-\u9fff][\s\S]*$/, '')
      .trim();
  }

  function channelItems() {
    return Array.from(document.querySelectorAll(CHANNEL_ITEM_SEL)).filter((el) => {
      // 分类标题（Essential / Important / Releases…）不是频道，不翻译
      if (el.getAttribute('aria-expanded') !== null) return false;
      if (el.querySelector('[class*="categoryName"]')) return false;
      return true;
    });
  }

  async function processChannelItem(item, force = false) {
    if (!alive || !item || !item.isConnected) return;
    if (!force && (!settings.enabled || !settings.channelTranslate)) return;
    const nameEl = channelNameEl(item);
    if (!nameEl) return;
    if (nameEl.querySelector('.' + CHANNEL_TRANS_CLS)) return;
    if (item.dataset.dxtcState === 'busy' || item.dataset.dxtcState === 'done') return;

    // 已有译文就跳过（同一行只翻一次）
    if (item.querySelector('.' + CHANNEL_TRANS_CLS)) {
      item.dataset.dxtcState = 'done';
      return;
    }

    const text = stripChannelTrans((nameEl.textContent || '').trim());
    if (!text || countLetters(text) < 2) {
      item.dataset.dxtcState = 'skip';
      return;
    }
    if (settings.skipSameLang !== false && isSameLanguage(text)) {
      item.dataset.dxtcState = 'skip';
      return;
    }

    item.dataset.dxtcState = 'busy';
    try {
      const res = await requestTranslation(text, false);
      if (!alive || !item.isConnected) return;
      // 并发下可能已有人写入，二次确认
      if (item.querySelector('.' + CHANNEL_TRANS_CLS)) {
        item.dataset.dxtcState = 'done';
        return;
      }
      if (res && res.ok && res.text && !sameTextClient(res.text, text)) {
        const span = document.createElement('div');
        span.className = CHANNEL_TRANS_CLS;
        if (isLightPage()) span.classList.add('dxt-light');
        span.textContent = res.text;
        span.title = '频道名翻译';
        // 插到名字节点的父容器末尾，让它独占一行显示在频道名正下方
        const host = nameEl.parentElement || item;
        host.classList.add('dxt-channel-host');
        host.appendChild(span);
        item.dataset.dxtcState = 'done';
      } else {
        // 请求没成功（被取消 / 超时 / 失败）→ 标成 fail，让轮询过一会儿重试。
        // 以前这里也是 skip，而 skip 是终态，结果「保存设置后频道名永远翻不出来」。
        item.dataset.dxtcState = 'fail';
        item.dataset.dxtcFailAt = String(Date.now());
      }
    } catch {
      item.dataset.dxtcState = 'fail';
      item.dataset.dxtcFailAt = String(Date.now());
    }
  }

  function channelScan(force = false) {
    if (!alive) return;
    if (!force && (!settings.enabled || !settings.channelTranslate)) return;
    for (const item of channelItems()) processChannelItem(item, force);
  }

  function clearChannelTranslations() {
    document.querySelectorAll('.' + CHANNEL_TRANS_CLS).forEach((n) => n.remove());
    channelItems().forEach((item) => {
      delete item.dataset.dxtcState;
    });
  }

  /** 构造一个译文块（不插入），供 render 与帖子卡片共用 */
  /* ---------------- 译文外观：样式 / 悬停原文 / 朗读 / 收藏 ---------------- */

  const TRANS_STYLES = ['none', 'underline', 'marker', 'quote', 'blur', 'highlight'];

  /** 当前译文样式的 class（'none' 返回空串） */
  function styleClass() {
    const v = String(settings.transStyle || 'none');
    if (!TRANS_STYLES.includes(v) || v === 'none') return '';
    return ' dxt-ts-' + v;
  }

  const TTS_LANG = {
    'zh-CN': 'zh-CN',
    'zh-TW': 'zh-TW',
    ja: 'ja-JP',
    ko: 'ko-KR',
    en: 'en-US',
    ru: 'ru-RU',
    fr: 'fr-FR',
    de: 'de-DE',
    es: 'es-ES',
    pt: 'pt-BR',
    it: 'it-IT',
    ar: 'ar-SA',
    tr: 'tr-TR',
    th: 'th-TH',
    vi: 'vi-VN',
    id: 'id-ID',
    hi: 'hi-IN',
    pl: 'pl-PL',
    nl: 'nl-NL',
    uk: 'uk-UA',
  };

  /** 朗读一段文字（浏览器自带 TTS，无需任何依赖） */
  function speakText(text) {
    try {
      if (!('speechSynthesis' in window)) {
        toast(T('common.speakUnsupported'));
        return;
      }
      const u = new SpeechSynthesisUtterance(String(text || '').slice(0, 400));
      u.lang = TTS_LANG[settings.target] || settings.target || 'en-US';
      u.rate = 1;
      window.speechSynthesis.cancel(); // 连点时不排队，直接读最新这句
      window.speechSynthesis.speak(u);
    } catch {
      /* 朗读失败不影响阅读 */
    }
  }

  /* 生词本 / 收藏句子：存 storage.local（不占 sync 配额，也不会跨设备打架） */
  const FAV_KEY = 'dxt_fav_words';
  let favCache = null;

  async function loadFavs() {
    if (favCache) return favCache;
    try {
      const r = await chrome.storage.local.get(FAV_KEY);
      favCache = Array.isArray(r[FAV_KEY]) ? r[FAV_KEY] : [];
    } catch {
      favCache = [];
    }
    return favCache;
  }

  async function toggleFav(src, dst) {
    const list = await loadFavs();
    const key = String(src).trim();
    const i = list.findIndex((x) => x && x.src === key);
    let added;
    if (i >= 0) {
      list.splice(i, 1);
      added = false;
    } else {
      list.unshift({
        src: key,
        dst: String(dst || ''),
        at: Date.now(),
        site: SITE,
        target: settings.target || '',
      });
      // 只保留最近 500 条，避免无限增长
      if (list.length > 500) list.length = 500;
      added = true;
    }
    favCache = list;
    try {
      await chrome.storage.local.set({ [FAV_KEY]: list });
    } catch {
      /* ignore */
    }
    toast(added ? T('common.favAdded') : T('common.favRemoved'));
    return added;
  }

  async function isFaved(src) {
    const list = await loadFavs();
    const key = String(src).trim();
    return list.some((x) => x && x.src === key);
  }

  /** 收藏按钮：☆ / ★ */
  function makeFavBtn(source, translated) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dxt-tool dxt-fav';
    btn.textContent = '☆';
    btn.title = T('common.fav');
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      const added = await toggleFav(source, translated);
      btn.textContent = added ? '★' : '☆';
      btn.classList.toggle('dxt-on', added);
    });
    // 已经收藏过的，进来就点亮
    isFaved(source).then((yes) => {
      if (!yes) return;
      btn.textContent = '★';
      btn.classList.add('dxt-on');
    });
    return btn;
  }

  /** 朗读按钮 */
  function makeSpeakBtn(translated) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dxt-tool dxt-tts';
    btn.textContent = '🔊';
    btn.title = T('common.speak');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      speakText(translated);
    });
    return btn;
  }

  /**
   * 悬停显示原文：把译文临时换回原文，移开再换回来。
   * 只改文本节点，不动 DOM 结构，页面自己的重渲染也不受影响。
   */
  function attachHoverOriginal(wrap, txt, source, translated) {
    wrap.addEventListener('mouseenter', () => {
      if (wrap.classList.contains('dxt-collapsed')) return;
      txt.textContent = source;
      txt.classList.add('dxt-showing-orig');
    });
    wrap.addEventListener('mouseleave', () => {
      txt.textContent = translated;
      txt.classList.remove('dxt-showing-orig');
    });
  }

  /**
   * 用当前设置重绘所有「已经翻好的」译文块，不重新请求翻译。
   *
   * 为什么需要：样式 / 悬停 / 朗读 / 收藏这些是渲染时烘进 DOM 的，
   * 改了设置之后旧块不会自己变 —— 用户会以为「设置没生效」，
   * 只有右键切一次开关（会清空重译）才看得到效果。
   */
  function refreshTransBlocks() {
    document.querySelectorAll('.' + TRANS_CLS).forEach((old) => {
      const source = old.dataset.dxtOrig || '';
      const translated = old.dataset.dxtTrans || '';
      if (!source && !translated) return;
      const langEl = old.querySelector('.dxt-lang');
      const lang = langEl ? langEl.textContent : '';
      const collapsed = old.classList.contains('dxt-collapsed');
      let next = null;
      try {
        next = makeTransBlock(source, translated, lang);
      } catch {
        return;
      }
      for (const cls of ['dxt-twitch-trans', 'dxt-yt-trans', 'dxt-post-trans']) {
        if (old.classList.contains(cls)) next.classList.add(cls);
      }
      if (collapsed) {
        next.classList.add('dxt-collapsed');
        next.querySelector('.dxt-badge').setAttribute('aria-expanded', 'false');
      }
      old.replaceWith(next);
    });
  }

  // 单独切换排版时只改属性，保留焦点、收藏和折叠状态。
  function refreshLayouts() {
    document.querySelectorAll('.' + TRANS_CLS).forEach((wrap) => {
      const layout = translationLayout(wrap.dataset.dxtOrig, wrap.dataset.dxtTrans, settings.transLayout, SITE);
      if (wrap.dataset.layout !== layout) wrap.dataset.layout = layout;
    });
  }

  // 按文字宽度估算，不在弹幕热路径调用 getBoundingClientRect。
  function translationLayout(source, translated, mode, site) {
    if (mode === 'inline' || mode === 'below') return mode;
    const from = String(source || '');
    const to = String(translated || '');
    const limit = { twitch: 34, youtube: 34, 'telegram-a': 44, 'telegram-k': 44 }[site] || 64;
    if (from.length + to.length > limit) return 'below';
    const both = from + to;
    if (/[\r\n]/.test(both)) return 'below';
    let width = 0;
    for (const c of both) width += c.codePointAt(0) >= 0x2e80 ? 2 : 1;
    return width <= limit ? 'inline' : 'below';
  }

  function makeTransBlock(source, translated, lang) {
    const wrap = document.createElement('span');
    wrap.className = TRANS_CLS + styleClass();
    wrap.dataset.layout = translationLayout(source, translated, settings.transLayout, SITE);
    // 浅色主题用深色文字，避免白底上发灰看不清
    if (isLightPage()) wrap.classList.add('dxt-light');
    wrap.dataset.dxt = '1';
    // 悬停原文 / 导出时要能拿到这两段文字
    wrap.dataset.dxtOrig = String(source == null ? '' : source);
    wrap.dataset.dxtTrans = String(translated == null ? '' : translated);
    wrap.title =
      (lang ? lang + ' → ' : '→ ') + settings.target + '｜' + T('common.collapse');

    const badge = document.createElement('button');
    badge.type = 'button';
    badge.setAttribute('aria-label', T('common.collapse'));
    badge.setAttribute('aria-expanded', 'true');
    badge.className = 'dxt-badge';
    badge.textContent = '译';
    badge.title = '收起 / 展开译文';
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const collapsed = wrap.classList.toggle('dxt-collapsed');
      if (!collapsed && txt.classList.contains('dxt-showing-orig')) {
        txt.classList.remove('dxt-showing-orig');
        txt.textContent = translated;
      }
      badge.setAttribute('aria-expanded', String(!collapsed));
    });

    const txt = document.createElement('span');
    txt.className = 'dxt-text';
    txt.dir = 'auto';
    txt.textContent = translated;

    wrap.append(badge, txt);
    if (lang) {
      const tag = document.createElement('span');
      tag.className = 'dxt-lang';
      tag.textContent = String(lang).toLowerCase();
      wrap.append(tag);
    }

    // 朗读 / 收藏：平时隐藏，鼠标悬停译文块才出现，避免每行都挂两个图标
    if (settings.ttsEnabled || settings.favEnabled !== false) {
      const tools = document.createElement('span');
      tools.className = 'dxt-tools';
      if (settings.ttsEnabled) tools.appendChild(makeSpeakBtn(translated));
      if (settings.favEnabled !== false) tools.appendChild(makeFavBtn(source, translated));
      wrap.append(tools);
    }

    if (settings.hoverOriginal !== false) attachHoverOriginal(wrap, txt, source, translated);

    sources.set(wrap, source);
    return wrap;
  }

  function render(contentEl, source, translated, lang) {
    const old = contentEl.querySelector('.' + TRANS_CLS);
    if (old) old.remove();
    const wrap = makeTransBlock(source, translated, lang);
    // Telegram 的时间、已读标记属于气泡尾部。仅操作正文的直接子节点。
    const meta = isTelegram()
      ? contentEl.querySelector(':scope > .message-time, :scope > .time, :scope > .MessageMeta, :scope > .message-meta')
      : null;
    contentEl.insertBefore(wrap, meta);
  }

  /** 引用区里的被引用正文：用更紧凑的内联样式 */
  function renderQuote(contentEl, source, translated) {
    const old = contentEl.querySelector('.' + QUOTE_TRANS_CLS);
    if (old) old.remove();
    const span = document.createElement('span');
    span.className = QUOTE_TRANS_CLS;
    if (isLightPage()) span.classList.add('dxt-light');
    span.textContent = '译 ' + translated;
    span.title = '被引用消息的翻译';
    sources.set(span, source);
    contentEl.appendChild(span);
  }

  function findContent(li) {
    let el = li.querySelector(CONTENT_SEL);
    if (el) return el;
    // 个别消息类型没有稳定的 content id，退回 class 前缀匹配
    el = li.querySelector('[class*="messageContent"]');
    return el || null;
  }

  /* ---------------- Telegram Web 适配 ---------------- */

  function isTelegram() {
    return SITE === 'telegram-k' || SITE === 'telegram-a';
  }

  function tgRowSelector() {
    return SITE === 'telegram-k' ? TG_K_ROW : TG_A_ROW;
  }

  function tgRows() {
    if (SITE === 'telegram-k') {
      return Array.from(document.querySelectorAll(TG_K_ROW));
    }
    // A 里 data-message-id 也出现在内部标记元素上，只保留带正文容器的消息根节点
    return Array.from(document.querySelectorAll(TG_A_ROW)).filter((el) =>
      el.querySelector('.message-content')
    );
  }

  /**
   * Telegram 正文抽取：频道/群组消息会在气泡内渲染发送者名字，
   * 这里把「位于正文之前、且与该行作者名相同」的前缀剥掉，
   * 避免译文里出现 "Omokey VIStream will be..." 这种名字粘连。
   */
  function extractTelegramText(el) {
    let text = extractText(el);
    if (!text) return text;

    // 1) 结构剥离：克隆后移除明显的作者节点
    try {
      const clone = el.cloneNode(true);
      clone
        .querySelectorAll(
          '[data-author], [class*="sender"], [class*="author"], [class*="peer-title"], [class*="channel-name"], [class*="user-name"], [class*="full-name"]'
        )
        .forEach((n) => n.remove());
      const cleaned = extractText(clone);
      if (cleaned) text = cleaned;
    } catch {
      /* 用原文本 */
    }

    // 2) 文本兜底：取该消息行的作者名，若正文以它开头则剥掉
    const row = el.closest(tgRowSelector());
    if (row) {
      const nameEl = row.querySelector(
        '[class*="sender"], [class*="author"], [class*="peer-title"], [class*="channel-name"], [class*="user-name"], [class*="full-name"]'
      );
      const author = nameEl ? String(nameEl.textContent || '').trim() : '';
      if (author && text.startsWith(author)) {
        text = text.slice(author.length).trim();
      }
    }
    return text;
  }

  function tgContents(row) {
    const list =
      SITE === 'telegram-k'
        ? row.querySelectorAll('.bubble-content .message, .bubble-content .caption')
        : row.querySelectorAll('.message-content');
    return Array.from(list).filter((el) => {
      // 纯媒体消息（no-text）没有可翻译文字，直接跳过
      if (el.classList && el.classList.contains('no-text')) return false;
      return countLetters(extractText(el)) > 0;
    });
  }

  function tgScan(force = false) {
    if (!alive) return;
    if (!force && !settings.enabled) return;
    for (const row of tgRows()) {
      for (const c of tgContents(row)) {
        // Telegram 会复用/重渲染消息节点：译文被移除但 state 还停在 done，
        // 会导致这条消息永远不再翻译。这里检测并复位。
        const wrap = c.querySelector('.' + TRANS_CLS) || c.querySelector('.' + QUOTE_TRANS_CLS);
        if (!wrap && c.dataset.dxtState === 'done') {
          delete c.dataset.dxtState;
          delete c.dataset.dxtFailAt;
          delete c.dataset.dxtFails;
        } else if (wrap) {
          // 消息被编辑（Telegram 有「已编辑」标记）：原文变了就重新翻译
          const src = sources.get(wrap);
          const now = extractTelegramText(c);
          if (src !== undefined && now !== src) {
            wrap.remove();
            delete c.dataset.dxtState;
            delete c.dataset.dxtFailAt;
            delete c.dataset.dxtFails;
          }
        }
        processContentEl(c, force);
      }
    }
  }

  let tgScanTimer = null;
  function scheduleTgScan() {
    if (tgScanTimer) return;
    tgScanTimer = setTimeout(() => {
      tgScanTimer = null;
      if (settings.enabled) tgScan();
    }, 250);
  }

  /* ---------------- Fluxer（fluxer.app / fluxer.com） ---------------- */

  function isFluxer() {
    return SITE === 'fluxer';
  }

  // 这些消息选择器只对 Discord 的 id 命名有效
  const usesDiscordMsgSel = SITE === 'discord';

  function isTwitch() {
    return SITE === 'twitch';
  }

  function isYouTube() {
    return SITE === 'youtube';
  }

  let fluxerScanTimer = null;

  function fluxerRows() {
    return Array.from(document.querySelectorAll(FLUXER_ROW));
  }

  /**
   * Fluxer 正文抽取：如果命中的是整条消息的包装层（含作者行），
   * 先克隆并剔除作者行/时间/已编辑标记，避免用户名被翻译。
   */
  function extractFluxerText(el) {
    if (el.matches('[data-flx="channel.user-message.render-message-content.div"]')) {
      return extractText(el);
    }
    const clone = el.cloneNode(true);
    // 时间戳所在的那一行通常就是「用户名 + 时间」作者行，整行移除
    clone.querySelectorAll('[data-flx*="timestamp"], [data-flx*="author"], [data-flx*="username"]').forEach((n) => {
      const row = n.closest('[data-flx*="author-row"], [data-flx*="message-author"]');
      (row || n).remove();
    });
    clone.querySelectorAll('[data-flx*="edited"], [data-flx*="tooltip"]').forEach((n) => n.remove());

    let text = extractText(clone).trim();
    // 兜底：作者名可能没有 data-flx 标记，按消息行上的作者名再剥一次
    const row = el.closest('[data-flx-message-id]');
    const author = row ? String(row.getAttribute('data-flx-author-name') || '').trim() : '';
    if (author && text.startsWith(author)) text = text.slice(author.length).trim();
    return text;
  }

  function fluxerContents() {
    const all = Array.from(document.querySelectorAll(FLUXER_CONTENT));
    // 同一消息行只取一个正文节点：优先精确的正文 div，其次最内层节点，
    // 避免包装层与正文各翻一次导致「一段消息两段译文」
    const byRow = new Map();
    for (const el of all) {
      const row = el.closest('[data-flx-message-id]') || el;
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row).push(el);
    }
    const out = [];
    for (const list of byRow.values()) {
      const precise = list.filter((el) =>
        el.matches('[data-flx="channel.user-message.render-message-content.div"]')
      );
      let pick = precise[0];
      if (!pick) pick = list.find((el) => !el.querySelector(FLUXER_CONTENT)) || list[0];
      if (pick) out.push(pick);
    }
    return out;
  }

  /* ---------------- Fluxer 频道列表翻译 ---------------- */

  /** 这个节点是不是语音频道的参与者（用户名 / 状态徽标），不该当频道名翻译 */
  function isFluxerVoiceParticipant(el) {
    if (!el || !el.closest) return false;
    try {
      return !!el.closest(FLUXER_VOICE_PARTICIPANT);
    } catch {
      return false;
    }
  }

  /**
   * 取频道名文本。
   * 不能直接用 label.textContent：有些版本把参与者列表塞在同一个容器里，
   * 那样会把用户名一起送去翻译。这里克隆一份、去掉参与者节点和自家译文节点再取文字。
   */
  function fluxerChannelText(label) {
    if (!label) return '';
    let clone;
    try {
      clone = label.cloneNode(true);
    } catch {
      return '';
    }
    try {
      clone.querySelectorAll(FLUXER_VOICE_PARTICIPANT).forEach((n) => n.remove());
      clone.querySelectorAll('.' + CHANNEL_TRANS_CLS).forEach((n) => n.remove());
      clone.querySelectorAll('[data-flx*="voice-participant"]').forEach((n) => n.remove());
    } catch {
      /* ignore */
    }
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function fluxerChannelLabels() {
    const byFlx = Array.from(document.querySelectorAll(FLUXER_CHANNEL_LABEL)).filter(
      (el) =>
        (el.textContent || '').trim() &&
        !el.closest('.' + CHANNEL_TRANS_CLS) &&
        // 语音频道的参与者名字不是频道名
        !isFluxerVoiceParticipant(el)
    );
    if (byFlx.length) return byFlx;

    // 兜底：data-flx 没命中时，按结构在侧边栏里找「短文本」频道名
    const out = [];
    const sidebars = document.querySelectorAll(FLUXER_SIDEBAR);
    for (const bar of sidebars) {
      for (const el of bar.querySelectorAll('span, div')) {
        if (el.children.length) continue;
        // 自家译文节点不能再当频道名（否则会翻译译文本身）
        if (el.classList && el.classList.contains(CHANNEL_TRANS_CLS)) continue;
        if (el.closest && el.closest('.' + CHANNEL_TRANS_CLS)) continue;
        // 语音频道参与者（用户名 / 直播中徽标）一律跳过
        if (isFluxerVoiceParticipant(el)) continue;
        const t = (el.textContent || '').trim();
        if (!t || t.length > 60) continue;
        // 排除分类标题（通常是大写且带折叠箭头）
        if (/^[A-Z\s&·]+$/.test(t) && t.length < 20) continue;
        out.push(el);
      }
    }
    return out;
  }

  let fluxerChannelRetry = null;
  let fluxerChannelPoll = null;

  /**
   * Fluxer 侧边栏是登录后才渲染的，而且切换服务器/展开分类时会重建。
   * 单次延时不够，这里做持续轮询：直到所有可见频道都翻完才停。
   */
  function ensureFluxerChannelPolling() {
    if (fluxerChannelPoll) return;
    fluxerChannelPoll = setInterval(() => {
      if (!alive || !settings.enabled || !settings.channelTranslate) {
        clearInterval(fluxerChannelPoll);
        fluxerChannelPoll = null;
        return;
      }
      const labels = fluxerChannelLabels();
      if (!labels.length) return;
      const pending = labels.some((l) => {
        const item = l.closest(FLUXER_CHANNEL_CORE) || l.parentElement;
        if (!item) return false;
        if (item.querySelector('.' + CHANNEL_TRANS_CLS)) return false;
        const st = item.dataset.dxtcState;
        if (st === 'skip' || st === 'done') return false;
        // 失败过的等冷却再试，别每 2 秒锤一次接口
        if (st === 'fail') {
          return Date.now() - Number(item.dataset.dxtcFailAt || 0) > 8000;
        }
        return true;
      });
      if (pending) fluxerChannelScan();
    }, 2000);
  }

  async function processFluxerChannel(label, force = false) {
    if (!alive || !label || !label.isConnected) return;
    if (!force && (!settings.enabled || !settings.channelTranslate)) return;
    const item = label.closest(FLUXER_CHANNEL_CORE) || label.parentElement;
    if (!item) return;
    if (item.querySelector('.' + CHANNEL_TRANS_CLS)) return;
    if (item.dataset.dxtcState === 'busy' || item.dataset.dxtcState === 'done') return;

    // 参与者名字不是频道名，直接跳过
    if (isFluxerVoiceParticipant(label)) {
      item.dataset.dxtcState = 'skip';
      return;
    }
    const text = stripChannelTrans(fluxerChannelText(label));
    if (!text || countLetters(text) < 2) {
      item.dataset.dxtcState = 'skip';
      return;
    }
    if (settings.skipSameLang !== false && isSameLanguage(text)) {
      item.dataset.dxtcState = 'skip';
      return;
    }

    item.dataset.dxtcState = 'busy';
    try {
      const res = await requestTranslation(text, false);
      if (!alive || !item.isConnected) return;
      if (item.querySelector('.' + CHANNEL_TRANS_CLS)) {
        item.dataset.dxtcState = 'done';
        return;
      }
      if (res && res.ok && res.text && !sameTextClient(res.text, text)) {
        const el = document.createElement('div');
        el.className = CHANNEL_TRANS_CLS;
        if (isLightPage()) el.classList.add('dxt-light');
        el.textContent = res.text;
        el.title = '频道名翻译';
        // Fluxer 的频道行是横向 flex：必须把「名字 + 译文」包成纵向容器，
        // 否则译文会和原文挤在同一行、看起来像把原文替换掉了。
        const host = label.parentElement || item;
        if (host.dataset.dxtChannelHost !== '1') {
          host.dataset.dxtChannelHost = '1';
          // 显式声明 display:flex —— 只设 flexDirection 在非 flex 容器上无效
          host.style.display = 'flex';
          host.style.flexDirection = 'column';
          host.style.alignItems = 'flex-start';
          host.style.justifyContent = 'center';
          host.style.minWidth = '0';
          host.style.overflow = 'hidden';
        }
        host.appendChild(el);
        item.dataset.dxtcState = 'done';
      } else {
        item.dataset.dxtcState = 'skip';
      }
    } catch {
      item.dataset.dxtcState = 'skip';
    }
  }

  function fluxerChannelScan(force = false) {
    if (!alive) return;
    if (!force && (!settings.enabled || !settings.channelTranslate)) return;
    for (const label of fluxerChannelLabels()) processFluxerChannel(label, force);
  }

  function clearFluxerChannelTranslations() {
    fluxerChannelLabels().forEach((label) => {
      const item =
        label.closest(FLUXER_CHANNEL_CORE) || label.parentElement;
      if (!item) return;
      item.querySelectorAll('.' + CHANNEL_TRANS_CLS).forEach((n) => n.remove());
      delete item.dataset.dxtcState;
    });
  }

  /** 同一引用块只取一个节点：优先正文 span，其次预览按钮 */  function fluxerQuotes() {
    const all = Array.from(document.querySelectorAll(FLUXER_QUOTE));
    const byBox = new Map();
    for (const el of all) {
      const box = el.closest('[data-flx^="channel.reply-preview.replied-message"]') || el;
      if (!byBox.has(box)) byBox.set(box, []);
      byBox.get(box).push(el);
    }
    const out = [];
    for (const list of byBox.values()) {
      const precise = list.filter(
        (el) => el.getAttribute('data-flx') === 'channel.reply-preview.replied-text-content'
      );
      let pick = precise[0];
      if (!pick) pick = list.find((el) => !el.querySelector(FLUXER_QUOTE)) || list[0];
      if (pick) out.push(pick);
    }
    return out;
  }

  /** 同一消息行里只保留当前正文的译文，清掉包装层留下的重复块 */
  function dedupeFluxerRow(content) {
    const row = content.closest('[data-flx-message-id]');
    if (!row) return;
    row.querySelectorAll('.' + TRANS_CLS).forEach((n) => {
      if (!content.contains(n)) n.remove();
    });
  }

  function fluxerScan(force = false) {
    if (!alive) return;
    if (!force && !settings.enabled) return;
    for (const c of fluxerContents()) {
      // React 重渲染可能移除译文节点但状态仍是 done，这里复位后重译
      if (!c.querySelector('.' + TRANS_CLS) && c.dataset.dxtState === 'done') {
        delete c.dataset.dxtState;
        delete c.dataset.dxtFailAt;
        delete c.dataset.dxtFails;
      }
      processContentEl(c, force);
    }
    // 引用预览（被引用消息正文）
    for (const q of fluxerQuotes()) {
      if (!q.querySelector('.' + QUOTE_TRANS_CLS) && q.dataset.dxtqState === 'done') {
        delete q.dataset.dxtqState;
      }
      processFluxerQuote(q, force);
    }
    // 论坛 / 帖子列表（卡片式，不是消息行）
    fluxerPostScan(force);
    // 左侧频道列表（Fluxer 侧边栏登录后才渲染，用持续轮询兜住）
    if (settings.channelTranslate) {
      fluxerChannelScan(force);
      ensureFluxerChannelPolling();
    }
  }

  /* ---------------- Twitch 直播弹幕 ---------------- */

  function twitchRows() {
    return Array.from(document.querySelectorAll(TWITCH_ROW));
  }

  /**
   * 取一条弹幕的正文：把这一行里所有文本片段按顺序拼起来。
   * Twitch 会把一句话按表情/徽章切成多个 span，逐 span 翻会出现半句译文。
   */
  function extractTwitchText(row) {
    if (!row) return '';
    const clone = row.cloneNode(true);
    // 去掉用户名、徽章、时间、按钮、表情图，避免人名和图片混进正文
    clone.querySelectorAll('.' + TRANS_CLS).forEach((n) => n.remove());
    clone.querySelectorAll(TWITCH_USER).forEach((n) => n.remove());
    clone.querySelectorAll(TWITCH_SKIP).forEach((n) => n.remove());
    const parts = Array.from(clone.querySelectorAll(TWITCH_TEXT))
      .map((n) => (n.textContent || '').replace(/\s+/g, ' '))
      .filter(Boolean);
    let text = parts.length
      ? parts.join('')
      : (clone.textContent || '').replace(/\s+/g, ' ');
    return text.replace(/\s+/g, ' ').trim();
  }

  /** 译文挂在弹幕行末尾，不塞进正文节点里 */
  function twitchHostFor(row) {
    const body = row.querySelector('[data-a-target="chat-line-message-body"]');
    return body || row;
  }

  async function processTwitchRow(row, force = false) {
    if (!alive || !row || !row.isConnected) return;
    if (!force && !settings.enabled) return;
    if (row.querySelector('.' + TRANS_CLS)) return;
    if (row.dataset.dxtState === 'busy' || row.dataset.dxtState === 'done') return;
    if (row.dataset.dxtState === 'skip') return;

    const text = extractTwitchText(row);
    if (!text || !shouldTranslate(text)) {
      row.dataset.dxtState = 'skip';
      return;
    }
    // 规则：命中 -user: / -channel: / -关键词 就跳过
    // 注意先把开关判断放前面：authorOf() 要跑 5 次 querySelector，
    // 规则没开（默认）时不该每条消息都白算一遍
    if (settings.rulesEnabled && ruleVerdict(rowContext(text, authorOf(row))) === 'deny') {
      row.dataset.dxtState = 'skip';
      return;
    }

    const gen = generation;
    const priority = isVisible(row);
    row.dataset.dxtState = 'busy';
    row.dataset.dxtBusyAt = String(Date.now());
    try {
      const res = await requestTranslation(text, priority);
      if (!alive || gen !== generation) return;
      if (!res || !res.ok) {
        row.dataset.dxtState = 'fail';
        row.dataset.dxtFailAt = String(Date.now());
        row.dataset.dxtFails = String(Number(row.dataset.dxtFails || 0) + 1);
        onFailure((res && res.error) || '翻译失败');
        return;
      }
      const translated = String(res.text || '').trim();
      if (!translated || normalize(translated) === normalize(text)) {
        row.dataset.dxtState = 'done';
        return;
      }
      // 保留弹幕的原始分段，在尾部单独挂译文
      const host = twitchHostFor(row);
      const wrap = makeTransBlock(text, translated, res.lang);
      wrap.classList.add('dxt-twitch-trans');
      host.appendChild(wrap);
      row.dataset.dxtState = 'done';
      delete row.dataset.dxtFails;
      consecutiveFailures = 0;
      stats.translated++;
      updateFab();
      if (stats.failed > 0) {
        stats.failed = 0;
        recoverFailedMessages();
      }
    } catch (e) {
      row.dataset.dxtState = 'fail';
      row.dataset.dxtFailAt = String(Date.now());
      row.dataset.dxtFails = String(Number(row.dataset.dxtFails || 0) + 1);
      onFailure(String((e && e.message) || e));
    }
  }

  function twitchScan(force = false) {
    if (!alive) return;
    if (!force && !settings.enabled) return;
    const rows = twitchRows();
    const todo = rows.filter((r) => {
      const st = r.dataset.dxtState;
      return st !== 'busy' && st !== 'done' && st !== 'skip';
    });
    // 可见的优先，其余下一轮再补（弹幕滚动快，这里不需要攒太多）
    const visible = [];
    const rest = [];
    for (const r of todo) (isVisible(r) ? visible : rest).push(r);

    let budget = SCAN_BUDGET;
    for (const r of visible) {
      if (budget <= 0) break;
      budget--;
      processTwitchRow(r, force);
    }
    for (const r of rest) {
      if (budget <= 0) break;
      budget--;
      processTwitchRow(r, force);
    }
  }

  /* ---------------- YouTube 直播聊天 ---------------- */

  function youtubeRows() {
    return Array.from(document.querySelectorAll(YOUTUBE_ROW));
  }

  /** 取一条聊天消息的正文：只取 #message，作者名/头像/时间/徽章都在外面 */
  function extractYouTubeText(row) {
    if (!row) return '';
    const msg = row.querySelector(YOUTUBE_TEXT);
    if (!msg) return '';
    const clone = msg.cloneNode(true);
    clone.querySelectorAll(YOUTUBE_SKIP).forEach((n) => n.remove());
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  async function processYouTubeRow(row, force = false) {
    if (!alive || !row || !row.isConnected) return;
    if (!force && !settings.enabled) return;
    if (row.querySelector('.' + TRANS_CLS)) return;
    if (row.dataset.dxtState === 'busy' || row.dataset.dxtState === 'done') return;
    if (row.dataset.dxtState === 'skip') return;

    const msg = row.querySelector(YOUTUBE_TEXT);
    if (!msg) {
      row.dataset.dxtState = 'skip';
      return;
    }
    const text = extractYouTubeText(row);
    if (!text || !shouldTranslate(text)) {
      row.dataset.dxtState = 'skip';
      return;
    }
    if (ruleVerdict(rowContext(text, authorOf(row))) === 'deny') {
      row.dataset.dxtState = 'skip';
      return;
    }

    const gen = generation;
    const priority = isVisible(row);
    row.dataset.dxtState = 'busy';
    row.dataset.dxtBusyAt = String(Date.now());
    try {
      const res = await requestTranslation(text, priority);
      if (!alive || gen !== generation) return;
      if (!res || !res.ok) {
        row.dataset.dxtState = 'fail';
        row.dataset.dxtFailAt = String(Date.now());
        row.dataset.dxtFails = String(Number(row.dataset.dxtFails || 0) + 1);
        onFailure((res && res.error) || '翻译失败');
        return;
      }
      const translated = String(res.text || '').trim();
      if (!translated || normalize(translated) === normalize(text)) {
        row.dataset.dxtState = 'done';
        return;
      }
      // 译文插在 #message 后面（同一容器内）
      const host = msg.parentElement || row;
      const wrap = makeTransBlock(text, translated, res.lang);
      wrap.classList.add('dxt-yt-trans');
      host.insertBefore(wrap, msg.nextSibling);
      row.dataset.dxtState = 'done';
      delete row.dataset.dxtFails;
      consecutiveFailures = 0;
      stats.translated++;
      updateFab();
      if (stats.failed > 0) {
        stats.failed = 0;
        recoverFailedMessages();
      }
    } catch (e) {
      row.dataset.dxtState = 'fail';
      row.dataset.dxtFailAt = String(Date.now());
      row.dataset.dxtFails = String(Number(row.dataset.dxtFails || 0) + 1);
      onFailure(String((e && e.message) || e));
    }
  }

  function youtubeScan(force = false) {
    if (!alive) return;
    if (!force && !settings.enabled) return;
    const rows = youtubeRows();
    const todo = rows.filter((r) => {
      const st = r.dataset.dxtState;
      return st !== 'busy' && st !== 'done' && st !== 'skip';
    });
    const visible = [];
    const rest = [];
    for (const r of todo) (isVisible(r) ? visible : rest).push(r);

    let budget = SCAN_BUDGET;
    for (const r of visible) {
      if (budget <= 0) break;
      budget--;
      processYouTubeRow(r, force);
    }
    for (const r of rest) {
      if (budget <= 0) break;
      budget--;
      processYouTubeRow(r, force);
    }
  }

  /* ---------------- 主播字幕（读 YouTube 的 CC 字幕 → 翻译 → 字幕条） ---------------- */
  // 不抓音频、不调用语音识别：直接读播放器已经渲染出来的字幕节点。
  // 这样零成本、零额外权限，代价是需要主播/YouTube 那边已经开着字幕。

  const YT_CAPTION_SEG = '.ytp-caption-segment';
  const YT_CAPTION_WIN = '.caption-window';
  const YT_SUBTITLE_ID = 'dxt-subtitle';

  const SUBTITLE_POLL_MS = 300; // 轮询字幕变化
  const SUBTITLE_SETTLE_MS = 700; // 文本停止变化多久才翻（避免逐词抖动）
  const SUBTITLE_HIDE_MS = 8000; // 多久没有新字幕就收起
  const SUBTITLE_GROW_MS = 1200; // 文本还在增长（同一句没说）时多等一会儿
  const SUBTITLE_MIN_LEN = 2;

  let subtitleEl = null;
  let subtitleHideTimer = null;
  let captionTimer = null;
  let captionLastText = '';
  let captionChangeAt = 0;
  let captionLastSeen = 0;
  let captionLastTranslated = '';
  // 上一句的译文。字幕没变化时直接复用它重新显示，不用再请求一次
  let captionLastResult = '';
  let captionCcTried = false;
  let captionCcStartAt = 0;
  // 开启 CC 的重试状态：只点一次的话，播放器没准备好时点了也没用，
  // 之后就永久放弃，表现为「字幕一直不出来」
  let captionCcAttempts = 0;
  let captionEverSeen = false;
  const CC_MAX_ATTEMPTS = 3;
  const CC_RETRY_MS = 4000;

  /** 读当前显示的字幕文本；YouTube 切句时会短暂保留上一句，所以取最后一个有文字的窗口 */
  function readCaptionText() {
    const wins = document.querySelectorAll(YT_CAPTION_WIN);
    if (wins.length) {
      for (let i = wins.length - 1; i >= 0; i--) {
        const segs = wins[i].querySelectorAll(YT_CAPTION_SEG);
        const parts = [];
        for (const seg of segs) {
          const t = (seg.textContent || '').replace(/\s+/g, ' ').trim();
          if (t) parts.push(t);
        }
        const txt = parts.join(' ').trim();
        if (txt) return txt;
      }
      return '';
    }
    // 兜底：没有 .caption-window 包裹时直接读片段
    const parts = [];
    for (const seg of document.querySelectorAll(YT_CAPTION_SEG)) {
      const t = (seg.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) parts.push(t);
    }
    return parts.join(' ').trim();
  }

  /** 字幕条位置：贴在视频画面底部中间（找不到播放器就退回视口底部） */
  function subtitlePosition() {
    const player = document.querySelector('.html5-video-player');
    if (player) {
      const r = player.getBoundingClientRect();
      if (r.width > 80 && r.height > 80) {
        return {
          left: r.left + r.width / 2,
          bottom: Math.max(24, window.innerHeight - r.bottom + 72),
          maxWidth: Math.min(r.width * 0.92, 1100),
        };
      }
    }
    return { left: window.innerWidth / 2, bottom: 90, maxWidth: Math.min(window.innerWidth * 0.86, 1100) };
  }

  function ensureSubtitleEl() {
    if (subtitleEl && subtitleEl.isConnected) return subtitleEl;
    subtitleEl = document.createElement('div');
    subtitleEl.id = YT_SUBTITLE_ID;
    subtitleEl.setAttribute('role', 'status');
    subtitleEl.setAttribute('aria-live', 'polite');
    const orig = document.createElement('div');
    orig.className = 'dxt-sub-orig';
    const trans = document.createElement('div');
    trans.className = 'dxt-sub-trans';
    subtitleEl.append(orig, trans);
    document.body.appendChild(subtitleEl);
    return subtitleEl;
  }

  function showSubtitle(original, translated) {
    const box = ensureSubtitleEl();
    const pos = subtitlePosition();
    box.style.left = pos.left + 'px';
    box.style.bottom = pos.bottom + 'px';
    box.style.maxWidth = pos.maxWidth + 'px';
    box.querySelector('.dxt-sub-orig').textContent = settings.subtitleShowOriginal ? original : '';
    box.querySelector('.dxt-sub-orig').style.display = settings.subtitleShowOriginal ? '' : 'none';
    box.querySelector('.dxt-sub-trans').textContent = translated;
    box.classList.add('dxt-sub-visible');
    // 我们的字幕条已经在显示了，就暂时藏掉播放器自带的那行 CC，
    // 否则两行文字叠在一起。字幕条一收起就恢复，不会永久改动页面。
    document.documentElement.classList.add('dxt-sub-on');
    clearTimeout(subtitleHideTimer);
    subtitleHideTimer = setTimeout(hideSubtitle, SUBTITLE_HIDE_MS);
  }

  function hideSubtitle() {
    clearTimeout(subtitleHideTimer);
    subtitleHideTimer = null;
    if (subtitleEl) subtitleEl.classList.remove('dxt-sub-visible');
    document.documentElement.classList.remove('dxt-sub-on');
  }

  function removeSubtitle() {
    hideSubtitle();
    document.documentElement.classList.remove('dxt-sub-on');
    if (subtitleEl) {
      subtitleEl.remove();
      subtitleEl = null;
    }
    captionLastText = '';
    captionLastTranslated = '';
    captionLastResult = '';
    captionLastSeen = 0;
  }

  /** 没有字幕时，尝试点一次播放器的 CC 按钮（只点一次，避免和用户抢） */
  /** 播放器上的 CC 按钮（找不到返回 null） */
  function ccButton() {
    try {
      return document.querySelector('.ytp-subtitles-button');
    } catch {
      return null;
    }
  }

  /**
   * 没字幕时尝试打开 CC。
   *
   * 以前只点一次：播放器还没准备好、或那一下没生效，就永久放弃，
   * 表现为「字幕一直不出来」。现在最多试 3 次（间隔 4 秒），
   * 一旦真的读到字幕就彻底停手，不会和用户抢开关。
   */
  function maybeEnableCC() {
    if (!settings.subtitleAutoCC) return;
    if (captionEverSeen) return; // 已经有字幕了，不用管
    if (captionCcAttempts >= CC_MAX_ATTEMPTS) return; // 试满就停，避免反复骚扰播放器
    if (!captionCcStartAt) captionCcStartAt = Date.now();
    if (Date.now() - captionCcStartAt < CC_RETRY_MS) return; // 先给播放器自己出现字幕的机会
    const btn = ccButton();
    if (!btn) return;
    captionCcTried = true;
    if (btn.getAttribute('aria-pressed') === 'true') {
      // 已经开着，只是还没吐字幕：什么都不用点，等下一轮
      captionCcStartAt = Date.now();
      return;
    }
    captionCcAttempts++;
    captionCcStartAt = Date.now(); // 下一次重试再等一个间隔
    try {
      btn.click();
    } catch {
      /* ignore */
    }
  }

  async function translateCaption(text) {
    if (!text || text.length < SUBTITLE_MIN_LEN) return;
    if (!shouldTranslate(text)) return;
    const gen = generation;
    let res = null;
    try {
      res = await requestTranslation(text, true);
    } catch {
      return;
    }
    if (!alive || gen !== generation) return;
    if (!res || !res.ok) return;
    const translated = String(res.text || '').trim();
    if (!translated || normalize(translated) === normalize(text)) return;
    captionLastResult = translated;
    showSubtitle(text, translated);
  }

  function tickCaption() {
    if (!alive || !isYouTube()) return;
    if (!settings.subtitleEnabled) {
      // 主播语音也会用这条字幕条，两个开关都关掉才清
      if (!settings.speechEnabled && subtitleEl) removeSubtitle();
      return;
    }
    if (document.visibilityState === 'hidden') return;

    const now = Date.now();
    const text = readCaptionText();

    if (!text) {
      if (captionLastSeen && now - captionLastSeen > SUBTITLE_HIDE_MS) hideSubtitle();
      maybeEnableCC();
      return;
    }

    captionLastSeen = now;
    captionCcTried = true; // 已经有字幕了，不用再点 CC
    captionEverSeen = true;
    if (text !== captionLastText) {
      captionLastText = text;
      captionChangeAt = now;
    }

    // 等文本稳定下来再翻，避免「主播说到一半」就发请求。
    //
    // 直播字幕是逐词增长的：「Hey」「Hey everyone」「Hey everyone, welcome」
    // 是同一句话的三个中间态。如果新文本只是上一句的前缀延伸，说明话还没说完，
    // 就多等一会儿（SUBTITLE_GROW_MS），省掉中间态的请求，字幕也不闪。
    const prev = captionLastTranslated || '';
    const growing =
      !!prev &&
      text.length > prev.length &&
      text.toLowerCase().startsWith(prev.toLowerCase());
    const need = growing ? SUBTITLE_GROW_MS : SUBTITLE_SETTLE_MS;
    const settled = now - captionChangeAt >= need;
    const ended = /[.!?。！？…]\s*$/.test(text);
    // 句子已经很长、或已经等够久了，就别再等了（避免长句一直不翻）
    const impatient = now - captionChangeAt >= SUBTITLE_GROW_MS * 2 || text.length > 180;
    if (!settled && !ended && !impatient) return;

    if (text === captionLastTranslated) {
      // 字幕还在屏幕上、只是文字没变（直播里很常见：一句话停在那里，或主播停顿）。
      // 这里不能直接 return —— showSubtitle 设的自动收起计时器没人续期，
      // 字幕条会在 8 秒后自己消失，而播放器的 CC 还显示着（实测就是这样丢的）。
      if (subtitleEl && subtitleEl.classList.contains('dxt-sub-visible')) {
        clearTimeout(subtitleHideTimer);
        subtitleHideTimer = setTimeout(hideSubtitle, SUBTITLE_HIDE_MS);
      } else if (captionLastResult) {
        // 之前收起过（或刚切回来），直接复用上次译文重新显示，不再发请求
        showSubtitle(text, captionLastResult);
      }
      return;
    }

    captionLastTranslated = text;
    translateCaption(text);
  }

  function startCaptionPolling() {
    if (captionTimer || !isYouTube()) return;
    captionTimer = setInterval(tickCaption, SUBTITLE_POLL_MS);
    // 窗口变化时把字幕条重新贴到视频底部
    window.addEventListener('resize', () => {
      if (!subtitleEl || !subtitleEl.classList.contains('dxt-sub-visible')) return;
      const pos = subtitlePosition();
      subtitleEl.style.left = pos.left + 'px';
      subtitleEl.style.bottom = pos.bottom + 'px';
      subtitleEl.style.maxWidth = pos.maxWidth + 'px';
    });
  }

  /* ---------------- 主播语音（抓页面音轨 → 语音识别 → 字幕条） ---------------- */
  // 和「读 CC 字幕」不同，这条链路是自己听声音：
  //   页面里的 <video>/<audio> → WebAudio 取 PCM → 按静音切句 → WAV → 后台送 ASR
  // 之所以在页面里抓而不是 tabCapture：不用额外权限，也不用 offscreen 文档；
  // 代价是如果站点已经把这个媒体元素接进自己的 WebAudio 图，我们就接不上（会给出提示）。

  const SPEECH_RATE = 16000; // 送 ASR 的采样率，WAV 单声道
  const SPEECH_FRAME = 4096; // ScriptProcessor 的缓冲区大小
  const SPEECH_SILENCE_RMS = 0.012; // 静音阈值
  const SPEECH_SILENCE_MS = 700; // 静音多久算一句说完
  const SPEECH_MAX_MS = 9000; // 单段上限
  const SPEECH_MIN_MS = 1200; // 太短不发
  const SPEECH_ASR_TIMEOUT_MS = 45000;

  let speechMode = ''; // '' | 'element'（页面内接管） | 'tab'（tabCapture 兜底）
  const asrStats = { calls: 0, ok: 0, fail: 0, lastError: '', lastText: '' };
  let asrWarned = false;
  let speechPeakRms = 0; // 采到的最大音量，用来判断「是不是一路静音」
  let speechVoiced = 0; // 有声帧数
  let speechSilentTimer = null;
  let speechCtx = null;
  let speechNode = null;
  let speechSrc = null;
  let speechSeg = null;
  let speechMedia = null;
  let speechSending = 0; // 正在识别的段数，避免堆积

  function audioLib() {
    return window.DXT_AUDIO || null;
  }

  /**
   * 媒体资源是不是跨域的。
   * 跨域且没开 CORS 时，Web Audio 的 MediaElementSource 会输出静音（规范行为），
   * 所以这种情况不该走「页面内接管」，直接用 tabCapture。
   */
  function isCrossOriginMedia(el) {
    if (!el) return false;
    const src = el.currentSrc || el.src || '';
    if (!src) return false;
    try {
      const u = new URL(src, location.href);
      if (u.protocol === 'blob:' || u.protocol === 'data:') return false;
      return u.origin !== location.origin;
    } catch {
      return false;
    }
  }

  /** 找页面上正在播的媒体元素（YouTube / Twitch 的 <video> 都在主文档里） */
  function findSpeakingMedia() {
    const list = Array.from(document.querySelectorAll('video, audio'));
    let best = null;
    let bestScore = -1;
    for (const el of list) {
      const r = el.getBoundingClientRect();
      if (r.width < 60 || r.height < 40) continue;
      let score = r.width * r.height;
      if (el.paused) score *= 0.2;
      if (el.muted) score *= 0.2;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  /** 只断开采集节点；音频图本身留着，下次开开关可以直接复用 */
  function detachSpeechNode() {
    try {
      if (speechNode) {
        speechNode.onaudioprocess = null;
        speechNode.disconnect();
      }
    } catch {
      /* ignore */
    }
    speechNode = null;
    speechSeg = null;
    speechSending = 0;
  }

  /** 彻底收掉音频图（换媒体元素、或接管失败时才用） */
  async function teardownSpeechContext() {
    clearTimeout(speechSilentTimer);
    speechSilentTimer = null;
    detachSpeechNode();
    try {
      if (speechCtx && speechCtx.state !== 'closed') await speechCtx.close();
    } catch {
      /* ignore */
    }
    speechCtx = null;
    speechSrc = null;
    speechMedia = null;
    speechMode = '';
  }

  async function stopSpeech() {
    clearTimeout(speechSilentTimer);
    speechSilentTimer = null;
    await stopTabSpeech();
    detachSpeechNode();
    speechMode = '';
    // 故意不关 speechCtx、也不断开 speechSrc：
    // 同一个媒体元素只能建一次 MediaElementSource，关掉 context 会让它彻底静音，
    // 而且下次开开关就无法再接管（只能退回 tabCapture）。留着音频图最稳。
  }

  async function sendSpeechChunk(samples) {
    const lib = audioLib();
    if (!lib || !samples || !samples.length) return;
    if (speechSending >= 2) return; // 后台还没消化完，丢掉这段，避免越积越多
    speechSending++;
    try {
      const wav = lib.encodeWav(samples, SPEECH_RATE);
      const b64 = lib.toBase64(wav);
      const res = await new Promise((resolve) => {
        let done = false;
        const finish = (v) => {
          if (done) return;
          done = true;
          resolve(v);
        };
        const timer = setTimeout(() => finish({ ok: false, error: '语音识别超时' }), SPEECH_ASR_TIMEOUT_MS);
        try {
          chrome.runtime.sendMessage({ type: 'asr', b64 }, (r) => {
            clearTimeout(timer);
            if (chrome.runtime.lastError) {
              finish({ ok: false, error: chrome.runtime.lastError.message || '后台无响应' });
              return;
            }
            finish(r && typeof r === 'object' ? r : { ok: false, error: '后台无响应' });
          });
        } catch {
          clearTimeout(timer);
          finish({ ok: false, error: '扩展已更新，请刷新页面' });
        }
      });
      if (!alive || !settings.speechEnabled) return; // 已关掉开关，丢弃迟到的结果
      asrStats.calls++;
      if (!res || !res.ok) {
        asrStats.fail++;
        asrStats.lastError = String((res && res.error) || '未知错误');
        // 只提示一次，避免每句都弹
        if (!asrWarned) {
          asrWarned = true;
          toast('语音识别失败：' + asrStats.lastError.slice(0, 80));
        }
        return;
      }
      if (!res.text) {
        asrStats.fail++;
        asrStats.lastError = '识别结果为空';
        return;
      }
      asrStats.ok++;
      asrStats.lastText = String(res.text).slice(0, 60);
      asrWarned = false;
      onSpeechText(res.text);
    } finally {
      speechSending--;
    }
  }

  /** 识别出的一句话：翻译后贴到字幕条（复用 CC 字幕那套渲染） */
  async function onSpeechText(text) {
    const t = String(text || '').trim();
    if (!t || t.length < 2) return;
    if (!shouldTranslate(t)) return;
    const gen = generation;
    let res = null;
    try {
      res = await requestTranslation(t, true);
    } catch {
      return;
    }
    if (!alive || gen !== generation) return;
    if (!res || !res.ok) return;
    const translated = String(res.text || '').trim();
    if (!translated || normalize(translated) === normalize(t)) return;
    showSubtitle(t, translated);
  }

  /** 兜底：让后台用 tabCapture 抓这个标签页的音频（页面内接管失败时用） */
  async function startTabSpeech() {
    const res = await new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        resolve(v);
      };
      const timer = setTimeout(() => finish({ ok: false, error: '抓取标签页音频超时' }), 20000);
      try {
        chrome.runtime.sendMessage({ type: 'tab-audio-start' }, (r) => {
          clearTimeout(timer);
          if (chrome.runtime.lastError) {
            finish({ ok: false, error: chrome.runtime.lastError.message || '后台无响应' });
            return;
          }
          finish(r && typeof r === 'object' ? r : { ok: false, error: '后台无响应' });
        });
      } catch {
        clearTimeout(timer);
        finish({ ok: false, error: '扩展已更新，请刷新页面' });
      }
    });
    if (res && res.ok) {
      speechMode = 'tab';
      return { ok: true, mode: 'tab' };
    }
    return res || { ok: false, error: '抓取标签页音频失败' };
  }

  async function stopTabSpeech() {
    if (speechMode !== 'tab') return;
    speechMode = '';
    try {
      chrome.runtime.sendMessage({ type: 'tab-audio-stop' }, () => void chrome.runtime.lastError);
    } catch {
      /* ignore */
    }
  }

  async function startSpeech() {
    if (speechNode) return { ok: true }; // 已经在采了

    // 语音识别接口多半在本机 / 局域网，需要单独授权；这里借用户的点击顺手要一次
    await refreshOriginPerm();
    if (originPermState === false) {
      const ok = await ensureOriginPermission(settings.asrBase);
      originPermState = ok;
      if (!ok) {
        toast('需要授权访问 ' + settings.asrBase + ' 才能做语音识别（可到设置页保存一次触发授权）');
      }
    }
    if (speechMode === 'tab') return { ok: true };
    const lib = audioLib();
    if (!lib) return { ok: false, error: '音频模块未加载，请刷新页面' };
    const el = findSpeakingMedia();
    if (!el) return { ok: false, error: '没找到正在播放的视频/音频' };

    // 跨域媒体走页面内接管只会拿到静音，直接改用标签页音频
    if (isCrossOriginMedia(el)) {
      const viaTab = await startTabSpeech();
      if (viaTab && viaTab.ok) return viaTab;
      return {
        ok: false,
        error:
          '这个站点的视频是跨域资源，页面内拿不到声音；改用标签页音频也没成功：' +
          ((viaTab && viaTab.error) || '未知原因'),
      };
    }

    let ctx = null;
    try {
      // 同一个媒体元素只允许建一次 MediaElementSource。
      // 元素没变、音频图还在，就复用它，只重新接采集节点。
      const reusable = speechCtx && speechSrc && speechMedia === el && speechCtx.state !== 'closed';
      if (reusable) {
        ctx = speechCtx;
        if (ctx.state === 'suspended') await ctx.resume();
      } else {
        await teardownSpeechContext(); // 换了元素：先把旧的收掉
        const AC = window.AudioContext || window.webkitAudioContext;
        ctx = new AC({ sampleRate: SPEECH_RATE });
        if (ctx.state === 'suspended') await ctx.resume();
        const src = ctx.createMediaElementSource(el);
        // 抓到的声音还要放回扬声器，否则用户会听不到（只在首次接管时接一次）
        src.connect(ctx.destination);
        speechCtx = ctx;
        speechSrc = src;
        speechMedia = el;
      }
      const node = ctx.createScriptProcessor(SPEECH_FRAME, 1, 1);
      speechSrc.connect(node);
      node.connect(ctx.destination);

      const seg = lib.createSegmenter({
        silenceRms: SPEECH_SILENCE_RMS,
        silenceMs: SPEECH_SILENCE_MS,
        maxMs: SPEECH_MAX_MS,
        minMs: SPEECH_MIN_MS,
      });
      const frameMs = (SPEECH_FRAME / SPEECH_RATE) * 1000;
      speechPeakRms = 0;
      speechVoiced = 0;
      node.onaudioprocess = (ev) => {
        if (!settings.speechEnabled) return;
        const buf = ev.inputBuffer.getChannelData(0);
        const rms = lib.rmsOf(buf);
        if (rms > speechPeakRms) speechPeakRms = rms;
        if (rms >= SPEECH_SILENCE_RMS) speechVoiced++;
        const done = seg.push(new Float32Array(buf), rms, frameMs);
        if (done) sendSpeechChunk(done);
      };

      speechNode = node;
      speechSeg = seg;
      speechMode = 'element';

      // 有些页面媒体看着是同源、实际音频仍被静音（或根本没声音）。
      // 6 秒内一帧都没超过阈值，就自动改用标签页音频，不让用户干等。
      clearTimeout(speechSilentTimer);
      speechSilentTimer = setTimeout(async () => {
        if (!alive || speechMode !== 'element' || !settings.speechEnabled) return;
        if (speechVoiced > 0) return; // 采到声音了，正常
        toast('页面内没采到声音，正在改用标签页音频…');
        await stopSpeech();
        const viaTab = await startTabSpeech();
        if (!viaTab || !viaTab.ok) {
          toast('改用标签页音频也失败了：' + ((viaTab && viaTab.error) || '未知原因'));
        }
      }, 6000);

      return { ok: true, mode: 'element' };
    } catch (e) {
      // 采集节点没接上：只断开采集，别把音频图也关掉（关掉可能让视频静音）
      detachSpeechNode();
      if (!speechSrc) {
        await teardownSpeechContext();
        // 这次新建的 context 没被采用，关掉避免泄漏
        try {
          if (ctx && ctx !== speechCtx && ctx.state !== 'closed') await ctx.close();
        } catch {
          /* ignore */
        }
      }
      const msg = String((e && e.message) || e);
      // 常见原因：站点已经把这个媒体元素接进了自己的 WebAudio 图。
      // 这时自动退回 tabCapture（需要用户刚操作过扩展）。
      const fallback = await startTabSpeech();
      if (fallback && fallback.ok) return fallback;
      return {
        ok: false,
        error:
          '无法接管该页面的音轨（' + msg + '）；改用标签页音频也没成功：' +
          ((fallback && fallback.error) || '未知原因'),
      };
    }
  }

  /* ---------------- Fluxer 论坛 / 帖子列表 ---------------- */

  /** 找出帖子卡片：优先按 data-flx 命名，找不到再用结构兜底 */
  function fluxerPostCards() {
    const byFlx = Array.from(document.querySelectorAll(FLUXER_POST_CARD)).filter(
      (el) =>
        !el.closest(FLUXER_ROW) &&
        !el.querySelector(FLUXER_CONTENT) &&
        // 只取最外层：标题/摘要元素本身也带 post 字样，不能各算一张卡
        !(el.parentElement && el.parentElement.closest(FLUXER_POST_CARD))
    );
    if (byFlx.length) return byFlx;
    return [];
  }

  /** 卡片内要翻译的文本节点：标题 + 摘要 */
  function fluxerPostTargets(card) {
    const out = [];
    const push = (el) => {
      if (!el || out.includes(el)) return;
      if (el.closest(FLUXER_POST_SKIP)) return;
      if (el.dataset.dxtPostDone === '1') return;
      out.push(el);
    };
    card.querySelectorAll(FLUXER_POST_TITLE).forEach(push);

    // 摘要：优先纯正文节点；没有时退回「作者 + 正文」节点，并在翻译前剥掉作者名
    const bodies = Array.from(card.querySelectorAll(FLUXER_POST_BODY));
    if (bodies.length) {
      bodies.forEach(push);
    } else {
      card.querySelectorAll(FLUXER_POST_PREVIEW).forEach(push);
    }

    // 结构兜底：data-flx 没按预期命名时，取「叶子节点里的长文本」。
    // 作者名/计数/时间都很短，长度门槛能挡掉大部分误伤。
    if (!out.length) {
      for (const el of card.querySelectorAll('div, span, p, h1, h2, h3, h4')) {
        if (el.children.length) continue;
        if (el.closest(FLUXER_POST_SKIP)) continue;
        const t = (el.textContent || '').trim();
        if (t.length < 12) continue;
        if (countLetters(t) < 8) continue;
        push(el);
        if (out.length >= 4) break;
      }
    }
    return out;
  }

  async function processFluxerPostCard(card, force = false) {
    if (!alive || !card || !card.isConnected) return;
    if (!force && !settings.enabled) return;
    if (card.dataset.dxtPostState === 'busy') return;

    const targets = fluxerPostTargets(card);
    if (!targets.length) {
      card.dataset.dxtPostState = 'skip';
      return;
    }
    card.dataset.dxtPostState = 'busy';
    try {
      for (const el of targets) {
        if (!el.isConnected) continue;
        let text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        // card-preview 里作者名和正文在同一行：把开头的作者名去掉，避免译文混入人名
        const authorEl = card.querySelector('[data-flx*="author"]');
        const author = authorEl ? (authorEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
        if (author && text.startsWith(author)) {
          text = text.slice(author.length).replace(/^[\s:：\-–—]+/, '').trim();
        }
        if (!text || !shouldTranslate(text)) continue;
        const res = await requestTranslation(text, true);
        if (!alive || !res || !res.ok) continue;
        const translated = String(res.text || '').trim();
        if (!translated || normalize(translated) === normalize(text)) continue;
        // 卡片里的文字常常有行数截断（line-clamp），译文要插到目标元素「后面」，
        // 不能塞进目标内部（会被裁掉），也不能用 render（会误删同级的另一段译文）
        const host = el.parentElement || el;
        el.dataset.dxtPostDone = '1';
        const post = makeTransBlock(text, translated, res.lang);
        post.classList.add('dxt-post-trans');
        host.insertBefore(post, el.nextSibling);
      }
      card.dataset.dxtPostState = 'done';
    } catch {
      card.dataset.dxtPostState = 'skip';
    }
  }

  function fluxerPostScan(force = false) {
    const cards = fluxerPostCards();
    for (const card of cards) {
      if (!force && card.dataset.dxtPostState === 'done') continue;
      if (card.dataset.dxtPostState === 'skip' && !force) continue;
      processFluxerPostCard(card, force);
    }
  }

  async function processFluxerQuote(q, force = false) {
    if (!alive || !q || !q.isConnected) return;
    if (q.querySelector('.' + QUOTE_TRANS_CLS)) return;
    const st = q.dataset.dxtqState;
    if (st === 'busy' || st === 'done' || st === 'skip') return;
    if (!force && !settings.enabled) return;
    const text = extractText(q);
    if (!text) {
      q.dataset.dxtqState = 'skip';
      return;
    }
    if (settings.skipSameLang !== false && isSameLanguage(text)) {
      q.dataset.dxtqState = 'skip';
      return;
    }
    q.dataset.dxtqState = 'busy';
    try {
      const res = await requestTranslation(text, true);
      if (!alive) return;
      if (res && res.ok && res.text && !sameTextClient(res.text, text)) {
        renderQuote(q, text, res.text);
        q.dataset.dxtqState = 'done';
      } else {
        q.dataset.dxtqState = 'skip';
      }
    } catch {
      q.dataset.dxtqState = 'skip';
    }
  }

  /* ---------------- 引用消息（回复）翻译 ---------------- */

  /** 去掉「回复 @某人」这类 UI 前缀，只保留可翻译的引用内容 */
  function quoteBodyText(t) {
    return t
      .replace(/^\s*(回复|回应|Replying to|Reply to|Answered)\s*/i, '')
      .replace(/@[\w.\-\u4e00-\u9fff]+/g, '')
      .replace(/^[:：\-–—\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function processQuote(q, force = false) {
    if (!alive || !q || !q.isConnected) return;
    // 引用区里如果还有独立的 message-content 节点（被引用消息正文），交给内容节点处理
    if (q.querySelector(CONTENT_SEL)) return;
    if (q.querySelector('.' + QUOTE_TRANS_CLS)) return;
    const st = q.dataset.dxtqState;
    if (st === 'busy' || st === 'done' || st === 'skip') return;
    if (!force && !settings.enabled) return;

    const text = extractText(q);
    if (!text) {
      q.dataset.dxtqState = 'skip';
      return;
    }
    const body = quoteBodyText(text);
    // 只有「回复 @某人」这类提示语时不翻译
    if (countLetters(body) < 6) {
      q.dataset.dxtqState = 'skip';
      return;
    }
    if (settings.skipSameLang !== false && isSameLanguage(body)) {
      q.dataset.dxtqState = 'skip';
      return;
    }

    const gen = generation;
    q.dataset.dxtqState = 'busy';
    try {
      const res = await requestTranslation(body, false);
      if (!alive || gen !== generation) return;
      if (!res || !res.ok) {
        q.dataset.dxtqState = 'skip';
        return;
      }
      const translated = String(res.text || '').trim();
      if (!translated || normalize(translated) === normalize(body)) {
        q.dataset.dxtqState = 'done';
        return;
      }
      const span = document.createElement('span');
      span.className = QUOTE_TRANS_CLS;
      span.textContent = '译 ' + translated;
      span.title = '引用消息的翻译';
      q.appendChild(span);
      q.dataset.dxtqState = 'done';
    } catch {
      q.dataset.dxtqState = 'skip';
    }
  }

  /* ---------------- 链接预览 / 机器人卡片（embed）翻译 ---------------- */

  function renderEmbed(embedEl, source, translated) {
    const block = document.createElement('div');
    block.className = EMBED_TRANS_CLS;
    if (isLightPage()) block.classList.add('dxt-light');
    block.textContent = '译 ' + translated;
    block.title = '链接预览/卡片的翻译';
    sources.set(block, source);
    embedEl.insertAdjacentElement('afterend', block);
  }

  async function processEmbed(el, force = false) {
    if (!alive || !el || !el.isConnected) return;
    if (el.dataset.dxtState === 'busy' || el.dataset.dxtState === 'done') return;
    if (!force && !settings.enabled) return;

    const text = extractText(el);
    if (!text || countLetters(text) < 4) {
      el.dataset.dxtState = 'skip';
      return;
    }
    if (settings.skipSameLang !== false && isSameLanguage(text)) {
      el.dataset.dxtState = 'skip';
      return;
    }

    const gen = generation;
    const priority = isVisible(el);
    el.dataset.dxtState = 'busy';
    try {
      const res = await requestTranslation(text, priority);
      if (!alive || gen !== generation) return;
      if (!res || !res.ok) {
        el.dataset.dxtState = 'skip';
        return;
      }
      const translated = String(res.text || '').trim();
      if (!translated || normalize(translated) === normalize(text)) {
        el.dataset.dxtState = 'done';
        return;
      }
      renderEmbed(el, text, translated);
      el.dataset.dxtState = 'done';
      stats.translated++;
      updateFab();
    } catch {
      el.dataset.dxtState = 'skip';
    }
  }

  /* ---------------- 选中文本翻译（划词） ---------------- */

  let selPill = null;
  let selCard = null;
  let lastSel = null; // { text, rect, at }：最近一次有效选区（防止 mouseup 时选区已被页面清掉）

  function removePill() {
    if (selPill) {
      selPill.remove();
      selPill = null;
    }
  }

  function removeCard() {
    if (selCard) {
      selCard.remove();
      selCard = null;
    }
  }

  function selectionAnchorInMessage(sel) {
    const node = sel.anchorNode;
    if (!node) return false;
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || !el.closest) return false;
    if (el.closest('.' + TRANS_CLS)) return false; // 不翻译自家译文
    if (isTelegram()) return !!el.closest(tgRowSelector());
    if (isFluxer()) return !!el.closest(FLUXER_ROW);
    return !!el.closest(MSG_SEL);
  }

  /** 记录最近一次非空选区（selectionchange 在拖动过程中就会触发） */
  function rememberSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const text = sel.toString().trim();
    if (text.length < 2 || text.length > 3000) return;
    if (!selectionAnchorInMessage(sel)) return;
    let rect = null;
    try {
      rect = sel.getRangeAt(0).getBoundingClientRect();
    } catch {
      return;
    }
    if (!rect || (!rect.width && !rect.height)) return;
    lastSel = { text, rect, at: Date.now() };
  }

  function handleSelection() {
    if (!alive || settings.selectionTranslate === false) return;

    let text = '';
    let rect = null;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
      const t = sel.toString().trim();
      if (t.length >= 2 && t.length <= 3000 && selectionAnchorInMessage(sel)) {
        try {
          const r = sel.getRangeAt(0).getBoundingClientRect();
          if (r && (r.width || r.height)) {
            text = t;
            rect = r;
          }
        } catch {
          /* ignore */
        }
      }
    }
    // mouseup 时选区常已被页面清空，退回最近一次有效选区的快照
    if (!text && lastSel && Date.now() - lastSel.at < 1500) {
      text = lastSel.text;
      rect = lastSel.rect;
    }
    if (!text || !rect) {
      removePill();
      return;
    }

    if (settings.selectionAuto) {
      removePill();
      openSelCard(rect, text);
      return;
    }
    showSelPill(rect, text);
  }

  function showSelPill(rect, text) {
    removePill();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dxt-sel-pill';
    btn.textContent = '译';
    btn.title = '翻译选中的文字';
    const x = Math.min(window.innerWidth - 46, Math.max(6, rect.right - 34));
    const y = rect.top > 56 ? rect.top - 36 : rect.bottom + 8;
    btn.style.left = x + 'px';
    btn.style.top = y + 'px';
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      removePill();
      openSelCard(rect, text);
    });
    (document.body || document.documentElement).appendChild(btn);
    selPill = btn;
  }

  function openSelCard(rect, text) {
    removeCard();
    const card = document.createElement('div');
    card.className = 'dxt-sel-card';
    const width = Math.min(430, Math.max(240, window.innerWidth - 24));
    card.style.left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.left)) + 'px';
    card.style.width = width + 'px';
    card.style.top = '8px'; // 渲染后再定位到选区旁
    card.innerHTML =
      '<div class="dxt-sel-head">' +
      '<span class="dxt-badge">译</span>' +
      '<span class="dxt-sel-lang"></span>' +
      '<button type="button" class="dxt-sel-copy">复制</button>' +
      '<button type="button" class="dxt-sel-close" title="关闭">×</button>' +
      '</div>' +
      '<div class="dxt-sel-body">翻译中…</div>';

    const body = card.querySelector('.dxt-sel-body');
    const langEl = card.querySelector('.dxt-sel-lang');
    const copyBtn = card.querySelector('.dxt-sel-copy');

    card.querySelector('.dxt-sel-close').addEventListener('click', () => removeCard());
    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(body.textContent || '');
      copyBtn.textContent = ok ? '已复制' : '复制失败';
      setTimeout(() => {
        copyBtn.textContent = '复制';
      }, 1200);
    });

    (document.body || document.documentElement).appendChild(card);
    selCard = card;

    requestAnimationFrame(() => {
      const h = card.offsetHeight || 120;
      const below = rect.bottom + 8;
      const top = below + h <= window.innerHeight - 8 ? below : Math.max(8, rect.top - h - 8);
      card.style.top = top + 'px';
    });

    translateSelection(text).then((res) => {
      if (!selCard || selCard !== card) return;
      if (res && res.ok && res.text) {
        body.textContent = res.text;
        if (res.lang) langEl.textContent = String(res.lang).toLowerCase();
      } else {
        body.textContent = '翻译失败：' + ((res && res.error) || '未知错误');
        body.classList.add('dxt-sel-error');
      }
    });
  }

  function translateSelection(text) {
    return translateAnywhere(text);
  }

  async function copyText(t) {
    if (!t) return false;
    try {
      await navigator.clipboard.writeText(t);
      return true;
    } catch {
      /* fallback */
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function processContentEl(content, force = false) {
    if (!alive) return;
    if (!content || !content.isConnected) return;
    // 引用区里的被引用正文用紧凑样式；普通消息正文用完整样式
    const inQuote = !!content.closest(QUOTE_SEL);
    if (content.querySelector('.' + TRANS_CLS) || content.querySelector('.' + QUOTE_TRANS_CLS)) return;

    const state = content.dataset.dxtState;
    if (state === 'busy' || state === 'done') return;
    if (state === 'fail') {
      const at = Number(content.dataset.dxtFailAt || 0);
      const fails = Math.max(1, Number(content.dataset.dxtFails || 1));
      const wait = Math.min(60000, FAIL_COOLDOWN_MS * Math.pow(2, Math.min(fails - 1, 3)));
      if (Date.now() - at < wait) return;
    }
    if (state === 'skip') return;
    if (!force && !settings.enabled) return;

    const text = isFluxer()
      ? extractFluxerText(content)
      : isTelegram()
        ? extractTelegramText(content)
        : extractText(content);
    if (!text || !shouldTranslate(text)) {
      content.dataset.dxtState = 'skip';
      return;
    }
    // 规则：Discord / Telegram / Fluxer 都走这里
    if (
      settings.rulesEnabled &&
      ruleVerdict(rowContext(text, authorOf(content.closest(MSG_SEL) || content.parentElement || content))) === 'deny'
    ) {
      content.dataset.dxtState = 'skip';
      return;
    }

    const gen = generation;
    const priority = isVisible(content);
    content.dataset.dxtState = 'busy';
    content.dataset.dxtBusyAt = String(Date.now());
    try {
      const res = await requestTranslation(text, priority);
      if (!alive || gen !== generation) return;
      if (!res || !res.ok) {
        content.dataset.dxtState = 'fail';
        content.dataset.dxtFailAt = String(Date.now());
        content.dataset.dxtFails = String(Number(content.dataset.dxtFails || 0) + 1);
        onFailure((res && res.error) || '翻译失败');
        return;
      }
      const translated = String(res.text || '').trim();
      if (!translated || normalize(translated) === normalize(text)) {
        content.dataset.dxtState = 'done';
        return;
      }
      if (inQuote) renderQuote(content, text, translated);
      else render(content, text, translated, res.lang);
      content.dataset.dxtState = 'done';
      if (isFluxer()) dedupeFluxerRow(content);
      delete content.dataset.dxtFails;
      consecutiveFailures = 0;
      stats.translated++;
      updateFab();
      // 一旦有消息翻译成功，立刻给失败的消息一次机会（避免整页长时间“停摆”）
      if (stats.failed > 0) {
        stats.failed = 0;
        recoverFailedMessages();
      }
    } catch (e) {
      content.dataset.dxtState = 'fail';
      content.dataset.dxtFailAt = String(Date.now());
      content.dataset.dxtFails = String(Number(content.dataset.dxtFails || 0) + 1);
      onFailure(String((e && e.message) || e));
    }
  }

  /** 处理一条消息行：回复消息里可能有多个 content 节点（被引用正文 + 回复正文） */
  async function processMessage(li, force = false) {
    if (!alive) return;
    if (!li || !li.isConnected) return;
    const list = li.querySelectorAll(CONTENT_SEL);
    if (list.length) {
      for (const c of list) processContentEl(c, force);
    } else {
      const fallback = findContent(li);
      if (fallback) processContentEl(fallback, force);
    }
    li.querySelectorAll(EMBED_SEL).forEach((e) => processEmbed(e, force));
  }

  /** 解除失败锁定并重扫：成功一次 / 切回标签页时调用 */
  let recoverTimer = null;
  function recoverFailedMessages() {
    if (recoverTimer) return;
    recoverTimer = setTimeout(() => {
      recoverTimer = null;
      let n = 0;
      document.querySelectorAll('[data-dxt-state="fail"]').forEach((el) => {
        delete el.dataset.dxtState;
        delete el.dataset.dxtFailAt;
        delete el.dataset.dxtFails;
        n++;
      });
      if (n && settings.enabled) scanAll();
    }, 300);
  }

  function scheduleProcess(li) {
    pendingProcess.add(li);
    if (processTimer) return;
    processTimer = setTimeout(() => {
      processTimer = null;
      const list = Array.from(pendingProcess);
      pendingProcess.clear();
      for (const el of list) {
        el.querySelectorAll(QUOTE_SEL).forEach((q) => processQuote(q));
        processMessage(el);
      }
    }, 220);
  }

  function clearTranslations() {
    document.querySelectorAll('.' + TRANS_CLS).forEach((n) => n.remove());
    document.querySelectorAll('.' + QUOTE_TRANS_CLS).forEach((n) => n.remove());
    document.querySelectorAll('.' + EMBED_TRANS_CLS).forEach((n) => n.remove());
    // 频道名译文也要清。否则换目标语言后旧译文还挂着，
    // 而处理时看到「已有译文」就直接 return —— 频道名会永远停在旧语言。
    clearChannelTranslations();
    if (isFluxer()) clearFluxerChannelTranslations();
    // 字幕缓存也要清：否则换了目标语言后，同一句字幕会一直显示旧语言的译文
    captionLastTranslated = '';
    captionLastResult = '';
    document.querySelectorAll('[data-dxt-state]').forEach((n) => {
      delete n.dataset.dxtState;
      delete n.dataset.dxtFailAt;
      delete n.dataset.dxtFails;
      delete n.dataset.dxtBusyAt;
    });
    document.querySelectorAll('[data-dxtq-state]').forEach((n) => {
      delete n.dataset.dxtqState;
    });
  }

  /* ---------------- 诊断（排查用，不改页面） ---------------- */

  function diagnoseContent(c) {
    const text = extractText(c);
    const raw = String(c.innerText || '').replace(/\s+/g, ' ');
    let reason = '';
    if (!text) reason = 'empty';
    else if (countLetters(text) < 2) reason = 'no-letters';
    else if (URL_ONLY_RE.test(text)) reason = 'url-only';
    else if (settings.skipSameLang !== false && isSameLanguage(text)) reason = 'same-language';
    else if (
      c.dataset.dxtState === 'done' &&
      !c.querySelector('.' + TRANS_CLS) &&
      !c.querySelector('.' + QUOTE_TRANS_CLS)
    ) {
      reason = 'same-result'; // 翻译结果与原文相同（如拼写错误、专有名词）
    }
    return {
      id: c.id,
      cls: String(c.className || '').slice(0, 80),
      inQuote: !!c.closest(QUOTE_SEL),
      state: c.dataset.dxtState || '',
      len: text.length,
      hasTrans: !!(c.querySelector('.' + TRANS_CLS) || c.querySelector('.' + QUOTE_TRANS_CLS)),
      reason,
      preview: text.slice(0, 32),
      rawHasEdited: /已编辑|edited/i.test(raw),
      transN: c.querySelectorAll('.' + TRANS_CLS).length,
    };
  }

  function collectRowDiagnostics(rows, contentsOf, idOf) {
    const all = rows.map((row) => ({
      id: idOf(row),
      contents: contentsOf(row).map(diagnoseContent),
    }));
    const problems = all.filter((r) => r.contents.some((c) => !c.hasTrans && c.state !== 'skip'));
    const tail = all.slice(-5);
    const picked = [];
    const seen = new Set();
    for (const r of [...problems, ...tail]) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      picked.push(r);
    }
    const reasonCount = {};
    for (const r of all) {
      for (const c of r.contents) {
        const k = c.hasTrans ? 'translated' : c.reason || c.state || 'unknown';
        reasonCount[k] = (reasonCount[k] || 0) + 1;
      }
    }
    return {
      ok: true,
      site: SITE,
      version: (() => {
        try {
          return chrome.runtime.getManifest().version;
        } catch {
          return '';
        }
      })(),
      url: location.href.slice(0, 120),
      enabled: settings.enabled,
      provider: settings.provider,
      target: settings.target,
      fab: !!document.querySelector('.dxt-fab'),
      counts: {
        rows: rows.length,
        contents: all.reduce((n, r) => n + r.contents.length, 0),
        translated: document.querySelectorAll('.' + TRANS_CLS).length,
        blocksInContents: all.reduce(
          (n, r) => n + r.contents.reduce((m, c) => m + (c.transN || 0), 0),
          0
        ),
      },
      reasons: reasonCount,
      rows: picked.slice(-30),
    };
  }

  function collectTelegramDiagnostics() {
    return collectRowDiagnostics(
      tgRows(),
      (row) => tgContents(row),
      (row) => row.getAttribute('data-mid') || row.getAttribute('data-message-id') || ''
    );
  }

  /** 把页面上出现过的 data-flx 值汇总出来：线上定位真实选择器时靠它 */
  function fluxerTagInventory(limit = 40) {
    const seen = new Map();
    for (const el of document.querySelectorAll('[data-flx]')) {
      const k = el.getAttribute('data-flx') || '';
      if (!k) continue;
      if (!seen.has(k)) {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        seen.set(k, { count: 0, sample: t.slice(0, 40) });
      }
      seen.get(k).count++;
    }
    return Array.from(seen.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, limit)
      .map(([tag, info]) => ({ tag, count: info.count, sample: info.sample }));
  }

  function collectFluxerDiagnostics() {
    const d = collectRowDiagnostics(
      fluxerRows(),
      (row) => Array.from(row.querySelectorAll(FLUXER_CONTENT)),
      (row) => row.getAttribute('data-flx-message-id') || ''
    );
    const boxes = Array.from(document.querySelectorAll('[data-flx^="channel.reply-preview.replied-message"]'));
    d.counts.quotes = boxes.length;
    d.counts.quotesTranslated = boxes.filter((b) => b.querySelector('.' + QUOTE_TRANS_CLS)).length;
    d.quotes = boxes.slice(-8).map((b) => {
      // 取原文时先把自家译文节点剔掉，否则诊断里会看到「原文 + 译 译文」混在一起，
      // 让人误以为翻译把译文又当原文翻了一遍
      let src = '';
      try {
        const clone = b.cloneNode(true);
        clone
          .querySelectorAll('.' + TRANS_CLS + ', .' + QUOTE_TRANS_CLS + ', .' + EMBED_TRANS_CLS)
          .forEach((n) => n.remove());
        src = (clone.textContent || '').replace(/\s+/g, ' ').trim();
      } catch {
        src = (b.textContent || '').replace(/\s+/g, ' ').trim();
      }
      return {
        flx: b.getAttribute('data-flx'),
        text: src.slice(0, 50),
        trans: (b.querySelector('.' + QUOTE_TRANS_CLS) || {}).textContent || '',
      };
    });
    if (!boxes.length) {
      // 兜底：列出所有带 reply 的节点，帮助定位不同版本的 DOM
      d.replyNodes = Array.from(document.querySelectorAll('[data-flx*="reply" i]'))
        .slice(0, 12)
        .map((el) => el.getAttribute('data-flx'));
    }

    // 频道列表诊断：真实 DOM 里到底有没有频道节点、翻译了几条
    const labels = fluxerChannelLabels();
    d.counts.channels = labels.length;
    d.counts.channelsTranslated = labels.filter((l) => {
      const item =
        l.closest(FLUXER_CHANNEL_CORE) || l.parentElement;
      return !!(item && item.querySelector('.' + CHANNEL_TRANS_CLS));
    }).length;
    d.channelTranslateOn = !!settings.channelTranslate;
    d.channels = labels.slice(0, 8).map((l) => ({
      text: (l.textContent || '').trim().slice(0, 30),
      trans:
        ((l.closest(FLUXER_CHANNEL_CORE) || l.parentElement || {})
          .querySelector?.('.' + CHANNEL_TRANS_CLS) || {}).textContent || '',
    }));
    if (!labels.length) {
      // 选择器没命中时，列出真实存在、带 channel-item 的 data-flx，便于修正选择器
      d.channelNodes = Array.from(document.querySelectorAll('[data-flx*="channel-item"]'))
        .slice(0, 12)
        .map((el) => el.getAttribute('data-flx'));
    }

    // 论坛 / 帖子列表诊断：卡片数、已翻译数、以及一份 data-flx 清单
    const cards = fluxerPostCards();
    d.counts.postCards = cards.length;
    d.counts.postCardsTranslated = cards.filter((c) => c.querySelector('.' + TRANS_CLS)).length;
    d.posts = cards.slice(0, 6).map((c) => ({
      flx: c.getAttribute('data-flx') || '',
      targets: fluxerPostTargets(c).length,
      text: (c.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60),
      trans: (c.querySelector('.' + TRANS_CLS) || {}).textContent || '',
    }));
    // 全站 data-flx 清单：线上确认真实命名用（最多 40 条，带出现次数与文本样例）
    d.flxTags = fluxerTagInventory(40);
    d.outgoing = outgoingDiagnostics();
    return d;
  }

  /* ---------------- 子框架状态回传 ---------------- */
  // YouTube 的聊天在 iframe 里，顶层帧看不到那个输入框。
  // 子框架定期把状态 postMessage 给顶层，顶层汇总进诊断信息。
  const frameStates = [];
  const FRAME_STATE_MAX = 4;
  const FRAME_STATE_TTL = 15000;

  function buildFrameState() {
    try {
      return {
        at: Date.now(),
        site: SITE,
        url: location.href.slice(0, 100),
        counts: {
          rows: document.querySelectorAll(YOUTUBE_ROW + ',' + TWITCH_ROW).length,
          translated: document.querySelectorAll('.' + TRANS_CLS).length,
        },
        outgoing: outgoingDiagnostics(),
      };
    } catch (e) {
      return { at: Date.now(), error: String((e && e.message) || e) };
    }
  }

  function reportFrameState() {
    if (!IN_FRAME) return;
    try {
      window.top.postMessage({ __dxt: 'frame-state', state: buildFrameState() }, '*');
    } catch {
      /* 跨域拿不到 top 就放弃，不影响翻译 */
    }
  }

  function startFrameReporting() {
    if (!IN_FRAME) {
      // 顶层：接收子框架回传
      window.addEventListener('message', (ev) => {
        const d = ev.data;
        if (!d || d.__dxt !== 'frame-state' || !d.state) return;
        // 同一个子框架反复上报时只保留最新一份，避免诊断里出现重复条目
        const key = (d.state.site || '') + '|' + (d.state.url || '');
        const idx = frameStates.findIndex((s) => (s.site || '') + '|' + (s.url || '') === key);
        if (idx >= 0) frameStates.splice(idx, 1);
        frameStates.push(d.state);
        while (frameStates.length > FRAME_STATE_MAX) frameStates.shift();
      });
      return;
    }
    // 子框架：先报一次，之后每 4 秒刷一次
    setTimeout(reportFrameState, 1200);
    setInterval(reportFrameState, 4000);
  }

  /** 把子框架的状态合并进诊断结果 */
  function withFrames(d) {
    if (!d || typeof d !== 'object') return d;
    d.inFrame = IN_FRAME;
    const fresh = frameStates.filter((s) => s && Date.now() - (s.at || 0) < FRAME_STATE_TTL);
    if (fresh.length) d.frames = fresh;
    return d;
  }

  /** 发送前翻译的诊断：输入框找没找到、按什么顺序写、有没有发送按钮 */
  function outgoingDiagnostics() {
    const d = {
      enabled: !!settings.outgoingEnabled,
      target: settings.outgoingTarget || settings.target,
      inFrame: IN_FRAME,
      strategy: isDiscordLike() ? ['paste', 'insertText', 'dom'] : ['insertText', 'paste', 'dom'],
    };
    try {
      // 同时统计 contenteditable 与 textarea/input：
      // Fluxer 的消息输入框不是 contenteditable，只数 contenteditable 会误报成「只有搜索栏」
      const all = Array.from(document.querySelectorAll('[contenteditable]'));
      const fields = Array.from(
        document.querySelectorAll('textarea, input[type="text"], input[type="search"]')
      );
      const every = all.concat(fields);
      const usable = every.filter(isComposerEl);
      const searches = every.filter((el) => isEditableEl(el) || isTextField(el)).filter(looksLikeSearch);
      d.editableCount = every.length;
      d.composerCount = usable.length;
      d.searchCount = searches.length;
      // 取最后一个：消息框通常在页面靠下，搜索栏在顶部
      const el = usable[usable.length - 1];
      if (el) {
        d.composer = {
          tag: (el.tagName || '').toLowerCase(),
          id: el.id || '',
          cls: String(el.className || '').slice(0, 60),
          atarget: el.getAttribute('data-a-target') || '',
          flx: el.getAttribute('data-flx') || '',
          text: composerText(el).replace(/\s+/g, ' ').trim().slice(0, 40),
        };
        d.sendButton = !!findSendButton();
      } else {
        // 没找到输入框：把所有 contenteditable 列出来，帮助定位真实结构
        d.editables = all.slice(0, 8).map((e) => ({
          tag: (e.tagName || '').toLowerCase(),
          id: e.id || '',
          ce: e.getAttribute('contenteditable'),
          role: e.getAttribute('role') || '',
          atarget: e.getAttribute('data-a-target') || '',
        }));
      }
      // 主播语音的状态
      d.speech = {
        enabled: !!settings.speechEnabled,
        active: !!speechCtx || speechMode === 'tab',
        asrBase: settings.asrBase || '',
        asrModel: settings.asrModel || '',
        hasKey: !!(settings.asrKey && String(settings.asrKey).trim()),
        mode: speechMode, // element = 页面内接管，tab = tabCapture 兜底
        asr: {
          calls: asrStats.calls,
          ok: asrStats.ok,
          fail: asrStats.fail,
          lastError: asrStats.lastError,
          lastText: asrStats.lastText,
          permOk: originPermState,
        },
        peakRms: Number(speechPeakRms.toFixed(4)),
        voicedFrames: speechVoiced,
        silent: speechMode === 'element' && speechVoiced === 0,
        media: speechMedia
          ? (speechMedia.tagName || '').toLowerCase() + (speechMedia.paused ? '(暂停)' : '(播放中)')
          : '',
        sending: speechSending,
      };

      // 主播字幕（YouTube）的状态
      d.subtitle = {
        enabled: !!settings.subtitleEnabled,
        showOriginal: settings.subtitleShowOriginal !== false,
        autoCC: settings.subtitleAutoCC !== false,
        ccTried: captionCcTried,
        // 没字幕时靠这几项判断卡在哪一步：按钮没找到？没打开？开了但没字幕？
        cc: (() => {
          const b = ccButton();
          return { found: !!b, pressed: b ? b.getAttribute('aria-pressed') : null };
        })(),
        ccAttempts: captionCcAttempts,
        everSeen: captionEverSeen,
        windows: document.querySelectorAll(YT_CAPTION_WIN).length,
        segments: document.querySelectorAll(YT_CAPTION_SEG).length,
        caption: readCaptionText().slice(0, 60),
        visible: !!(subtitleEl && subtitleEl.classList.contains('dxt-sub-visible')),
        translated: subtitleEl
          ? String((subtitleEl.querySelector('.dxt-sub-trans') || {}).textContent || '').slice(0, 60)
          : '',
      };
    } catch (e) {
      d.error = String((e && e.message) || e);
    }
    return d;
  }

  /** 把页面上出现过的 data-a-target 汇总出来：线上定位真实选择器用 */
  function attrInventory(attr, limit = 40) {
    const seen = new Map();
    for (const el of document.querySelectorAll('[' + attr + ']')) {
      const k = el.getAttribute(attr) || '';
      if (!k) continue;
      if (!seen.has(k)) {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        seen.set(k, { count: 0, sample: t.slice(0, 40) });
      }
      seen.get(k).count++;
    }
    return Array.from(seen.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, limit)
      .map(([tag, info]) => ({ tag, count: info.count, sample: info.sample }));
  }

  function collectTwitchDiagnostics() {
    const rows = twitchRows();
    const d = {
      ok: true,
      site: 'twitch',
      version: (() => {
        try {
          return chrome.runtime.getManifest().version;
        } catch {
          return '';
        }
      })(),
      url: location.href.slice(0, 120),
      enabled: settings.enabled,
      provider: settings.provider,
      target: settings.target,
      fab: !!document.querySelector('.dxt-fab'),
      counts: {
        rows: rows.length,
        translated: rows.filter((r) => r.querySelector('.' + TRANS_CLS)).length,
        textNodes: document.querySelectorAll(TWITCH_TEXT).length,
      },
      rows: rows.slice(-12).map((r) => ({
        state: r.dataset.dxtState || '',
        text: extractTwitchText(r).slice(0, 60),
        trans: ((r.querySelector('.' + TRANS_CLS) || {}).textContent || '').slice(0, 60),
      })),
      outgoing: outgoingDiagnostics(),
    };
    if (!rows.length) {
      // 选择器没命中：把真实存在的 data-a-target 列出来，便于修正
      d.targets = attrInventory('data-a-target', 40);
    }
    return d;
  }

  /** 把页面上的自定义标签与 id 汇总出来：YouTube 改版时定位真实结构用 */
  function domInventory(root, limit = 40) {
    const scope = root || document.body;
    if (!scope) return [];
    const seen = new Map();
    for (const el of scope.querySelectorAll('*')) {
      const tag = (el.tagName || '').toLowerCase();
      const id = el.id ? '#' + el.id : '';
      if (!tag.startsWith('yt-') && !id) continue;
      const k = tag + id;
      if (!seen.has(k)) {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        seen.set(k, { count: 0, sample: t.slice(0, 40) });
      }
      seen.get(k).count++;
    }
    return Array.from(seen.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, limit)
      .map(([tag, info]) => ({ tag, count: info.count, sample: info.sample }));
  }

  function collectYouTubeDiagnostics() {
    const rows = youtubeRows();
    const d = {
      ok: true,
      site: 'youtube',
      version: (() => {
        try {
          return chrome.runtime.getManifest().version;
        } catch {
          return '';
        }
      })(),
      url: location.href.slice(0, 120),
      inFrame: window.top !== window.self,
      enabled: settings.enabled,
      provider: settings.provider,
      target: settings.target,
      fab: !!document.querySelector('.dxt-fab'),
      counts: {
        rows: rows.length,
        translated: rows.filter((r) => r.querySelector('.' + TRANS_CLS)).length,
        messages: document.querySelectorAll(YOUTUBE_TEXT).length,
      },
      rows: rows.slice(-10).map((r) => ({
        state: r.dataset.dxtState || '',
        tag: (r.tagName || '').toLowerCase(),
        text: extractYouTubeText(r).slice(0, 60),
        trans: ((r.querySelector('.' + TRANS_CLS) || {}).textContent || '').slice(0, 60),
      })),
      outgoing: outgoingDiagnostics(),
      // 聊天在 iframe 里时，本帧看不到输入框，需要看 frames 里那一份
      chatFrames: Array.from(document.querySelectorAll('iframe')).filter(
        (f) =>
          f.id === 'chatframe' ||
          /\/live_chat/.test(f.getAttribute('src') || '') ||
          !!(f.closest && f.closest('ytd-live-chat-frame'))
      ).length,
    };
    if (!rows.length) {
      // 选择器没命中：把真实存在的 yt-* 标签与 id 列出来
      const chat = document.querySelector('#chat, yt-live-chat-app, #chat-container');
      d.dom = domInventory(chat, 40);
    }
    return d;
  }

  function collectDiagnostics() {
    if (isYouTube()) return withFrames(collectYouTubeDiagnostics());
    if (isTwitch()) return withFrames(collectTwitchDiagnostics());
    if (isTelegram()) return withFrames(collectTelegramDiagnostics());
    if (isFluxer()) return withFrames(collectFluxerDiagnostics());
    const all = Array.from(document.querySelectorAll(MSG_SEL)).map((li) => ({
      id: li.id,
      reply: !!li.querySelector(QUOTE_SEL),
      contents: Array.from(li.querySelectorAll(CONTENT_SEL)).map(diagnoseContent),
      embeds: Array.from(li.querySelectorAll(EMBED_SEL)).map((e) => {
        const text = extractText(e);
        const next = e.nextElementSibling;
        return {
          state: e.dataset.dxtState || '',
          len: text.length,
          hasTrans: !!(next && next.classList && next.classList.contains(EMBED_TRANS_CLS)),
          preview: text.slice(0, 32),
        };
      }),
    }));
    // 重点收集「没译文」的行，再附上最近几条，便于定位个例
    const problems = all.filter(
      (r) =>
        r.contents.length === 0 ||
        r.contents.some((c) => !c.hasTrans && c.state !== 'skip') ||
        r.embeds.some((e) => !e.hasTrans && e.state !== 'skip')
    );
    const tail = all.slice(-5);
    const picked = [];
    const seen = new Set();
    for (const r of [...problems, ...tail]) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      picked.push(r);
    }
    const rows = picked.slice(-30);
    const reasonCount = {};
    for (const r of all) {
      for (const c of r.contents) {
        const k = c.hasTrans ? 'translated' : c.reason || c.state || 'unknown';
        reasonCount[k] = (reasonCount[k] || 0) + 1;
      }
      for (const e of r.embeds) {
        const k = e.hasTrans ? 'embed-translated' : e.state || 'embed-empty';
        reasonCount[k] = (reasonCount[k] || 0) + 1;
      }
    }
    return {
      ok: true,
      version: (() => {
        try {
          return chrome.runtime.getManifest().version;
        } catch {
          return '';
        }
      })(),
      url: location.href.slice(0, 120),
      enabled: settings.enabled,
      provider: settings.provider,
      target: settings.target,
      fab: !!document.querySelector('.dxt-fab'),
      outgoing: outgoingDiagnostics(),
      counts: {
        rows: document.querySelectorAll(MSG_SEL).length,
        contents: document.querySelectorAll(CONTENT_SEL).length,
        translated: document.querySelectorAll('.' + TRANS_CLS).length,
        quoteTranslated: document.querySelectorAll('.' + QUOTE_TRANS_CLS).length,
        embeds: document.querySelectorAll(EMBED_SEL).length,
        embedTranslated: document.querySelectorAll('.' + EMBED_TRANS_CLS).length,
      },
      reasons: reasonCount,
      rows,
    };
  }

  // 每轮扫描最多「新起」多少条翻译。大频道里 DOM 可能挂着几百条消息，
  // 全量排队会瞬间打出几百个请求，既慢又容易把免费源打到限流。
  const SCAN_BUDGET = 30;

  function scanAll(force = false) {
    if (!alive) return;
    if (!force && !settings.enabled) return;
    if (isTelegram()) {
      tgScan(force);
      return;
    }
    if (isFluxer()) {
      fluxerScan(force);
      return;
    }
    if (isTwitch()) {
      twitchScan(force);
      return;
    }
    if (isYouTube()) {
      youtubeScan(force);
      return;
    }
    // 直接按内容节点扫描：回复消息里被引用的正文与回复正文是两个独立节点
    const contents = Array.from(document.querySelectorAll(CONTENT_SEL));
    const todo = contents.filter((c) => {
      const st = c.dataset.dxtState;
      return st !== 'busy' && st !== 'done' && st !== 'skip';
    });
    // 可见的优先，剩下的下一轮（3 秒兜底 / 滚动）再补
    const visible = [];
    const rest = [];
    for (const c of todo) (isVisible(c) ? visible : rest).push(c);

    let budget = SCAN_BUDGET;
    for (const c of visible) {
      if (budget <= 0) break;
      budget--;
      processContentEl(c, force);
    }
    for (const c of rest) {
      if (budget <= 0) break;
      budget--;
      processContentEl(c, force);
    }

    document.querySelectorAll(QUOTE_SEL).forEach((q) => processQuote(q, force));
    document.querySelectorAll(EMBED_SEL).forEach((e) => processEmbed(e, force));
    if (settings.channelTranslate) channelScan(force);
  }

  /* ---------------- 编辑检测 ---------------- */

  function resetContentState(content) {
    delete content.dataset.dxtState;
    delete content.dataset.dxtFailAt;
    delete content.dataset.dxtFails;
    delete content.dataset.dxtBusyAt;
  }

  function scheduleStaleCheck(content) {
    if (staleTimers.has(content)) clearTimeout(staleTimers.get(content));
    staleTimers.set(
      content,
      setTimeout(() => {
        staleTimers.delete(content);
        if (!content.isConnected) return;
        const wrap =
          content.querySelector('.' + TRANS_CLS) || content.querySelector('.' + QUOTE_TRANS_CLS);
        if (!wrap) {
          // 译文节点被移除（编辑、重新渲染）：清掉旧状态后重新翻译
          resetContentState(content);
          if (settings.enabled) processContentEl(content);
          return;
        }
        const src = sources.get(wrap);
        const now = isTelegram() ? extractTelegramText(content)
          : isFluxer() ? extractFluxerText(content) : extractText(content);
        if (src !== undefined && now !== src) {
          wrap.remove();
          resetContentState(content);
          if (settings.enabled) processContentEl(content);
        }
      }, 200)
    );
  }

  /* ---------------- MutationObserver ---------------- */

  const observer = new MutationObserver((muts) => {
    if (!alive) return;
    for (const m of muts) {
      if (m.type === 'childList') {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (isFluxer()) {
            if (n.matches && n.matches(FLUXER_CONTENT)) processContentEl(n);
            if (n.querySelectorAll) n.querySelectorAll(FLUXER_CONTENT).forEach((c) => processContentEl(c));
            // 引用区交给防抖后的 fluxerScan，避免按钮/正文两个节点各处理一次
          }
          // 频道列表：新增频道项时翻译（切换服务器/展开分类）
          if (settings.channelTranslate) {
            if (n.matches && n.matches(CHANNEL_ITEM_SEL)) processChannelItem(n);
            if (n.querySelectorAll) n.querySelectorAll(CHANNEL_ITEM_SEL).forEach((c) => processChannelItem(c));
            if (isFluxer()) {
              if (n.matches && n.matches(FLUXER_CHANNEL_LABEL)) processFluxerChannel(n);
              if (n.querySelectorAll) n.querySelectorAll(FLUXER_CHANNEL_LABEL).forEach((c) => processFluxerChannel(c));
            }
          }
          if (isTwitch()) {
            if (n.matches && n.matches(TWITCH_ROW)) processTwitchRow(n);
            if (n.querySelectorAll) n.querySelectorAll(TWITCH_ROW).forEach((r) => processTwitchRow(r));
          }
          if (isYouTube()) {
            if (n.matches && n.matches(YOUTUBE_ROW)) processYouTubeRow(n);
            if (n.querySelectorAll) n.querySelectorAll(YOUTUBE_ROW).forEach((r) => processYouTubeRow(r));
          }
          // Discord 专有的消息结构：其他站点上这些选择器永远匹配不到，
          // 白跑 querySelectorAll 只是浪费（实测占观察器回调大半开销）
          if (!usesDiscordMsgSel) continue;
          if (n.matches && n.matches(CONTENT_SEL)) processContentEl(n);
          if (n.matches && n.matches(QUOTE_SEL)) processQuote(n);
          if (n.matches && n.matches(EMBED_SEL)) processEmbed(n);
          if (n.matches && n.matches(MSG_SEL)) {
            scheduleProcess(n);
            continue;
          }
          if (n.querySelectorAll) {
            const inner = n.querySelectorAll(MSG_SEL);
            for (const li of inner) scheduleProcess(li);
            if (!inner.length) {
              n.querySelectorAll(CONTENT_SEL).forEach((c) => processContentEl(c));
              n.querySelectorAll(QUOTE_SEL).forEach((q) => processQuote(q));
              n.querySelectorAll(EMBED_SEL).forEach((e) => processEmbed(e));
            }
          }
        }
      }
      if (!usesDiscordMsgSel) continue;
      let target = m.target;
      if (target && target.nodeType === 3) target = target.parentElement;
      if (target && target.closest) {
        const content = target.closest(CONTENT_SEL);
        if (content) scheduleStaleCheck(content);
        const quote = target.closest(QUOTE_SEL);
        if (quote && !quote.querySelector(CONTENT_SEL)) scheduleQuoteStaleCheck(quote);
      }
    }
    if (isTelegram()) scheduleTgScan();
    if (isFluxer()) {
      // React 重渲染会把译文节点移除，这里兜底重扫
      clearTimeout(fluxerScanTimer);
      fluxerScanTimer = setTimeout(() => {
        if (settings.enabled) fluxerScan();
      }, 300);
    }
  });

  function scheduleQuoteStaleCheck(quote) {
    if (staleTimers.has(quote)) clearTimeout(staleTimers.get(quote));
    staleTimers.set(
      quote,
      setTimeout(() => {
        staleTimers.delete(quote);
        if (!quote.isConnected) return;
        if (quote.querySelector(CONTENT_SEL)) return; // 已改为按内容节点处理
        if (!quote.querySelector('.' + QUOTE_TRANS_CLS)) {
          delete quote.dataset.dxtqState;
          if (settings.enabled) processQuote(quote);
        }
      }, 200)
    );
  }

  /* ---------------- 页内设置面板 ---------------- */

  const PANEL_ID = 'dxt-panel';


  let panelRoot = null;
  let panelVals = { ...DEFAULTS };
  let panelStatusTimer = null;
  // 面板自己写设置时置位，避免 storage.onChanged 回灌导致控件被重建、输入焦点丢失
  let panelSelfSave = false;
  // 当前打开的下拉浮层的关闭函数（面板重建/收起时要先把它关掉，否则浮层会留在页面上）
  let panelMenuCloser = null;

  function el(tag, opts = {}) {
    const n = document.createElement(tag);
    if (opts.cls) n.className = opts.cls;
    if (opts.text !== undefined) n.textContent = opts.text;
    if (opts.type) n.type = opts.type;
    if (opts.id) n.id = opts.id;
    if (opts.placeholder) n.placeholder = opts.placeholder;
    if (opts.value !== undefined) n.value = opts.value;
    if (opts.checked !== undefined) n.checked = !!opts.checked;
    if (opts.attrs) {
      for (const [k, v] of Object.entries(opts.attrs)) n.setAttribute(k, v);
    }
    if (opts.onClick) n.addEventListener('click', opts.onClick);
    if (opts.onChange) n.addEventListener('change', opts.onChange);
    if (opts.onInput) n.addEventListener('input', opts.onInput);
    return n;
  }

  function panelStatus(msg, kind) {
    const s = panelRoot && panelRoot.querySelector('.dxt-p-status');
    if (!s) return;
    s.textContent = msg || '';
    s.className = 'dxt-p-status' + (kind ? ' ' + kind : '');
    clearTimeout(panelStatusTimer);
    if (msg) {
      panelStatusTimer = setTimeout(() => {
        s.textContent = '';
        s.className = 'dxt-p-status';
      }, 5000);
    }
  }

  /** 立即写入一个设置项（内容脚本的 onChanged 会接着处理重译等联动） */
  // 当前 ASR 地址有没有域名授权（null = 还没查过）
  let originPermState = null;

  /** 查一下当前 asrBase 的域名授权状态，结果放进诊断里 */
  async function refreshOriginPerm() {
    try {
      const base = String(settings.asrBase || '').trim();
      if (!base) {
        originPermState = null;
        return;
      }
      const origin = new URL(base).origin + '/*';
      // 内容脚本里没有 chrome.permissions，只能问后台
      originPermState = await new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage({ type: 'origin-perm', origin }, (r) => {
            void chrome.runtime.lastError;
            resolve(r && typeof r.granted === 'boolean' ? r.granted : null);
          });
        } catch {
          resolve(null);
        }
      });
    } catch {
      originPermState = null;
    }
  }

  /** 给自定义接口地址申请访问权限（自建的 ASR 常在本机 / 局域网） */
  async function ensureOriginPermission(url) {
    // 内容脚本没有 chrome.permissions，只能查状态；真正的申请要在设置页做
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return true;
      const origin = u.origin + '/*';
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'origin-perm', origin }, (r) => {
          void chrome.runtime.lastError;
          resolve(!(r && r.granted === false));
        });
      });
    } catch {
      return false;
    }
  }

  async function panelSave(key, value) {
    panelVals[key] = value;
    panelSelfSave = true;
    try {
      await chrome.storage.sync.set({ [key]: value });
      if (key === 'asrBase' && value) {
        const ok = await ensureOriginPermission(value);
        if (!ok) panelStatus('已保存；需在设置页授权访问该地址', 'err');
        else panelStatus('已保存');
      } else {
        panelStatus('已保存');
      }
    } catch (e) {
      panelStatus('保存失败：' + ((e && e.message) || e), 'err');
    } finally {
      // 给 onChanged 一点时间派发完再复位
      setTimeout(() => {
        panelSelfSave = false;
      }, 300);
    }
  }

  function panelToggle(labelText, key, hintText) {
    const row = el('label', { cls: 'dxt-p-row' });
    const span = el('span', { cls: 'dxt-p-label', text: labelText });
    const cb = el('input', {
      cls: 'dxt-p-check',
      type: 'checkbox',
      checked: !!panelVals[key],
      onChange: (e) => panelSave(key, e.target.checked),
    });
    cb.dataset.k = key;
    row.appendChild(span);
    row.appendChild(cb);
    if (!hintText) return row;
    const wrap = el('div', { cls: 'dxt-p-field' });
    wrap.appendChild(row);
    wrap.appendChild(el('p', { cls: 'dxt-p-hint', text: hintText }));
    return wrap;
  }

  /** 自定义下拉：原生 <select> 的展开列表是系统绘制的，改不了圆角和透明，
   *  所以自己用按钮 + 浮层实现，才能做出圆润的半透明面板 */
  function panelSelect(labelText, key, items, useValue) {
    const row = el('label', { cls: 'dxt-p-row' });
    row.appendChild(el('span', { cls: 'dxt-p-label', text: labelText }));

    const opts = items.map((it) => ({
      value: useValue ? it.value : it.code,
      label: it.label,
    }));
    const cur = () => {
      const v = panelVals[key];
      const hit = opts.find((o) => o.value === v);
      return hit || opts[0] || { value: v, label: String(v || '') };
    };

    const btn = el('button', {
      cls: 'dxt-p-select',
      type: 'button',
      attrs: {
        'aria-haspopup': 'listbox',
        'aria-expanded': 'false',
      },
    });
    btn.dataset.k = key;
    btn.title = cur().label;
    btn.appendChild(el('span', { cls: 'dxt-p-select-label', text: cur().label }));
    btn.appendChild(el('span', { cls: 'dxt-p-caret', text: '▾' }));

    const menu = el('div', {
      cls: 'dxt-p-menu',
      attrs: { role: 'listbox', tabindex: '-1' },
    });
    menu.hidden = true;

    const renderOptions = () => {
      menu.innerHTML = '';
      const active = panelVals[key];
      for (const o of opts) {
        const item = el('div', {
          cls: 'dxt-p-opt',
          text: o.label,
          attrs: {
            role: 'option',
            'aria-selected': o.value === active ? 'true' : 'false',
          },
        });
        item.dataset.v = o.value;
        item.addEventListener('click', (ev) => {
          ev.stopPropagation();
          panelVals[key] = o.value;
          btn.querySelector('.dxt-p-select-label').textContent = o.label;
          btn.title = o.label;
          panelSave(key, o.value);
          closeMenu();
        });
        menu.appendChild(item);
      }
    };

    const positionMenu = () => {
      const r = btn.getBoundingClientRect();
      menu.style.minWidth = Math.round(r.width) + 'px';
      menu.style.maxWidth = Math.max(0, window.innerWidth - 16) + 'px';
      menu.style.boxSizing = 'border-box';
      // 先挪到屏幕外量尺寸，避免用户看到跳动
      menu.style.left = '-9999px';
      menu.style.top = '-9999px';
      const mw = menu.offsetWidth;
      const mh = menu.offsetHeight;
      // 水平：右对齐按钮（面板贴在右侧），再夹回可视区
      let left = r.right - mw;
      if (left + mw > window.innerWidth - 8) left = window.innerWidth - 8 - mw;
      if (left < 8) left = 8;
      // 垂直：下方放不下就往上翻
      const below = r.bottom + 6;
      const top = below + mh > window.innerHeight - 8 ? Math.max(8, r.top - 6 - mh) : below;
      menu.style.left = Math.round(left) + 'px';
      menu.style.top = Math.round(top) + 'px';
    };

    const closeMenu = () => {
      if (menu.hidden) return;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      menu.remove();
      document.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', onScroll, true);
      if (panelMenuCloser === closeMenu) panelMenuCloser = null;
    };

    // 页面自己在滚动时**不要关闭**下拉：聊天页新消息进来、图片加载都会触发滚动，
    // 一关菜单就没法选翻译源了（用户正要点的时候被弹掉）。
    // 这里改成重新定位；只有按钮本身滚出视口才收起。
    const onScroll = (ev) => {
      const t = ev.target;
      if (t === menu) return;
      if (t && t.nodeType === 1 && typeof menu.contains === 'function' && menu.contains(t)) return;
      const r = btn.getBoundingClientRect();
      const off = r.bottom < 0 || r.top > window.innerHeight;
      if (off) {
        closeMenu();
        return;
      }
      positionMenu();
    };

    const onOutside = (ev) => {
      if (menu.contains(ev.target) || btn.contains(ev.target)) return;
      closeMenu();
    };

    const openMenu = () => {
      // 同时只允许开一个
      if (panelMenuCloser && panelMenuCloser !== closeMenu) panelMenuCloser();
      panelMenuCloser = closeMenu;
      renderOptions();
      menu.dataset.glass = String(panelVals.panelGlass !== false);
      (document.body || document.documentElement).appendChild(menu);
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      positionMenu();
      document.addEventListener('mousedown', onOutside, true);
      window.addEventListener('resize', closeMenu);
      // 外部滚动时收起；浮层自身的滚动由 onScroll 放行
      window.addEventListener('scroll', onScroll, true);
    };

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (menu.hidden) openMenu();
      else closeMenu();
    });

    btn.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        ev.stopPropagation();
        if (menu.hidden) openMenu();
        const list = Array.from(menu.children);
        const active = list.findIndex((node) => node.classList.contains('dxt-p-cursor'));
        const selected = list.findIndex((node) => node.getAttribute('aria-selected') === 'true');
        const step = ev.key === 'ArrowDown' ? 1 : -1;
        const index = active < 0 ? Math.max(selected, 0) : (active + step + list.length) % list.length;
        list.forEach((node, i) => node.classList.toggle('dxt-p-cursor', i === index));
        list[index]?.scrollIntoView({ block: 'nearest' });
      } else if (!menu.hidden && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        ev.stopPropagation();
        const item = menu.querySelector('.dxt-p-cursor');
        if (item) item.click();
        else closeMenu();
      } else if (ev.key === 'Tab') closeMenu();
      else if (ev.key === 'Escape' && !menu.hidden) {
        closeMenu();
        ev.stopPropagation();
      }
    });

    row.appendChild(btn);
    return row;
  }

  function panelInput(labelText, key, placeholder, type, hintText) {
    const wrap = el('div', { cls: 'dxt-p-field' });
    const row = el('label', { cls: 'dxt-p-row' });
    row.appendChild(el('span', { cls: 'dxt-p-label', text: labelText }));
    const input = el('input', {
      cls: 'dxt-p-input',
      type: type || 'text',
      placeholder: placeholder || '',
      value: panelVals[key] || '',
    });
    input.dataset.k = key;
    if (type === 'password') input.setAttribute('autocomplete', 'off');
    // 文本输入：停止输入 500ms 后保存，避免每敲一个字就写一次存储
    let t = null;
    const commit = () => {
      const v = input.value.trim();
      if (v === (panelVals[key] || '')) return;
      panelSave(key, v);
    };
    input.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(commit, 500);
    });
    input.addEventListener('change', commit);
    row.appendChild(input);
    wrap.appendChild(row);
    if (hintText) wrap.appendChild(el('p', { cls: 'dxt-p-hint', text: hintText }));
    return wrap;
  }

  /** 多行输入：术语表、规则这类「一行一条」的内容用它 */
  function panelTextarea(labelText, key, placeholder, rows) {
    const wrap = el('div', { cls: 'dxt-p-field' });
    const row = el('label', { cls: 'dxt-p-row' });
    row.appendChild(el('span', { cls: 'dxt-p-label', text: labelText }));
    row.appendChild(el('span', { cls: 'dxt-p-count', text: '' }));
    const ta = document.createElement('textarea');
    ta.className = 'dxt-p-textarea';
    ta.rows = rows || 4;
    ta.placeholder = placeholder || '';
    ta.value = panelVals[key] || '';
    ta.dataset.k = key;
    ta.spellcheck = false;
    row.appendChild(ta);
    wrap.appendChild(row);

    const count = row.querySelector('.dxt-p-count');
    const refreshCount = () => {
      const v = ta.value;
      let n = 0;
      if (key === 'termTable' && typeof X.countTerms === 'function') n = X.countTerms(v);
      else if (key === 'rulesList' && typeof X.parseRules === 'function') {
        const r = X.parseRules(v);
        n = r.deny.length + r.allow.length;
      }
      count.textContent = n
        ? n + ' ' + T(key === 'termTable' ? 'common.termCount' : 'common.ruleCount')
        : '';
    };
    refreshCount();

    // 停止输入 600ms 后保存，避免每敲一个字写一次存储
    let t = null;
    ta.addEventListener('input', () => {
      refreshCount();
      clearTimeout(t);
      t = setTimeout(() => {
        if (ta.value === (panelVals[key] || '')) return;
        panelSave(key, ta.value);
      }, 600);
    });
    ta.addEventListener('change', () => {
      if (ta.value !== (panelVals[key] || '')) panelSave(key, ta.value);
    });
    return wrap;
  }

  function panelSection(title) {
    const sec = el('section', { cls: 'dxt-p-section' });
    sec.appendChild(el('h3', { cls: 'dxt-p-h3', text: title }));
    return sec;
  }

  let currentGroup = 'chat';
  function buildPanel() {
    const english = panelVals.uiLang === 'en';
    const ui = (zh, en) => english ? en : zh;
    if (panelRoot) return panelRoot;
    const root = el('div', { cls: 'dxt-panel', id: PANEL_ID });
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', T('panel.title'));
    // 角色背景图与头像：注入的 CSS 里相对路径会按页面地址解析（404），
    // 所以这里用 getURL 算出绝对地址，交给 CSS 变量
    try {
      if (chrome.runtime && typeof chrome.runtime.getURL === 'function') {
        root.style.setProperty('--dxt-panel-bg', `url("${chrome.runtime.getURL('icons/panel-bg.png')}")`);
        root.style.setProperty('--dxt-panel-logo', `url("${chrome.runtime.getURL('icons/panel-logo.png')}")`);
      }
    } catch {
      /* 取不到就只显示纯色面板 */
    }

    /* 头部 */
    const head = el('div', { cls: 'dxt-p-head' });
    const logo = el('div', { cls: 'dxt-p-logo' });
    const titleBox = el('div', { cls: 'dxt-p-titlebox' });
    titleBox.appendChild(el('strong', { text: T('panel.title') }));
    logo.title = '我是爱吃大白米饭的大肥鱼';
    const platform = { discord: 'Discord', 'telegram-a': 'Telegram', 'telegram-k': 'Telegram',
      youtube: 'YouTube', twitch: 'Twitch', fluxer: 'Fluxer' }[SITE] || 'DXT';
    titleBox.appendChild(el('span', { cls: 'dxt-p-sub', text: platform + ui(' · 更改自动保存', ' · Auto-save') }));
    const close = el('button', {
      cls: 'dxt-p-close',
      type: 'button',
      text: '✕',
      attrs: { title: ui('关闭', 'Close'), 'aria-label': ui('关闭', 'Close') },
      onClick: () => togglePanel(false),
    });
    head.appendChild(logo);
    head.appendChild(titleBox);
    head.appendChild(close);
    root.appendChild(head);

    /* 滚动区 */
    const body = el('div', { cls: 'dxt-p-body' });

    // 设置项搜索：设置已经很多了，滚来滚去找太慢
    const searchWrap = el('div', { cls: 'dxt-p-search' });
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'dxt-p-input dxt-p-search-input';
    search.placeholder = T('panel.searchSettings');
    search.setAttribute('aria-label', search.placeholder);
    searchWrap.appendChild(search);
    root.appendChild(searchWrap);
    const nav = el('div', { cls: 'dxt-p-nav', attrs: { role: 'group', 'aria-label': ui('设置分类', 'Categories') } });
    root.appendChild(nav);
    const empty = el('p', { cls: 'dxt-p-empty', text: ui('没有匹配的设置，试试「字幕」或「模型」', 'No matches. Try another keyword.') });
    body.appendChild(empty);

    /* —— 设置 —— */
    const basic = panelSection(T('panel.section.basic'));
    basic.appendChild(panelToggle(T('panel.autoTranslate'), 'enabled'));
    basic.appendChild(panelSelect(T('panel.target'), 'target', window.DXT_LANGS || [], false));
    basic.appendChild(panelSelect(T('panel.provider'), 'provider', window.DXT_PROVIDERS || [], true));
    basic.appendChild(panelToggle(T('panel.skipSameLang'), 'skipSameLang'));
    basic.appendChild(panelToggle(T('panel.channelTranslate'), 'channelTranslate'));
    body.appendChild(basic);

    /* —— 译文外观 —— */
    const look = panelSection(T('panel.section.look'));
    look.appendChild(panelToggle(T('panel.glass'), 'panelGlass'));
    look.appendChild(panelSelect(T('panel.transLayout'), 'transLayout', [
      { value: 'auto', label: T('layout.auto') },
      { value: 'inline', label: T('layout.inline') },
      { value: 'below', label: T('layout.below') },
    ], true));
    look.appendChild(
      panelSelect(T('panel.transStyle'), 'transStyle', [
        { value: 'none', label: T('style.none') },
        { value: 'underline', label: T('style.underline') },
        { value: 'marker', label: T('style.marker') },
        { value: 'quote', label: T('style.quote') },
        { value: 'blur', label: T('style.blur') },
        { value: 'highlight', label: T('style.highlight') },
      ], true)
    );
    look.appendChild(panelToggle(T('panel.hoverOriginal'), 'hoverOriginal'));
    look.appendChild(panelToggle(T('panel.ttsEnabled'), 'ttsEnabled'));
    look.appendChild(panelToggle(T('panel.favEnabled'), 'favEnabled'));
    look.appendChild(panelToggle(T('panel.showFab'), 'showFab'));
    look.appendChild(panelToggle(T('panel.fabSnap'), 'fabSnap'));
    look.appendChild(
      panelSelect(T('panel.uiLang'), 'uiLang', [
        { value: 'zh', label: '中文' },
        { value: 'en', label: 'English' },
      ], true)
    );
    body.appendChild(look);

    const sel = panelSection(T('panel.section.selection'));
    sel.appendChild(panelToggle(T('panel.selectionTranslate'), 'selectionTranslate'));
    sel.appendChild(panelToggle(T('panel.selectionAuto'), 'selectionAuto'));
    sel.appendChild(panelToggle(T('panel.outgoingEnabled'), 'outgoingEnabled'));
    sel.appendChild(panelSelect(T('panel.outgoingTarget'), 'outgoingTarget', window.DXT_LANGS || [], false));
    sel.appendChild(panelToggle(T('panel.outgoingKeepOriginal'), 'outgoingKeepOriginal'));
    body.appendChild(sel);

    const sub = panelSection(T('panel.section.subtitle'));
    sub.appendChild(panelToggle(T('panel.subtitleEnabled'), 'subtitleEnabled'));
    sub.appendChild(panelToggle(T('panel.subtitleShowOriginal'), 'subtitleShowOriginal'));
    sub.appendChild(panelToggle(T('panel.subtitleAutoCC'), 'subtitleAutoCC'));
    body.appendChild(sub);

    /* —— 术语表 —— */
    const term = panelSection(T('panel.section.term'));
    term.appendChild(panelToggle(T('panel.termEnabled'), 'termEnabled'));
    term.appendChild(
      panelTextarea(T('panel.termTable'), 'termTable', 'Zelda=塞尔达\nAI=人工智能', 4)
    );
    body.appendChild(term);

    /* —— 翻译规则 —— */
    const rules = panelSection(T('panel.section.rules'));
    rules.appendChild(panelToggle(T('panel.rulesEnabled'), 'rulesEnabled'));
    rules.appendChild(
      panelTextarea(T('panel.rulesList'), 'rulesList', '-刷屏\n-user:SpamBot\n-channel:general\n+公告', 4)
    );
    body.appendChild(rules);

    const voice = panelSection(T('panel.section.voice'));
    voice.appendChild(panelToggle(T('panel.speechEnabled'), 'speechEnabled'));
    voice.appendChild(
      panelInput(
        '语音识别接口',
        'asrBase',
        'https://api.openai.com/v1',
        'url',
        '兼容 OpenAI /audio/transcriptions 的服务：OpenAI、自建 faster-whisper、Qwen3-ASR 等。'
      )
    );
    voice.appendChild(panelInput('语音识别 Key', 'asrKey', 'sk-...', 'password'));
    voice.appendChild(panelInput('语音识别模型', 'asrModel', 'whisper-1', 'text', '例如 whisper-1、whisper-large-v3。'));
    voice.appendChild(panelInput('语音识别语言', 'asrLang', '留空=自动检测', 'text', '填 zh / en / ja 等；留空让模型自动判断。'));

    const pingRow = el('div', { cls: 'dxt-p-row' });
    // 结果显示在按钮正下方，不用滚到面板底部找
    const pingOut = el('p', { cls: 'dxt-p-hint', text: '' });
    const setPing = (msg, kind) => {
      pingOut.textContent = msg || '';
      pingOut.style.color = kind === 'err' ? '#c62828' : kind === 'ok' ? '#2e7d32' : '';
      panelStatus(msg || '', kind);
    };
    const pingBtn = el('button', {
      cls: 'dxt-p-btn',
      type: 'button',
      text: '测试语音识别连接',
      onClick: async () => {
        const base = String(panelVals.asrBase || settings.asrBase || '').trim();
        setPing('正在测试 ' + (base || '(未填写地址)') + ' …');
        await refreshOriginPerm();
        if (originPermState === false) {
          setPing('没有权限访问该地址，正在申请…');
          const granted = await ensureOriginPermission(base);
          originPermState = granted;
          if (!granted) {
            setPing('需要授权访问 ' + base + '（可到设置页保存一次触发授权）', 'err');
            return;
          }
        }
        chrome.runtime.sendMessage({ type: 'asr-ping', base }, (r) => {
          void chrome.runtime.lastError;
          if (r && r.ok) {
            const dev = r.info && r.info.device ? '（' + r.info.device + '）' : '';
            setPing('连接正常' + dev, 'ok');
          } else {
            setPing('连接失败：' + ((r && r.error) || '后台无响应'), 'err');
          }
        });
      },
    });
    pingRow.appendChild(pingBtn);
    voice.appendChild(pingRow);
    voice.appendChild(pingOut);
    body.appendChild(voice);

    const net = panelSection(T('panel.section.net'));
    net.appendChild(
      panelInput(
        'Google 镜像地址',
        'googleUrl',
        'https://你的-worker.workers.dev',
        'url',
        '能访问 Google 但被验证码拦截时填这里，留空用官方接口。'
      )
    );
    body.appendChild(net);

    const llm = panelSection(T('panel.section.llm'));
    // 预设：选一家自动把 base / model 填好，仍然可以手改
    const presets = window.DXT_LLM_PRESETS || [];
    if (presets.length) {
      llm.appendChild(
        panelSelect(
          '服务商预设',
          'llmPreset',
          presets.map((x) => ({ value: x.value, label: x.label })),
          true
        )
      );
    }
    llm.appendChild(panelInput('Base URL', 'llmBase', 'https://api.deepseek.com/v1', 'url'));
    llm.appendChild(panelInput('API Key', 'llmKey', 'sk-...', 'password'));
    llm.appendChild(panelInput('模型名称', 'llmModel', 'deepseek-chat', 'text'));
    body.appendChild(llm);

    const other = panelSection(T('panel.section.other'));
    other.appendChild(panelInput('腾讯混元 Key', 'hunyuanKey', 'sk-...', 'password'));
    other.appendChild(panelInput('混元模型', 'hunyuanModel', 'hunyuan-lite', 'text'));
    other.appendChild(panelInput('DeepL Key', 'deeplKey', 'xxxxxxxx-xxxx...:fx', 'password'));
    other.appendChild(panelInput('有道 appKey', 'youdaoAppKey', '有道智云应用 ID', 'text'));
    other.appendChild(panelInput('有道 appSecret', 'youdaoAppSecret', '有道智云应用密钥', 'password'));
    other.appendChild(panelInput('LibreTranslate 地址', 'libreUrl', 'https://你的实例地址', 'url'));
    other.appendChild(panelInput('LibreTranslate Key', 'libreKey', '如实例需要', 'password'));
    // —— 新增源凭据（用哪个填哪个，留空即视为未配置）——
    other.appendChild(panelInput('百度 appid', 'baiduAppId', '百度翻译开放平台的 APP ID', 'text'));
    other.appendChild(panelInput('百度密钥', 'baiduKey', '百度翻译开放平台的密钥', 'password'));
    other.appendChild(panelInput('腾讯云 SecretId', 'tencentSecretId', '腾讯云机器翻译 TMT 的 SecretId', 'text'));
    other.appendChild(panelInput('腾讯云 SecretKey', 'tencentSecretKey', '腾讯云机器翻译 TMT 的 SecretKey', 'password'));
    other.appendChild(panelInput('DeepLX 地址', 'deeplxUrl', 'https://你的-deeplx/translate', 'url'));
    other.appendChild(panelInput('Yandex API Key', 'yandexKey', 'AQVN...', 'password'));
    other.appendChild(panelInput('Yandex folderId', 'yandexFolder', 'b1g...', 'text'));
    other.appendChild(panelInput('Azure Key', 'azureKey', 'xxxxxxxx', 'password'));
    other.appendChild(panelInput('Azure 区域', 'azureRegion', 'eastasia', 'text'));
    other.appendChild(panelInput('Cloudflare 账号 ID', 'cfAccount', 'xxxxxxxx', 'text'));
    other.appendChild(panelInput('Cloudflare Token', 'cfToken', 'xxxxxxxx', 'password'));
    other.appendChild(panelInput('Google Cloud Key', 'gcloudKey', 'AIza...', 'password'));
    other.appendChild(panelInput('Gemini Key', 'geminiKey', 'AIza...', 'password'));
    other.appendChild(panelInput('Gemini 模型', 'geminiModel', 'gemini-2.0-flash', 'text'));
    other.appendChild(panelInput('Claude Key', 'claudeKey', 'sk-ant-...', 'password'));
    other.appendChild(panelInput('Claude 模型', 'claudeModel', 'claude-3-5-haiku-latest', 'text'));
    other.appendChild(
      el('p', {
        cls: 'dxt-p-hint',
        text: '自定义接口地址首次使用需要在扩展图标弹窗里点「更多设置」授权一次访问权限，其余项目在这里改完即生效。',
      })
    );
    body.appendChild(other);

    /* —— 操作 —— */
    const acts = el('div', { cls: 'dxt-p-actions' });

    // 当前处于「连续失败」状态时，给一个明确的重试入口。
    // 翻译源失效时用户最需要的两件事：换源（上面的下拉）和重试（这里）。
    if (consecutiveFailures >= 3) {
      const warn = el('div', { cls: 'dxt-p-warn' });
      warn.appendChild(
        el('span', {
          cls: 'dxt-p-warn-text',
          text: '翻译连续失败 ' + consecutiveFailures + ' 次，可能是翻译源不可用。',
        })
      );
      warn.appendChild(
        el('button', {
          cls: 'dxt-p-btn',
          type: 'button',
          text: '重试失败的消息',
          onClick: () => {
            retryFailedMessages();
            panelStatus('已重试失败的消息');
          },
        })
      );
      body.appendChild(warn);
    }

    acts.appendChild(
      el('button', {
        cls: 'dxt-p-btn primary',
        type: 'button',
        text: '翻译当前页',
        onClick: () => {
          try {
            chrome.runtime.sendMessage({ type: 'reset-health' });
          } catch {
            /* ignore */
          }
          recoverFailedMessages();
          scanAll(true);
          panelStatus('已开始翻译当前页');
        },
      })
    );
    acts.appendChild(
      el('button', {
        cls: 'dxt-p-btn',
        type: 'button',
        text: '测试翻译源',
        onClick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          panelStatus('测试中…');
          try {
            const res = await new Promise((resolve) => {
              chrome.runtime.sendMessage(
                {
                  type: 'translate',
                  text: 'Hello, welcome to Discord! This is a translation test.',
                  provider: panelVals.provider,
                  target: panelVals.target,
                },
                (r) => resolve(r || null)
              );
            });
            if (res && res.ok) panelStatus('✓ ' + res.text, 'ok');
            else panelStatus('✗ ' + ((res && res.error) || '失败'), 'err');
          } catch (err) {
            panelStatus('✗ ' + ((err && err.message) || err), 'err');
          } finally {
            btn.disabled = false;
          }
        },
      })
    );
    acts.appendChild(
      el('button', {
        cls: 'dxt-p-btn',
        type: 'button',
        text: '清除缓存',
        onClick: async () => {
          try {
            await chrome.storage.local.set({ dxt_cache_v1: {}, dxt_cache_reset: crypto.randomUUID() });
            inflight.clear();
            cache.clear();
            panelStatus('缓存已清除');
          } catch (err) {
            panelStatus('清除失败：' + ((err && err.message) || err), 'err');
          }
        },
      })
    );
    // 导出 / 导入设置：换设备、备份、发给别人复现问题都用得上
    acts.appendChild(
      el('button', {
        cls: 'dxt-p-btn',
        type: 'button',
        text: T('panel.exportSettings'),
        onClick: async () => {
          try {
            const all = await chrome.storage.sync.get(DEFAULTS);
            const payload = {
              app: 'dxt',
              version: (chrome.runtime.getManifest() || {}).version || '',
              exportedAt: new Date().toISOString(),
              settings: all,
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], {
              type: 'application/json',
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'dxt-settings.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            panelStatus(T('panel.status.exported'), 'ok');
          } catch (e) {
            panelStatus(T('panel.status.saveFail') + '：' + ((e && e.message) || e), 'err');
          }
        },
      })
    );
    acts.appendChild(
      el('button', {
        cls: 'dxt-p-btn',
        type: 'button',
        text: T('panel.importSettings'),
        onClick: () => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.json,application/json';
          input.addEventListener('change', async () => {
            const file = input.files && input.files[0];
            if (!file) return;
            try {
              const text = await file.text();
              const data = JSON.parse(text);
              const src = data && data.settings ? data.settings : data;
              if (!src || typeof src !== 'object') throw new Error('bad');
              // 只接收已知设置项，避免把乱七八糟的键写进存储
              const clean = {};
              for (const k of Object.keys(DEFAULTS)) {
                if (src[k] !== undefined) clean[k] = src[k];
              }
              if (!Object.keys(clean).length) throw new Error('empty');
              await chrome.storage.sync.set(clean);
              panelStatus(T('panel.status.imported'), 'ok');
            } catch {
              panelStatus(T('panel.status.importFail'), 'err');
            }
          });
          input.click();
        },
      })
    );
    body.appendChild(acts);

    /* —— 维护：诊断 + 更新 —— */
    const acts2 = el('div', { cls: 'dxt-p-actions' });
    acts2.appendChild(
      el('button', {
        cls: 'dxt-p-btn',
        type: 'button',
        text: '复制诊断信息',
        onClick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const info = collectDiagnostics();
            const text = JSON.stringify(info, null, 2);
            let copied = false;
            try {
              await navigator.clipboard.writeText(text);
              copied = true;
            } catch {
              /* 页面可能禁止剪贴板，退回 execCommand */
            }
            if (!copied) {
              const ta = document.createElement('textarea');
              ta.value = text;
              ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
              (document.body || document.documentElement).appendChild(ta);
              ta.select();
              try {
                document.execCommand('copy');
                copied = true;
              } catch {
                /* ignore */
              }
              ta.remove();
            }
            panelStatus(
              copied ? '诊断信息已复制，可直接粘贴给开发者' : '复制失败，请手动从控制台查看',
              copied ? 'ok' : 'err'
            );
          } catch (err) {
            panelStatus('诊断失败：' + ((err && err.message) || err), 'err');
          } finally {
            btn.disabled = false;
          }
        },
      })
    );
    acts2.appendChild(
      el('button', {
        cls: 'dxt-p-btn',
        type: 'button',
        text: '检查更新',
        onClick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          // 商店版由浏览器负责更新，这里只提示
          if (typeof DXT_BUILD !== 'undefined' && DXT_BUILD.store) {
            panelStatus('商店版由 Microsoft Edge 加载项商店自动更新，无需手动检查。', 'ok');
            btn.disabled = false;
            return;
          }
          panelStatus('检查中…');
          try {
            const info = await new Promise((resolve) => {
              try {
                chrome.runtime.sendMessage({ type: 'check-update', force: true }, (r) => {
                  if (chrome.runtime.lastError) resolve(null);
                  else resolve(r || null);
                });
              } catch {
                resolve(null);
              }
            });
            if (!info) {
              panelStatus('检查更新失败：后台无响应，请刷新页面后重试。', 'err');
            } else if (!info.ok) {
              panelStatus('检查更新失败：' + (info.error || '网络错误'), 'err');
            } else if (!info.hasUpdate) {
              panelStatus('已是最新版本 v' + (info.current || ''), 'ok');
            } else {
              const url = info.download || info.url || '';
              panelStatus('发现新版本 v' + info.latest + '（当前 v' + info.current + '），点击「前往下载」', 'ok');
              // 换成「前往下载」按钮，避免用户还要去别处找
              btn.textContent = '前往下载';
              btn.classList.add('primary');
              btn.onclick = null;
              btn.addEventListener('click', () => {
                if (url) window.open(url, '_blank', 'noopener');
                panelStatus('已打开下载页面');
              });
              btn.disabled = false;
              return;
            }
          } catch (err) {
            panelStatus('检查更新失败：' + ((err && err.message) || err), 'err');
          } finally {
            btn.disabled = false;
          }
        },
      })
    );
    body.appendChild(acts2);

    const status = el('p', { cls: 'dxt-p-status' });
    status.setAttribute('role', 'status');

    /* —— 页脚：版本号 —— */
    const foot = el('div', { cls: 'dxt-p-foot' });
    let version = '';
    try {
      version = chrome.runtime.getManifest().version || '';
    } catch {
      version = '';
    }
    const isStore = typeof DXT_BUILD !== 'undefined' && DXT_BUILD.store;
    foot.appendChild(el('span', { cls: 'dxt-p-ver', text: 'v' + (version || '?') }));
    foot.appendChild(
      el('span', {
        cls: 'dxt-p-ver-note',
        text: isStore ? '商店版 · 自动更新' : '自托管版 · 可手动检查更新',
      })
    );
    body.appendChild(foot);

    // 分组只控制可见性。搜索时跨组查找，不重建输入框，也不读取密码值。
    const groups = [
      ['chat', ui('常用', 'Chat'), [basic, sel]],
      ['look', ui('外观', 'View'), [look]],
      ['words', ui('词库', 'Words'), [term, rules]],
      ['media', ui('字幕', 'Live'), [sub, voice]],
      ['api', ui('接口', 'API'), [llm, other, net]],
      ['tools', ui('工具', 'Tools'), [acts, acts2, foot]],
    ];
    const dock = el('div', { cls: 'dxt-p-dock' });
    const translate = acts.querySelector('.primary');
    translate.textContent = ui('翻译当前页', 'Translate page');
    dock.append(translate, status);
    const entries = [];
    for (const [id, label, sections] of groups) {
      const button = el('button', { cls: 'dxt-p-tab', type: 'button', text: label, onClick() {
        currentGroup = id;
        search.value = '';
        filterPanel();
      } });
      nav.appendChild(button);
      for (const section of sections) {
        const items = Array.from(section.children).filter((node) =>
          node.matches('.dxt-p-field, .dxt-p-row, .dxt-p-btn'));
        entries.push({ id, button, section, items });
      }
    }
    function filterPanel() {
      const q = search.value.trim().toLowerCase();
      let any = false;
      for (const { id, button, section, items } of entries) {
        button.setAttribute('aria-pressed', String(!q && id === currentGroup));
        const heading = section.querySelector('.dxt-p-h3')?.textContent || '';
        const full = !q || heading.toLowerCase().includes(q);
        let match = false;
        for (const item of items) {
          const key = item.querySelector('[data-k]')?.dataset.k || '';
          item.hidden = !full && !(item.textContent + ' ' + key).toLowerCase().includes(q);
          if (!item.hidden) match = true;
        }
        section.hidden = q ? !match : id !== currentGroup;
        if (!section.hidden) any = true;
      }
      empty.hidden = any;
      body.scrollTop = 0;
    }
    search.addEventListener('input', filterPanel);
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && search.value) {
        event.preventDefault();
        event.stopPropagation();
        search.value = '';
        filterPanel();
      }
    });
    filterPanel();
    const warning = body.querySelector('.dxt-p-warn');
    if (warning) body.prepend(warning);
    root.append(body, dock);
    (document.body || document.documentElement).appendChild(root);
    panelRoot = root;
    return root;
  }

  /** 把最新设置同步进面板控件：直接按 panelVals 重建（控件很少，简单可靠） */
  function syncPanel() {
    if (!panelRoot) return;
    // 重建前先关掉下拉浮层，否则旧浮层会留在 body 上
    if (panelMenuCloser) panelMenuCloser();
    const scrollTop = panelRoot.querySelector('.dxt-p-body')?.scrollTop || 0;
    const query = panelRoot.querySelector('.dxt-p-search-input').value;
    const searching = document.activeElement === panelRoot.querySelector('.dxt-p-search-input');
    const wasOpen = !panelRoot.hidden;
    const activeKey = document.activeElement?.dataset?.k || '';
    panelRoot.remove();
    panelRoot = null;
    const root = buildPanel();
    root.hidden = !wasOpen;
    const body = root.querySelector('.dxt-p-body');
    const search = root.querySelector('.dxt-p-search-input');
    if (query) {
      search.value = query;
      search.dispatchEvent(new Event('input'));
    }
    if (searching) search.focus({ preventScroll: true });
    if (body) body.scrollTop = scrollTop;
    paintPanel(root, isLightPage());
    if (wasOpen) positionPanel();
    // 重建后把焦点还给刚才编辑的输入框，否则输入会被打断
    if (activeKey) {
      const again = root.querySelector('[data-k="' + activeKey + '"]');
      if (again) {
        again.focus();
        if (again.setSelectionRange && typeof again.value === 'string') {
          try {
            again.setSelectionRange(again.value.length, again.value.length);
          } catch {
            /* 某些 input 类型不支持 */
          }
        }
      }
    }
  }

  async function loadPanelVals() {
    // 默认值只有 shared/settings.js 这一处，复制一份再叠上已保存的值
    const base = { ...DEFAULTS };
    try {
      const s = await chrome.storage.sync.get(base);
      panelVals = { ...base, ...s };
    } catch {
      panelVals = { ...base };
    }
  }

  /** 面板跟着悬浮按钮走：优先贴在按钮下方，放不下就翻到上方，左右自动夹回可视区 */
  function positionPanel() {
    if (!panelRoot || !fab) return;
    const fr = fab.getBoundingClientRect();
    const pw = panelRoot.offsetWidth || 368;
    const ph = panelRoot.offsetHeight || 658;
    const gap = 8;
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // 水平：面板左边对齐按钮，超出右边界就往左推
    let left = fr.right - pw;
    if (left < margin) left = margin;
    if (left + pw > vw - margin) left = Math.max(margin, vw - margin - pw);

    // 垂直：按钮下方放得下就放下方，否则放上方，都不行就贴边
    let top = fr.bottom + gap;
    if (top + ph > vh - margin) {
      const above = fr.top - gap - ph;
      top = above >= margin ? above : Math.max(margin, vh - margin - ph);
    }

    panelRoot.style.left = Math.round(left) + 'px';
    panelRoot.style.top = Math.round(top) + 'px';
    panelRoot.style.right = 'auto';
    panelRoot.style.bottom = 'auto';
  }

  async function togglePanel(force) {
    const want = force === undefined ? !(panelRoot && !panelRoot.hidden) : !!force;
    if (!want) {
      // 收起面板前先关掉可能打开的下拉浮层（它挂在 body 上，不会跟着消失）
      if (panelMenuCloser) panelMenuCloser();
      if (panelRoot) panelRoot.hidden = true;
      return;
    }
    currentGroup = 'chat';
    await loadPanelVals();
    // 每次打开都按最新设置重建，保证控件显示的是当前值
    if (panelRoot) {
      panelRoot.remove();
      panelRoot = null;
    }
    const root = buildPanel();
    root.hidden = false;
    pageIsLightAt = 0;
    paintPanel(root, isLightPage());
    positionPanel();
    panelStatus('');
  }

  /* ---------------- 悬浮开关 / 提示 ---------------- */

  /* ---------------- 悬浮开关：拖动 + 位置记忆 ---------------- */

  const FAB_POS_KEY = 'dxt_fab_pos';
  const FAB_SIZE = 50; // 与 content.css 里的 .dxt-fab 宽高一致
  const FAB_MARGIN = 8; // 距离窗口边缘至少留这么多
  let fabDrag = null;
  let fabSuppressClick = false;
  // 拖动监听挂在 window 上（而不是按钮自己）：
  // 某些浏览器 / CDP 注入的鼠标事件里 setPointerCapture 不生效，
  // 挂 window 才能保证拖动过程中一直收到 pointermove
  let fabDragListening = false;

  /** 把坐标夹在可视区域内（窗口缩小后也不会跑到屏幕外） */
  function clampFabPos(x, y) {
    const maxX = Math.max(FAB_MARGIN, window.innerWidth - FAB_SIZE - FAB_MARGIN);
    const maxY = Math.max(FAB_MARGIN, window.innerHeight - FAB_SIZE - FAB_MARGIN);
    return {
      x: Math.min(Math.max(FAB_MARGIN, x), maxX),
      y: Math.min(Math.max(FAB_MARGIN, y), maxY),
    };
  }

  /** 应用位置：有记录就用 left/top，没有就用默认的右上角 */
  function applyFabPos(pos) {
    if (!fab) return;
    if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') {
      fab.style.left = '';
      fab.style.top = '';
      fab.style.right = '';
      fab.dataset.dxtPos = '';
      return;
    }
    const p = clampFabPos(pos.x, pos.y);
    fab.style.left = p.x + 'px';
    fab.style.top = p.y + 'px';
    fab.style.right = 'auto';
    fab.dataset.dxtPos = '1';
  }

  async function loadFabPos() {
    // 优先 sync（跨设备、跨页面稳定），再退到 local，最后是 sessionStorage 兜底
    try {
      const r = await chrome.storage.sync.get(FAB_POS_KEY);
      if (r[FAB_POS_KEY]) return r[FAB_POS_KEY];
    } catch {
      /* ignore */
    }
    try {
      const r = await chrome.storage.local.get(FAB_POS_KEY);
      if (r[FAB_POS_KEY]) return r[FAB_POS_KEY];
    } catch {
      /* ignore */
    }
    try {
      const raw = sessionStorage.getItem(FAB_POS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      /* ignore */
    }
    return null;
  }

  function saveFabPos(pos) {
    // 三处都写：sync 跨设备，local 兜住刷新，sessionStorage 兜住扩展重载
    try {
      chrome.storage.sync.set({ [FAB_POS_KEY]: pos });
    } catch {
      /* ignore */
    }
    try {
      chrome.storage.local.set({ [FAB_POS_KEY]: pos });
    } catch {
      /* ignore */
    }
    try {
      sessionStorage.setItem(FAB_POS_KEY, JSON.stringify(pos));
    } catch {
      /* ignore */
    }
  }

  function fabPointerDown(e) {
    if (e.button !== 0) return;
    const rect = fab.getBoundingClientRect();
    fabDrag = {
      startX: e.clientX,
      startY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      moved: false,
    };
    fab.classList.add('dxt-dragging');
    // 捕获指针：鼠标移出按钮也能继续收到事件（部分环境不生效，下面还有兜底）
    try {
      fab.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!fabDragListening) {
      fabDragListening = true;
      window.addEventListener('pointermove', fabPointerMove, true);
      window.addEventListener('pointerup', fabPointerUp, true);
      window.addEventListener('pointercancel', fabPointerUp, true);
      window.addEventListener('mousemove', fabMouseMove, true);
      window.addEventListener('mouseup', fabMouseUp, true);
    }
  }

  function fabStopListening() {
    if (!fabDragListening) return;
    fabDragListening = false;
    window.removeEventListener('pointermove', fabPointerMove, true);
    window.removeEventListener('pointerup', fabPointerUp, true);
    window.removeEventListener('pointercancel', fabPointerUp, true);
    window.removeEventListener('mousemove', fabMouseMove, true);
    window.removeEventListener('mouseup', fabMouseUp, true);
  }

  function fabPointerMove(e) {
    if (!fabDrag) return;
    const dx = e.clientX - fabDrag.startX;
    const dy = e.clientY - fabDrag.startY;
    if (!fabDrag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (!fabDrag.moved) {
      fabDrag.moved = true;
      // 拖起来时顺手把面板收掉，免得挡视线
      togglePanel(false);
    }
    const p = clampFabPos(fabDrag.originX + dx, fabDrag.originY + dy);
    fab.style.left = p.x + 'px';
    fab.style.top = p.y + 'px';
    fab.style.right = 'auto';
    if (e.cancelable) e.preventDefault();
  }

  /** 兼容只发 mouse 事件的环境（没有 pointer 事件时走这条） */
  function fabMouseMove(e) {
    if (!fabDrag) return;
    fabPointerMove(e);
  }

  function fabPointerUp(e) {
    if (!fabDrag) return;
    const wasDrag = fabDrag.moved;
    fabDrag = null;
    fab.classList.remove('dxt-dragging');
    fabStopListening();
    try {
      if (e && e.pointerId !== undefined) fab.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!wasDrag) return; // 没移动：交给 click 处理

    const rect = fab.getBoundingClientRect();
    // 吸附：离左右哪边近就贴哪边（可在设置里关掉，关掉后停在松手位置）
    const cx = rect.left + rect.width / 2;
    // 「拖动后吸附到边缘」可以在设置里关掉；关掉后就停在松手的位置
    const snapX = settings.fabSnap === false ? rect.left : cx < window.innerWidth / 2 ? FAB_MARGIN : window.innerWidth - FAB_SIZE - FAB_MARGIN;
    const pos = clampFabPos(snapX, rect.top);
    applyFabPos(pos);
    saveFabPos(pos);

    // 拖动结束后的那次 click 不要触发面板
    fabSuppressClick = true;
    setTimeout(() => {
      fabSuppressClick = false;
    }, 80);
  }

  function fabMouseUp(e) {
    if (!fabDrag) return;
    fabPointerUp(e);
  }

  /** 绑定拖动：超过 3px 才算拖动，松手后吸附到边缘 */
  function bindFabDrag() {
    fab.addEventListener('pointerdown', fabPointerDown);
    fab.addEventListener('mousedown', (e) => {
      // 有 pointer 事件时不必再走一遍 mouse 分支
      if (typeof window.PointerEvent === 'function') return;
      fabPointerDown(e);
    });

    // 窗口尺寸变化时把按钮拉回可视区
    window.addEventListener('resize', () => {
      if (fab && fab.dataset.dxtPos) {
        const rect = fab.getBoundingClientRect();
        const p = clampFabPos(rect.left, rect.top);
        applyFabPos(p);
      }
      if (panelRoot && !panelRoot.hidden) positionPanel();
    });
  }

  function ensureFab() {
    if (fab) return;
    fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'dxt-fab';
    // 图标由 CSS 的 background-image 提供（icons/fab.png），这里不放文字，
    // 只保留无障碍标签
    fab.setAttribute('aria-label', '翻译器设置');
    fab.setAttribute('role', 'button');
    // 内容脚本注入的 CSS 里相对路径会按页面地址解析，拿不到扩展内图片，
    // 所以这里用 chrome.runtime.getURL() 算出绝对地址传给 CSS
    try {
      if (chrome.runtime && typeof chrome.runtime.getURL === 'function') {
        fab.style.setProperty('--dxt-fab-icon', `url("${chrome.runtime.getURL('icons/fab.png')}")`);
      }
    } catch {
      /* 取不到就用圆盘兜底，不影响功能 */
    }
    fab.addEventListener('click', (e) => {
      // 刚拖完的那次 click 忽略掉
      if (fabSuppressClick) {
        fabSuppressClick = false;
        return;
      }
      // 按住 Shift 点击 / 右键：仍然快速切换开关（保留原有肌肉记忆）
      if (e.shiftKey) {
        quickToggle();
        return;
      }
      // 点击永远打开面板。
      //
      // 以前这里有个「失败 ≥3 次时点击改为重试失败消息」的分支，结果翻译源一挂，
      // 用户想打开面板换源却怎么点都在重试 —— 面板根本打不开。
      // 重试现在放在面板里的「重试失败的消息」按钮上，点击行为保持可预测。
      togglePanel();
    });
    fab.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      quickToggle();
    });
    (document.body || document.documentElement).appendChild(fab);
    bindFabDrag();
    // 恢复上一次拖动后的位置（没有记录就保持默认的右上角）
    loadFabPos().then((pos) => {
      if (pos && fab && fab.isConnected) applyFabPos(pos);
    });
    updateFab();
  }

  /** 快速开关自动翻译（Shift+点击 / 右键悬浮按钮） */
  function quickToggle() {
    setEnabled(!settings.enabled);
    toast(settings.enabled ? '自动翻译已开启' : '自动翻译已关闭');
  }

  /** 选了服务商预设就把 Base URL / 模型一起填好 */
  async function applyLlmPreset(value) {
    const list = window.DXT_LLM_PRESETS || [];
    const hit = list.find((x) => x.value === value);
    if (!hit || hit.value === 'custom') return;
    try {
      await chrome.storage.sync.set({ llmBase: hit.base, llmModel: hit.model });
    } catch {
      /* ignore */
    }
  }

  /** 重置失败状态并重扫一遍：面板里的「重试失败的消息」用它 */
  function retryFailedMessages() {
    consecutiveFailures = 0;
    document.querySelectorAll('[data-dxt-state="fail"]').forEach((n) => {
      delete n.dataset.dxtState;
      delete n.dataset.dxtFailAt;
      delete n.dataset.dxtFails;
      delete n.dataset.dxtBusyAt;
    });
    try {
      chrome.runtime.sendMessage({ type: 'reset-health' });
    } catch {
      /* ignore */
    }
    scanAll(true);
    updateFab();
  }

  /** 快捷键命令：由后台从 chrome.commands 转发过来 */
  function runCommand(command) {
    if (command === 'toggle-translate') {
      quickToggle();
      return;
    }
    if (command === 'translate-selection') {
      // 直接翻当前选区；没有选区就提示一下
      const sel = window.getSelection();
      const text = sel && !sel.isCollapsed ? String(sel.toString() || '').trim() : '';
      if (!text) {
        toast('先选中要翻译的文字');
        return;
      }
      let rect = null;
      try {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        if (r && (r.width || r.height)) rect = r;
      } catch {
        /* ignore */
      }
      openSelCard(rect || { left: 24, top: 80, right: 120, bottom: 100 }, text);
      return;
    }
    if (command === 'translate-composer') {
      translateComposerNow();
      return;
    }
  }

  /**
   * 快捷键：把当前聚焦的输入框内容翻成目标语言并写回。
   * 和「发送前翻译」的区别是：这里手动触发，不会在回车时自动翻。
   */
  async function translateComposerNow() {
    const active = document.activeElement;
    let composer = isComposerEl(active) ? active : null;
    if (!composer) {
      // 没有聚焦在输入框里：找一个最像消息输入框的（排除搜索栏）
      const all = Array.from(document.querySelectorAll(CE_SEL + ', textarea')).filter(isComposerEl);
      composer = all[all.length - 1] || null;
    }
    if (!composer) {
      toast('没找到输入框');
      return;
    }
    const text = composerText(composer).replace(/\u200b/g, '').trim();
    if (!text) {
      toast('输入框是空的');
      return;
    }
    toast('正在翻译…');
    const res = await requestTranslation(text, true, settings.outgoingTarget || settings.target);
    const out = res && res.ok ? String(res.text || '').trim() : '';
    if (!out) {
      toast('翻译失败');
      return;
    }
    const ok = await setComposerText(composer, out);
    toast(ok ? '已翻译并替换' : '写入失败，请手动复制');
  }

  function updateFab() {
    if (!fab) return;
    fab.style.display = settings.showFab === false ? 'none' : '';
    fab.dataset.on = settings.enabled ? 'true' : 'false';
    fab.dataset.error = consecutiveFailures >= 3 ? 'true' : 'false';
    if (consecutiveFailures >= 3) {
      fab.title = '翻译连续失败：点击打开设置（可换翻译源）';
    } else {
      fab.title = settings.enabled
        ? '翻译器：点击打开设置（Shift+点击快速关闭）'
        : '翻译器：点击打开设置（Shift+点击快速开启）';
    }
  }

  /* ---------------- 更新提示（页面内，非侵入式） ---------------- */

  const UPDATE_DISMISS_KEY = 'dxt_update_dismiss';

  function showUpdateBar(info) {
    if (document.getElementById('dxt-update-bar')) return;
    const bar = document.createElement('div');
    bar.id = 'dxt-update-bar';

    const txt = document.createElement('div');
    txt.className = 'dxt-ub-text';
    const title = document.createElement('strong');
    title.textContent = `翻译器有新版本 v${info.latest}`;
    txt.appendChild(title);
    const notes = String(info.notes || '')
      .replace(/[#*`>]/g, '')
      .replace(/\r/g, '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4)
      .join(' · ');
    if (notes) {
      const p = document.createElement('span');
      p.textContent = notes.slice(0, 160);
      txt.appendChild(p);
    }

    const actions = document.createElement('div');
    actions.className = 'dxt-ub-actions';

    const dl = document.createElement('button');
    dl.className = 'dxt-ub-btn primary';
    dl.textContent = '前往下载';
    dl.addEventListener('click', () => {
      window.open(info.download || info.url, '_blank', 'noopener');
      close();
    });

    const later = document.createElement('button');
    later.className = 'dxt-ub-btn';
    later.textContent = '稍后提醒';
    later.addEventListener('click', async () => {
      try {
        await chrome.storage.local.set({
          [UPDATE_DISMISS_KEY]: {
            version: info.latest,
            day: new Date().toISOString().slice(0, 10),
          },
        });
      } catch {
        /* ignore */
      }
      close();
    });

    const close = () => {
      bar.remove();
    };

    actions.appendChild(dl);
    actions.appendChild(later);
    bar.appendChild(txt);
    bar.appendChild(actions);
    (document.body || document.documentElement).appendChild(bar);
  }

  let updateTimer = null;

  async function checkForUpdate() {
    try {
      const info = await new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage({ type: 'check-update' }, (res) => {
            if (chrome.runtime.lastError) resolve(null);
            else resolve(res || null);
          });
        } catch {
          resolve(null);
        }
      });
      if (!info || !info.ok || !info.hasUpdate) return;
      const r = await chrome.storage.local.get(UPDATE_DISMISS_KEY);
      const rec = r[UPDATE_DISMISS_KEY] || {};
      const today = new Date().toISOString().slice(0, 10);
      if (rec.version === info.latest && rec.day === today) return;
      showUpdateBar(info);
    } catch {
      /* 离线或后台未响应时静默忽略 */
    }
  }

  /** 页面常驻（SPA）时定期复查，并在切回标签页时再查一次 */
  function scheduleUpdateChecks() {
    // 商店版由 Edge 加载项商店负责更新，页面里不再弹自更新提示
    if (typeof DXT_BUILD !== 'undefined' && DXT_BUILD.store) return;
    const run = () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    };
    setTimeout(run, 3000);
    clearInterval(updateTimer);
    updateTimer = setInterval(run, 30 * 60 * 1000); // 每 30 分钟
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    });
  }

  function toast(msg) {
    let el = document.getElementById('dxt-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dxt-toast';
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = msg;
    el.style.display = 'block';
    clearTimeout(el.__dxtTimer);
    el.__dxtTimer = setTimeout(() => {
      el.style.display = 'none';
    }, 6000);
  }

  function onFailure(error) {
    stats.failed++;
    consecutiveFailures++;
    updateFab();
    const msg = String(error || '');
    // 语种本身不受当前免费源支持：给出针对性提示，而不是反复刷「服务不可用」
    if (/不支持该语种|免费源有限|该语言暂无可用翻译源/.test(msg)) {
      if (Date.now() - lastLangWarnAt > 30000) {
        lastLangWarnAt = Date.now();
        toast('该语种当前免费源支持有限，建议在设置中启用「大模型」翻译（DeepSeek 等）。');
      }
      return;
    }
    if (consecutiveFailures >= 3 && Date.now() - lastWarnAt > 60000) {
      lastWarnAt = Date.now();
      // 所有网络源都失败时，主动提供「离线内置翻译」的下载入口
      if (settings.provider !== 'builtin' && builtinSupported() && lastBuiltinPair) {
        showBuiltinPrompt(lastBuiltinPair);
        toast('翻译源暂时不可用，可下载浏览器内置翻译包离线使用。');
      } else {
        toast('翻译暂时失败，会自动重试：' + msg.slice(0, 60));
      }
    }
  }

  async function setEnabled(v) {
    settings.enabled = !!v;
    try {
      await chrome.storage.sync.set({ enabled: settings.enabled });
    } catch {
      /* ignore */
    }
    applyEnabled();
  }

  function applyEnabled() {
    generation++;
    drainQueue('设置已更新');
    if (settings.enabled) {
      scanAll();
    } else {
      clearTranslations();
    }
    updateFab();
  }

  /* ---------------- 发送前翻译（输入框） ---------------- */

  const OUTGOING_LANGS = new Set([
    'zh', 'zh-cn', 'zh-tw', 'en', 'ja', 'ko', 'ru', 'fr', 'de', 'es', 'pt', 'it',
    'ar', 'tr', 'th', 'vi', 'id', 'hi', 'pl', 'nl', 'uk',
  ]);
  const OUTGOING_PREFIX_RE = /^\s*([a-z]{2}(?:-[a-z]{2})?)\s*[:：]\s*/i;
  let outgoingBusy = false;
  let outgoingComposing = false;
  // 输入法组词期间（中文/日文等）回车是在选词，不是发送
  window.addEventListener(
    'compositionstart',
    () => {
      outgoingComposing = true;
    },
    true
  );
  window.addEventListener(
    'compositionend',
    () => {
      setTimeout(() => {
        outgoingComposing = false;
      }, 80);
    },
    true
  );

  // contenteditable 的「开启」有四种写法，都等价于可编辑：
  //   contenteditable / contenteditable="" / contenteditable="true" / contenteditable="plaintext-only"
  // YouTube 的聊天输入框用的是空值写法（<div id="input" contenteditable>），
  // 只匹配 ="true" 会漏掉它，导致发送前翻译完全不触发。
  const CE_SEL = '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

  function isEditableEl(el) {
    if (!el || el.nodeType !== 1) return false;
    const v = el.getAttribute && el.getAttribute('contenteditable');
    return v === '' || v === 'true' || v === 'plaintext-only';
  }

  /** Discord 的编辑器是 Slate，只有模拟粘贴能同步它的内部模型 */
  function isDiscordLike() {
    return SITE === 'discord';
  }

  /** 输入框里的纯文本（contenteditable 与 textarea/input 两种模型） */
  function composerText(el) {
    if (!el) return '';
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return String(el.value || '');
    return (el.innerText || '').replace(/\u200b/g, '');
  }

  function isTextField(el) {
    const tag = el && el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      return type === 'text' || type === 'search';
    }
    return false;
  }

  /**
   * 是不是「搜索框」。Fluxer 的搜索栏也是 contenteditable，
   * 而且它比消息输入框更容易被选中 —— 必须排除，否则会把搜索词翻掉。
   */
  function looksLikeSearch(el) {
    if (!el || !el.getAttribute) return false;
    if ((el.getAttribute('type') || '').toLowerCase() === 'search') return true;
    if (el.getAttribute('role') === 'searchbox') return true;
    const hay = [
      String(el.className || ''),
      el.getAttribute('data-flx') || '',
      el.getAttribute('placeholder') || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('name') || '',
    ]
      .join(' ')
      .toLowerCase();
    return /search|搜索|查询/.test(hay);
  }

  /** 是不是我们自己注入的界面（面板、划词卡片、更新条…） */
  function isOurUI(el) {
    if (!el || !el.closest) return false;
    try {
      return !!el.closest(
        '.dxt-panel, .dxt-sel-card, .dxt-sel-pill, .dxt-update-bar, #dxt-toast, #dxt-subtitle, .dxt-p-menu'
      );
    } catch {
      return false;
    }
  }

  /**
   * 这个元素能不能当输入框（contenteditable / textarea / 文本 input）。
   * 必须排除自家 UI：面板里有十几个设置输入框，如果被当成消息输入框，
   * 在「Claude 模型」这类字段里按回车就会触发发送前翻译、把内容改写掉。
   */
  function isComposerEl(el) {
    if (!el || el.nodeType !== 1) return false;
    if (!isEditableEl(el) && !isTextField(el)) return false;
    if (looksLikeSearch(el)) return false;
    if (isOurUI(el)) return false;
    return true;
  }

  function composerFromTarget(t) {
    if (!t || t.nodeType !== 1 || !t.closest) return null;
    // 先按最近的可编辑元素找（contenteditable 或 textarea）
    let el = t.closest(CE_SEL) || t.closest('textarea') || t.closest('input[type="text"]');
    if (!el) return null;
    if (!isComposerEl(el)) return null;
    return el;
  }

  /** 粗略判断文字是否已经是目标语言（避免把英文再翻一遍） */
  function looksLikeTargetLang(text, target) {
    const c = scriptCounts(text);
    const t = String(target || '').toLowerCase();
    const hasLatin = c.latin > 0;
    const noCjk = c.cjk === 0 && c.kana === 0 && c.hangul === 0;
    if (t.startsWith('zh')) return c.cjk > 0 && c.kana === 0 && c.hangul === 0;
    if (t.startsWith('ja')) return c.kana > 0;
    if (t.startsWith('ko')) return c.hangul > 0;
    if (t.startsWith('ru') || t.startsWith('uk')) return c.cyrillic > 0;
    if (t.startsWith('ar')) return c.arabic > 0;
    if (t.startsWith('th')) return c.thai > 0;
    if (t.startsWith('hi')) return c.devanagari > 0;
    // 拉丁语系（en/fr/de/es/...）：全是拉丁字母就认为已是目标语言
    return hasLatin && noCjk && c.cyrillic === 0 && c.arabic === 0;
  }

  function sameTextClient(a, b) {
    const n = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return n(a) === n(b);
  }

  async function setComposerText(composer, text) {
    const current = () => composerText(composer).replace(/\u200b/g, '').trim();
    if (sameTextClient(current(), text)) return true;

    const selectAll = () => {
      composer.focus();
      if (isTextField(composer) && typeof composer.select === 'function') {
        try {
          composer.select();
          return;
        } catch {
          /* 退回 execCommand */
        }
      }
      try {
        document.execCommand('selectAll');
      } catch {
        /* ignore */
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !composer.contains(sel.anchorNode)) {
        const range = document.createRange();
        range.selectNodeContents(composer);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      try {
        document.dispatchEvent(new Event('selectionchange'));
      } catch {
        /* ignore */
      }
    };

    // 不同站点的编辑器「把 DOM 同步到内部模型」的方式不一样，所以按顺序试几种写法，
    // 只要 DOM 对上了就停。特别注意 YouTube：它的输入框只在 input 事件里读 DOM，
    // 只做「模拟粘贴」会改掉 DOM 但模型还是原文，发出去就成了原文。
    //
    //   insertText : execCommand 原生编辑命令，会派发 beforeinput/input，
    //                大多数编辑器（YouTube 的 Polymer、Twitch、Telegram）靠它同步
    //   paste      : 模拟粘贴，Slate 系（Discord）唯一可靠的方式
    //   dom        : 直接改 DOM 再补一个 input 事件，最后的兜底
    const order = isDiscordLike() ? ['paste', 'insertText', 'dom'] : ['insertText', 'paste', 'dom'];

    const fireInput = () => {
      try {
        composer.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            inputType: 'insertText',
            data: text,
          })
        );
      } catch {
        try {
          composer.dispatchEvent(new Event('input', { bubbles: true }));
        } catch {
          /* ignore */
        }
      }
    };

    const apply = (mode) => {
      if (mode === 'insertText') {
        let ok = false;
        try {
          ok = document.execCommand('insertText', false, text);
        } catch {
          ok = false;
        }
        // execCommand 返回 false 时 DOM 可能没变，交给调用方的校验决定是否继续
        return ok;
      }
      if (mode === 'paste') {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        composer.dispatchEvent(
          new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })
        );
        return true;
      }
      // dom：直接写，再补 input 让站点自己去读
      if (isTextField(composer)) {
        composer.value = text;
      } else {
        composer.textContent = text;
      }
      fireInput();
      return true;
    };

    for (const mode of order) {
      for (let attempt = 0; attempt < 2; attempt++) {
        selectAll();
        await sleep(mode === 'paste' ? 150 : 50); // 粘贴要等 selectionchange 传播
        try {
          apply(mode);
        } catch {
          /* 换下一种写法 */
        }
        await sleep(120);
        if (sameTextClient(current(), text)) {
          // dom 写法绕过了原生事件，这里补一次 input 帮站点同步模型；
          // insertText / paste 已经派发过，不再重复（避免重复插入）
          if (mode === 'dom') fireInput();
          return true;
        }
      }
    }
    return false;
  }

  async function sendComposer(composer, expected) {
    // 先置忙，确保接下来这次合成的 Enter 不会被自己再拦截一次
    outgoingBusy = true;
    // 关键：等编辑器把译文真正写进 DOM / 内部状态，再派发 Enter。
    // 否则 Slate/React 可能拿旧状态把原文发出去（表现为「看到翻译了，发出去还是原文」）。
    const deadline = Date.now() + 1500;
    let el = composer;
    let retried = false;
    let tries = 0;
    while (expected && Date.now() < deadline) {
      const active = document.activeElement;
      if (isEditableEl(active)) {
        el = active; // React 可能重建过编辑器节点，用当前聚焦的那个
      }
      const now = composerText(el).replace(/\u200b/g, '').trim();
      if (sameTextClient(now, expected)) break;
      tries++;
      if (!retried && tries >= 6) {
        // 迟迟没写进去：再写一次，避免节点被替换后内容丢失
        retried = true;
        await setComposerText(el, expected);
      }
      await sleep(40);
    }
    await sleep(150); // 再留一帧给 React/Slate 提交内部状态

    const readNow = () => {
      const node = composer.isConnected ? composer : el;
      return composerText(node).replace(/\u200b/g, '').trim();
    };
    const cleared = () => {
      const now = readNow();
      return !now || !sameTextClient(now, expected || '');
    };
    const pressEnter = (type) => {
      try {
        el.focus();
        el.dispatchEvent(
          new KeyboardEvent(type, {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          })
        );
        return true;
      } catch {
        return false;
      }
    };

    pressEnter('keydown');
    await sleep(220);

    // 有些站点的输入框不响应合成的 keydown，但会响应 keypress 或发送按钮。
    // 只在「文字还留在输入框里」时才补，避免重复发送。
    if (!cleared()) {
      pressEnter('keypress');
      await sleep(200);
    }
    if (!cleared()) {
      const btn = findSendButton();
      if (btn) {
        try {
          btn.click();
        } catch {
          /* ignore */
        }
        await sleep(200);
      }
    }

    setTimeout(() => {
      outgoingBusy = false;
    }, 400);
  }

  /** 找发送按钮（YouTube / Twitch 的输入框对合成 Enter 不一定买账） */
  function findSendButton() {
    const selectors = [
      'yt-live-chat-message-input-renderer #send-button',
      '#send-button',
      '[data-a-target="chat-send-button"]',
      'button[data-test-selector="chat-send-button"]',
    ];
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el && !el.disabled) return el;
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  async function handleOutgoingEnter(e) {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (outgoingComposing || e.keyCode === 229) return; // 输入法选词中，交给输入法处理
    if (outgoingBusy) return; // 自己派发的 Enter，放行
    if (!settings.enabled || !settings.outgoingEnabled) return;
    const composer = composerFromTarget(e.target);
    if (!composer) return;

    const raw = composerText(composer);
    const text = raw.replace(/\u200b/g, '').trim();
    if (!text || text.length > 2000) return;

    e.preventDefault();
    e.stopPropagation();

    let target = settings.outgoingTarget || 'en';
    let body = text;
    let usedPrefix = false;
    const m = text.match(OUTGOING_PREFIX_RE);
    if (m && OUTGOING_LANGS.has(m[1].toLowerCase())) {
      const rest = text.slice(m[0].length).trim();
      if (rest) {
        target = m[1].toLowerCase();
        body = rest;
        usedPrefix = true;
      }
    }

    if (looksLikeTargetLang(body, target)) {
      // 已经是目标语言：去掉语言前缀后原样发送
      if (usedPrefix) await setComposerText(composer, body);
      await sendComposer(composer, body);
      return;
    }

    outgoingBusy = true;
    let out = body;
    try {
      const res = await requestTranslation(body, true, target);
      out = res && res.ok ? String(res.text || '') : '';
      if (!out || sameTextClient(out, body)) out = body;
      if (settings.outgoingKeepOriginal && out !== body) out = out + '\n' + body;
    } catch {
      out = body;
    }
    const applied = await setComposerText(composer, out);
    if (!applied) {
      // 写不进去就取消发送：绝不发混合内容，也不破坏输入框
      toast('发送前翻译失败：已取消发送（再按一次回车可直接发送原文）');
      outgoingBusy = false;
      return;
    }
    await sendComposer(composer, out);
  }

  /* ---------------- 启动 ---------------- */

  async function init() {
    // 只在受支持的站点里工作：YouTube 的 content script 带 all_frames，
    // 若某些帧不是目标站点，直接退出，避免凭空多出一个悬浮按钮
    if (SITE === 'other') return;
    const stopThemeWatch = watchSiteTheme();

    try {
      const s = await chrome.storage.sync.get(DEFAULTS);
      settings = { ...DEFAULTS, ...s };
    } catch {
      /* 使用默认值 */
    }
    try {
      const dbg = await chrome.storage.local.get('dxt_no_batch');
      noBatch = dbg && dbg.dxt_no_batch === true;
    } catch {
      /* ignore */
    }

    // 子框架只负责翻译，不注入任何界面元素（否则 iframe 里会多出一个悬浮按钮）
    if (!IN_FRAME && settings.showFab !== false) ensureFab();
    startFrameReporting();
    startCaptionPolling();
    if (settings.speechEnabled) {
      // 页面加载时开关就是开的（比如刷新过），等媒体元素就绪再接管
      setTimeout(() => {
        if (alive && settings.speechEnabled && !speechNode) {
          startSpeech().then((r) => {
            if (r && !r.ok) toast('主播语音：' + r.error);
          });
        }
      }, 2500);
    }
    // 调试/测试用：没有真实音轨时也能把「识别文本 → 翻译 → 字幕条」这段跑通
    try {
      window.__DXT_FEED_SPEECH__ = (text) => onSpeechText(text);
      // 直接喂一段 PCM，验证「编码 → 送 ASR → 翻译 → 字幕条」整条链路（不需要真实音轨）
      window.__DXT_FEED_AUDIO__ = (samples) => sendSpeechChunk(samples);
    } catch {
      /* ignore */
    }
    applyEnabled();

    // 打开页面后静默检查更新，并定期复查（SPA 常驻时也能发现新版本）
    if (!IN_FRAME) scheduleUpdateChecks();

    // Fluxer 的侧边栏在登录后才出现，页面加载时先启动频道轮询
    if (isFluxer() && settings.channelTranslate) ensureFluxerChannelPolling();

    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    // 划词翻译：选中消息里的文字后出现「译」按钮（可在设置里改为选中即翻译）
    // selectionchange 在拖动过程中就会触发，先记住选区，mouseup 时即使选区被页面清掉也能用快照
    document.addEventListener('selectionchange', rememberSelection);
    // 发送前翻译：拦截输入框里的 Enter
    window.addEventListener('keydown', handleOutgoingEnter, true);
    window.addEventListener(
      'mouseup',
      (e) => {
        if (e.target && e.target.closest && e.target.closest('.dxt-sel-pill, .dxt-sel-card, .dxt-panel, .dxt-p-menu')) return;
        handleSelection();
      },
      true
    );
    document.addEventListener('mousedown', (e) => {
      const t = e.target;
      if (t && t.closest && (t.closest('.dxt-sel-pill') || t.closest('.dxt-sel-card') || t.closest('.dxt-panel')))
        return;
      lastSel = null;
      removePill();
      removeCard();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        removePill();
        removeCard();
        if (panelRoot && !panelRoot.hidden) {
          togglePanel(false);
          e.stopPropagation();
        }
      }
    });
    // 点击面板外部时收起（面板内部点击不处理；下拉浮层挂在 body 上，要单独排除）
    document.addEventListener('mousedown', (e) => {
      if (!panelRoot || panelRoot.hidden) return;
      if (panelRoot.contains(e.target)) return;
      if (fab && fab.contains(e.target)) return;
      if (e.target && e.target.closest && e.target.closest('.dxt-p-menu')) return;
      togglePanel(false);
    });
    window.addEventListener('scroll', () => removePill(), true);
    window.addEventListener('resize', () => {
      removePill();
      removeCard();
    });

    // 兜底扫描：兜住虚拟列表回收、SPA 路由切换等漏网场景
    setInterval(() => {
      if (!alive || !settings.enabled) return;
      if (document.visibilityState === 'hidden') return;
      // 队列积压时先消化积压，避免越扫越多
      if (QUEUE_HI.length + QUEUE_LO.length > 8) return;
      scanAll();
    }, 3000);

    // 清理卡死的 busy 状态（后台被回收、请求异常等极端情况）
    setInterval(() => {
      if (!alive) return;
      document.querySelectorAll('[data-dxt-state="busy"]').forEach((n) => {
        if (Date.now() - Number(n.dataset.dxtBusyAt || 0) > 25000) {
          delete n.dataset.dxtState;
          delete n.dataset.dxtBusyAt;
        }
      });
    }, 10000);

    // 切回标签页时，给失败消息一次立即重试的机会
    document.addEventListener('visibilitychange', () => {
      if (!alive || document.visibilityState !== 'visible') return;
      if (!settings.enabled) return;
      recoverFailedMessages();
      scanAll();
    });

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.dxt_cache_reset) {
          cache.clear();
          inflight.clear();
        }
        if (area !== 'sync') return;
        let changed = false;
        for (const [k, v] of Object.entries(changes)) {
          if (k === 'llmKey' || k === 'llmBase' || k === 'llmModel') continue;
          if (settings[k] !== v.newValue) {
            settings[k] = v.newValue;
            changed = true;
          }
        }
        if (!changed) return;
        if (changes.showFab) updateFab();
        // 悬浮按钮位置：别的标签页拖动过，这里也跟着动
        if ('dxt_fab_pos' in changes && fab) applyFabPos(changes.dxt_fab_pos.newValue);
        // 面板开着时，外部（弹窗/设置页）改了设置也要跟着刷新控件；
        // 面板自己写入的改动不回灌，否则会重建控件、丢输入焦点。
        // 例外：界面语言必须立刻重建 —— 否则选了英文，面板上的中文要等下次打开才变。
        const forceRebuild = 'uiLang' in changes;
        if (panelRoot && !panelRoot.hidden && (!panelSelfSave || forceRebuild)) {
          loadPanelVals().then(() => syncPanel());
        }
        // 大模型预设：选一家就把 Base URL / 模型填好（'custom' 不动，让用户自己填）
        if ('llmPreset' in changes) applyLlmPreset(changes.llmPreset.newValue);
        // 主播语音开关：打开就抓音轨，关掉就停
        if ('speechEnabled' in changes) {
          if (settings.speechEnabled) {
            // popup 里点「用标签页音频翻译主播」时后台已经在抓了，别重复启动
            chrome.runtime.sendMessage({ type: 'tab-audio-state' }, (r) => {
              void chrome.runtime.lastError;
              if (r && r.active) {
                speechMode = 'tab';
                return;
              }
              startSpeech().then((res) => {
                if (res && !res.ok) toast('主播语音：' + res.error);
              });
            });
          } else {
            stopSpeech();
          }
        }
        // 重新打开字幕开关：允许再尝试开启 CC（否则上一轮的「试满」会一直拦着）
        if ('subtitleEnabled' in changes && settings.subtitleEnabled) {
          captionCcTried = false;
          captionCcAttempts = 0;
          captionCcStartAt = 0;
        }
        // 频道列表翻译开关：关闭时清掉，开启时立即翻译
        if ('channelTranslate' in changes) {
          if (settings.channelTranslate) {
            // 延后一拍：同一批设置变更后面还会 generation++ / drainQueue，
            // 立刻发起的话请求会被当场取消，频道名就被标成 fail/skip 了
            setTimeout(() => {
              if (!alive || !settings.enabled || !settings.channelTranslate) return;
              channelScan(true);
              if (isFluxer()) fluxerChannelScan(true);
            }, 80);
          } else {
            clearChannelTranslations();
            if (isFluxer()) clearFluxerChannelTranslations();
          }
        }
        // 只影响「怎么显示」的设置：就地重绘已有译文块，不用重新请求翻译
        if (changes.panelGlass && panelRoot) paintPanel(panelRoot, isLightPage());
        const appearanceKeys = ['transStyle', 'hoverOriginal', 'ttsEnabled', 'favEnabled'];
        if (appearanceKeys.some((k) => k in changes)) refreshTransBlocks();
        else if (changes.transLayout) refreshLayouts();

        // 影响翻译结果的设置才需要清空重译；划词开关之类只更新状态即可。
        // 术语表和规则会改变译文本身，所以也走重译路径。
        const retranslateKeys = [
          'enabled',
          'target',
          'provider',
          'skipSameLang',
          'termEnabled',
          'termTable',
          'rulesEnabled',
          'rulesList',
        ];
        const needRetranslate = retranslateKeys.some((k) => k in changes);
        if (!needRetranslate) return;
        generation++;
        drainQueue('设置已更新');
        clearTranslations();
        // 用户手动换源/换语言：立即解除后台熔断，马上尝试新源
        try {
          chrome.runtime.sendMessage({ type: 'reset-health' });
        } catch {
          /* ignore */
        }
        if (settings.enabled) scanAll();
        updateFab();
      });
    } catch {
      /* ignore */
    }

    try {
      chrome.runtime.onMessage.addListener((msg, sender, respond) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'dxt-theme') {
          respond({ light: isLightPage() });
          return;
        }
        if (msg.type === 'translate-all') {
          // 手动触发时同时解除熔断并重试失败消息
          try {
            chrome.runtime.sendMessage({ type: 'reset-health' });
          } catch {
            /* ignore */
          }
          recoverFailedMessages();
          scanAll(true);
          respond({ ok: true, translated: stats.translated });
          return;
        }
        // 后台用 tabCapture 抓到的语音：识别出的文字回传到这里
        if (msg.type === 'dxt-speech-text') {
          // 关掉开关后可能还有在途请求，别让迟到的结果突然弹出字幕
          if (!settings.speechEnabled) {
            respond({ ok: true });
            return;
          }
          if (!speechMode) speechMode = 'tab'; // 后台抓的音频
          onSpeechText(msg.text);
          respond({ ok: true });
          return;
        }
        // 浏览器快捷键（Alt+Q / Alt+S / Alt+I）由后台转发到这里
        if (msg.type === 'dxt-command') {
          runCommand(msg.command);
          respond({ ok: true });
          return;
        }
        if (msg.type === 'get-stats') {
          respond({ ok: true, translated: stats.translated, failed: stats.failed, enabled: settings.enabled });
          return;
        }
        if (msg.type === 'diagnose') {
          respond(collectDiagnostics());
          return;
        }
      });
    } catch {
      /* ignore */
    }

    window.addEventListener('pagehide', () => {
      alive = false;
      stopThemeWatch();
      observer.disconnect();
      // 卸载时把还在跑的定时器停掉，避免残留回调
      clearInterval(captionTimer);
      captionTimer = null;
      clearTimeout(speechSilentTimer);
      speechSilentTimer = null;
      clearInterval(updateTimer);
      updateTimer = null;
    });
  }

  init();
})();

