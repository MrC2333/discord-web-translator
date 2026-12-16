/* 术语表 / 规则 / 界面语言 —— 纯函数，可单独单测
 *
 * 为什么单独放一个文件：这些逻辑（占位符保护、词边界、规则优先级、翻译文案）
 * 是「会悄悄出错」的类型，放在 5000 行的 content.js 里很难验证。
 * 这里保持零 DOM 依赖，Node 里可以直接 require 跑单测。
 */
(function (root) {
  'use strict';

  /* ============================ 术语表 ============================ */

  /**
   * 解析术语表。每行一条，`源=译名`（也接受 Tab 分隔），`#` 开头是注释。
   * 例：
   *   Zelda = 塞尔达
   *   AI    人工智能
   */
  function parseTerms(text) {
    const out = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^(.+?)\s*[=\t]\s*(.+)$/);
      if (!m) continue;
      const from = m[1].trim();
      const to = m[2].trim();
      if (!from || !to) continue;
      out.push({ from, to });
    }
    // 长的先匹配，避免短词抢走长词的一部分
    out.sort((a, b) => b.from.length - a.from.length);
    return out;
  }

  /** 全是 ASCII 且含字母的术语才需要词边界（AI 不该匹配 train） */
  function needsWordBoundary(s) {
    return /^[\x20-\x7e]+$/.test(s) && /[A-Za-z]/.test(s);
  }

  function escapeRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildTermRegex(terms) {
    if (!terms || !terms.length) return null;
    const parts = terms.map((t) => {
      const esc = escapeRe(t.from);
      if (needsWordBoundary(t.from)) {
        // 前后不能紧邻字母/数字/下划线
        return `(?<![A-Za-z0-9_])(?:${esc})(?![A-Za-z0-9_])`;
      }
      return esc;
    });
    try {
      return new RegExp(parts.join('|'), 'gi');
    } catch {
      return null;
    }
  }

  const TOKEN_OPEN = '\u27E6'; // ⟦
  const TOKEN_CLOSE = '\u27E7'; // ⟧

  /**
   * 把原文里的术语换成 ⟦T1⟧ 这种占位符。
   * 送翻译时占位符一般会被原样保留，翻完再换成指定译名，就能强制译名一致。
   */
  function protectTerms(text, terms) {
    const src = String(text == null ? '' : text);
    const re = buildTermRegex(terms);
    if (!re) return { text: src, tokens: [] };

    const tokens = [];
    const lower = new Map();
    for (const t of terms) {
      const k = t.from.toLowerCase();
      if (!lower.has(k)) lower.set(k, t.to);
    }

    const out = src.replace(re, (m) => {
      const to = lower.get(m.toLowerCase());
      if (!to) return m;
      tokens.push({ key: tokens.length + 1, to });
      return TOKEN_OPEN + 'T' + tokens.length + TOKEN_CLOSE;
    });
    return { text: out, tokens };
  }

  /**
   * 把占位符换回译名。
   * 翻译服务可能把 ⟦T1⟧ 改成 [T1] / 【T1】 / (1) 等，所以还原要宽容。
   */
  function restoreTerms(text, tokens) {
    const src = String(text == null ? '' : text);
    if (!tokens || !tokens.length) return src;
    const map = new Map(tokens.map((t) => [String(t.key), t.to]));
    return src.replace(/[\u27E6[【(〔]\s*T?\s*(\d+)\s*[\u27E7\]】)〕]/g, (m, n) => {
      const to = map.get(String(n));
      return to === undefined ? m : to;
    });
  }

  /** 术语表里有多少条有效条目（面板上显示用） */
  function countTerms(text) {
    return parseTerms(text).length;
  }

  /* ============================ 规则 ============================ */

  /**
   * 解析翻译规则。每行一条，`+` 强制翻译、`-` 跳过；可限定范围：
   *   -刷屏              内容含「刷屏」就不翻
   *   +公告              内容含「公告」就翻（优先级高于 -）
   *   -user:某用户       这个人的消息不翻
   *   -channel:general   这个频道不翻
   */
  function parseRules(text) {
    const deny = [];
    const allow = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const sign = line[0];
      if (sign !== '+' && sign !== '-') continue;
      let body = line.slice(1).trim();
      if (!body) continue;
      let scope = 'any';
      const m = body.match(/^(user|channel|content)\s*[:：]\s*(.+)$/i);
      if (m) {
        scope = m[1].toLowerCase();
        body = m[2].trim();
      }
      if (!body) continue;
      (sign === '+' ? allow : deny).push({ scope, value: body.toLowerCase() });
    }
    return { deny, allow };
  }

  /**
   * 判断一条消息要不要翻译。
   * 返回 'allow' / 'deny' / null（没命中任何规则，按默认处理）。
   * 优先级：先看 allow（强制翻），再看 deny（跳过）。
   */
  function ruleDecision(ctx, rules) {
    if (!rules) return null;
    const allow = rules.allow || [];
    const deny = rules.deny || [];
    if (!allow.length && !deny.length) return null;

    const c = ctx || {};
    const text = String(c.text || '').toLowerCase();
    const author = String(c.author || '').toLowerCase();
    const channel = String(c.channel || '').toLowerCase();

    const hay = {
      any: text + '\n' + author + '\n' + channel,
      content: text,
      user: author,
      channel: channel,
    };

    const hit = (list) => list.some((r) => (hay[r.scope] || '').includes(r.value));

    if (hit(allow)) return 'allow';
    if (hit(deny)) return 'deny';
    return null;
  }

  /* ============================ 界面语言 ============================ */

  const I18N = {
    zh: {
      // 面板
      'panel.title': '翻译器设置',
      'panel.section.basic': '接收消息',
      'panel.section.selection': '划词与发送',
      'panel.section.subtitle': '主播字幕（YouTube）',
      'panel.section.voice': '主播语音（抓页面音轨）',
      'panel.section.look': '译文外观',
      'panel.section.term': '术语表',
      'panel.section.rules': '翻译规则',
      'panel.section.net': '网络与接口',
      'panel.section.llm': '大模型（OpenAI 兼容）',
      'panel.section.other': '其它翻译源',
      'panel.autoTranslate': '自动翻译',
      'panel.target': '目标语言',
      'panel.provider': '翻译源',
      'panel.showFab': '显示页面悬浮按钮',
      'panel.fabSnap': '拖动后吸附到边缘',
      'panel.skipSameLang': '跳过已是目标语言的消息',
      'panel.channelTranslate': '翻译左侧频道列表',
      'panel.selectionTranslate': '选中文字后显示翻译按钮',
      'panel.selectionAuto': '选中后立即翻译（不点按钮）',
      'panel.outgoingEnabled': '开启发送前翻译',
      'panel.outgoingTarget': '发送目标语言',
      'panel.outgoingKeepOriginal': '译文下方附带原文',
      'panel.subtitleEnabled': '翻译主播说话的字幕',
      'panel.subtitleShowOriginal': '字幕条同时显示原文',
      'panel.subtitleAutoCC': '没字幕时自动打开 CC',
      'panel.speechEnabled': '翻译主播说话的声音',
      'panel.asrBase': '语音识别接口',
      'panel.asrKey': '语音识别 Key',
      'panel.asrModel': '语音识别模型',
      'panel.testAsr': '测试语音识别连接',
      'panel.transLayout': '译文位置',
      'layout.auto': '自动（短句行内）',
      'layout.inline': '跟在原文后',
      'layout.below': '另起一行',
      'panel.glass': '毛玻璃面板',
      'panel.transStyle': '译文样式',
      'panel.hoverOriginal': '鼠标悬停显示原文',
      'panel.ttsEnabled': '译文旁显示朗读按钮',
      'panel.favEnabled': '译文旁显示收藏按钮',
      'panel.termEnabled': '启用术语表（强制译名）',
      'panel.termTable': '术语表（每行一条：原文=译名）',
      'panel.rulesEnabled': '启用翻译规则',
      'panel.rulesList': '规则（+强制 / -跳过，可写 user: / channel:）',
      'panel.uiLang': '界面语言',
      'panel.translatePage': '翻译当前页',
      'panel.testProvider': '测试翻译源',
      'panel.clearCache': '清除缓存',
      'panel.copyDiag': '复制诊断信息',
      'panel.checkUpdate': '检查更新',
      'panel.exportSettings': '导出设置',
      'panel.importSettings': '导入设置',
      'panel.searchSettings': '搜索设置项…',
      'panel.status.saved': '已保存',
      'panel.status.saveFail': '保存失败',
      'panel.status.testing': '测试中…',
      'panel.status.translating': '已开始翻译当前页',
      'panel.status.cacheCleared': '缓存已清除',
      'panel.status.diagCopied': '诊断信息已复制，可直接粘贴给开发者',
      'panel.status.copyFail': '复制失败，请手动从控制台查看',
      'panel.status.exported': '设置已导出',
      'panel.status.imported': '设置已导入，正在应用…',
      'panel.status.importFail': '导入失败：不是有效的设置文件',
      'panel.status.upToDate': '已是最新版本',
      'panel.status.checkFail': '检查更新失败',
      'panel.status.foundNew': '发现新版本',
      'panel.status.goDownload': '前往下载',
      'panel.status.opened': '已打开下载页面',
      'panel.foot.store': '商店版 · 自动更新',
      'panel.foot.self': '自托管版 · 可手动检查更新',
      'style.none': '普通',
      'style.underline': '下划线',
      'style.marker': '马克笔',
      'style.quote': '侧边竖线',
      'style.blur': '模糊（悬停清晰）',
      'style.highlight': '底色高亮',
      // 弹窗
      'popup.target': '目标语言',
      'popup.provider': '翻译源',
      'popup.outgoing': '发送前翻译',
      'popup.outgoingTarget': '发送目标语言',
      'popup.translatePage': '翻译当前页消息',
      'popup.tabAudio': '翻译标签页音频',
      'popup.copyDiag': '复制诊断信息',
      'popup.more': '更多设置',
      'popup.checkUpdate': '检查更新',
      'popup.autoTranslate': '自动翻译外语消息',
      // 通用
      'common.on': '开',
      'common.off': '关',
      'common.save': '保存',
      'common.cancel': '取消',
      'common.close': '关闭',
      'common.copy': '复制',
      'common.speak': '朗读',
      'common.fav': '收藏',
      'common.unfav': '取消收藏',
      'common.favAdded': '已收藏',
      'common.favRemoved': '已取消收藏',
      'common.speakUnsupported': '这个浏览器不支持朗读',
      'common.termCount': '条术语',
      'common.ruleCount': '条规则',
      'common.collapse': '收起 / 展开译文',
      'common.hoverOrig': '悬停查看原文',
      'tts.langMissing': '译文语言不支持朗读',
    },
    en: {
      'panel.title': 'Translator settings',
      'panel.section.basic': 'Settings',
      'panel.section.selection': 'Selection & sending',
      'panel.section.subtitle': 'Streamer subtitles (YouTube)',
      'panel.section.voice': 'Streamer speech (page audio)',
      'panel.section.look': 'Translation appearance',
      'panel.section.term': 'Glossary',
      'panel.section.rules': 'Translation rules',
      'panel.section.net': 'Network & endpoints',
      'panel.section.llm': 'LLM (OpenAI compatible)',
      'panel.section.other': 'Other providers',
      'panel.autoTranslate': 'Auto translate',
      'panel.target': 'Target language',
      'panel.provider': 'Provider',
      'panel.showFab': 'Show floating button',
      'panel.fabSnap': 'Snap to edge after dragging',
      'panel.skipSameLang': 'Skip messages already in the target language',
      'panel.channelTranslate': 'Translate the channel list',
      'panel.selectionTranslate': 'Show a translate button on selection',
      'panel.selectionAuto': 'Translate immediately on selection',
      'panel.outgoingEnabled': 'Translate before sending',
      'panel.outgoingTarget': 'Send target language',
      'panel.outgoingKeepOriginal': 'Append the original below the translation',
      'panel.subtitleEnabled': "Translate the streamer's captions",
      'panel.subtitleShowOriginal': 'Show the original in the subtitle bar',
      'panel.subtitleAutoCC': 'Auto-enable CC when there are no captions',
      'panel.speechEnabled': "Translate the streamer's speech",
      'panel.asrBase': 'Speech recognition endpoint',
      'panel.asrKey': 'Speech recognition key',
      'panel.asrModel': 'Speech recognition model',
      'panel.testAsr': 'Test speech recognition',
      'panel.transLayout': 'Translation position',
      'layout.auto': 'Auto (short inline)',
      'layout.inline': 'Inline',
      'layout.below': 'Below',
      'panel.glass': 'Glass panel',
      'panel.transStyle': 'Translation style',
      'panel.hoverOriginal': 'Show the original on hover',
      'panel.ttsEnabled': 'Show a speak button',
      'panel.favEnabled': 'Show a favourite button',
      'panel.termEnabled': 'Enable the glossary (force terms)',
      'panel.termTable': 'Glossary (one per line: source=target)',
      'panel.rulesEnabled': 'Enable translation rules',
      'panel.rulesList': 'Rules (+force / -skip, supports user: / channel:)',
      'panel.uiLang': 'Interface language',
      'panel.translatePage': 'Translate this page',
      'panel.testProvider': 'Test provider',
      'panel.clearCache': 'Clear cache',
      'panel.copyDiag': 'Copy diagnostics',
      'panel.checkUpdate': 'Check for updates',
      'panel.exportSettings': 'Export settings',
      'panel.importSettings': 'Import settings',
      'panel.searchSettings': 'Search settings…',
      'panel.status.saved': 'Saved',
      'panel.status.saveFail': 'Save failed',
      'panel.status.testing': 'Testing…',
      'panel.status.translating': 'Translating this page',
      'panel.status.cacheCleared': 'Cache cleared',
      'panel.status.diagCopied': 'Diagnostics copied — paste them to the developer',
      'panel.status.copyFail': 'Copy failed, check the console',
      'panel.status.exported': 'Settings exported',
      'panel.status.imported': 'Settings imported, applying…',
      'panel.status.importFail': 'Import failed: not a valid settings file',
      'panel.status.upToDate': 'Up to date',
      'panel.status.checkFail': 'Update check failed',
      'panel.status.foundNew': 'New version found',
      'panel.status.goDownload': 'Go to download',
      'panel.status.opened': 'Download page opened',
      'panel.foot.store': 'Store build · auto update',
      'panel.foot.self': 'Self-hosted · check manually',
      'style.none': 'Plain',
      'style.underline': 'Underline',
      'style.marker': 'Marker',
      'style.quote': 'Side bar',
      'style.blur': 'Blurred (clear on hover)',
      'style.highlight': 'Highlight',
      'popup.target': 'Target language',
      'popup.provider': 'Provider',
      'popup.outgoing': 'Translate before sending',
      'popup.outgoingTarget': 'Send target language',
      'popup.translatePage': 'Translate messages on this page',
      'popup.tabAudio': 'Translate the streamer from tab audio',
      'popup.copyDiag': 'Copy diagnostics',
      'popup.more': 'More settings',
      'popup.checkUpdate': 'Check for updates',
      'popup.autoTranslate': 'Automatically translate foreign messages',
      'common.on': 'on',
      'common.off': 'off',
      'common.save': 'Save',
      'common.cancel': 'Cancel',
      'common.close': 'Close',
      'common.copy': 'Copy',
      'common.speak': 'Speak',
      'common.fav': 'Favourite',
      'common.unfav': 'Remove favourite',
      'common.favAdded': 'Added to favourites',
      'common.favRemoved': 'Removed from favourites',
      'common.speakUnsupported': 'This browser cannot speak',
      'common.termCount': 'terms',
      'common.ruleCount': 'rules',
      'common.collapse': 'Collapse / expand',
      'common.hoverOrig': 'Hover to see the original',
      'tts.langMissing': 'The translated language cannot be spoken',
    },
  };

  /** 取一条界面文案；找不到就回退到中文，再回退到 key 本身 */
  function translate(lang, key, fallback) {
    const dict = I18N[lang] || I18N.zh;
    if (dict && dict[key] != null) return dict[key];
    if (I18N.zh[key] != null) return I18N.zh[key];
    return fallback === undefined ? key : fallback;
  }

  const api = {
    parseTerms,
    countTerms,
    protectTerms,
    restoreTerms,
    buildTermRegex,
    parseRules,
    ruleDecision,
    translate,
    I18N,
    TOKEN_OPEN,
    TOKEN_CLOSE,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DXT_EXTRAS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
