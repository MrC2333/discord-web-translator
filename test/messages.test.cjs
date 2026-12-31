'use strict';

// 执行内容脚本本身的消息生命周期与观察器。DOM、站点文本和网络返回由测试控制。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../content/content.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + 1);
  assert(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const code = [
  section('  const MSG_SEL =', '  // 是否运行在子框架'),
  section('  const rowRecords =', '  /** 处理一条消息行'),
  section('  function processTwitchRow(', '  function twitchScan('),
  section('  function processYouTubeRow(', '  function youtubeScan('),
  section('  const SCAN_BUDGET =', '  function scanAll('),
  section('  function resetContentState(', '  function scheduleQuoteStaleCheck('),
  section('  function retryFailedMessages()', '  /** 快捷键命令'),
  section('  function resetCaptionTranslation()', '  function removeSubtitle()'),
  section('  function clearTranslations()', '  /* ---------------- 诊断'),
].join('\n');
const settle = () => new Promise(resolve => setImmediate(resolve));
function harness(site) {
  let now = 100, observer, wrap = null;
  const calls = [], rendered = [], timers = [], sources = new WeakMap();
  const msg = {};
  const row = {
    textContent: '', dataset: {}, isConnected: true,
    closest: sel => sel.includes('chat-line-message') || sel.includes('yt-live-chat') || sel.includes('message-content-') ? row : null,
    querySelector: sel => sel === '#message' ? (row.textContent ? msg : null) : wrap,
    insertBefore: add, appendChild: add,
  };
  msg.parentElement = row;
  function add(node) {
    wrap = node;
    rendered.push(node.text);
  }
  function makeTransBlock(src, text) {
    const node = { text, classList: { add() {} }, matches: () => true, remove() { wrap = null; } };
    sources.set(node, src);
    return node;
  }
  const read = node => node.textContent;
  const ctx = vm.createContext({
    generation: 0, alive: true, settings: { enabled: true }, stats: { translated: 0, failed: 0 },
    normalize: s => s.trim(), isVisible: () => true, shouldTranslate: Boolean,
    isTwitch: () => site === 'twitch', isYouTube: () => site === 'youtube',
    tgRowSelector: () => 'message-content-', isTelegram: () => site.startsWith('telegram'), isFluxer: () => site === 'fluxer',
    usesDiscordMsgSel: site === 'discord', extractText: read, extractFluxerText: read,
    extractTelegramText: read, extractYouTubeText: read, extractTwitchText: read,
    ruleVerdict: text => text === 'blocked' ? 'deny' : null, authorOf: () => '', rowContext: s => s,
    requestTranslation: text => new Promise(resolve => calls.push({ text, resolve })),
    makeTransBlock, twitchHostFor: r => r, dedupeFluxerRow() {},
    render(r, text, translated) { add(makeTransBlock(text, translated)); },
    sources, consecutiveFailures: 0, onFailure() {}, updateFab() {},
    Date: { now: () => now }, FAIL_COOLDOWN_MS: 10000,
    staleTimers: new Map(), setTimeout(fn) { timers.push(fn); return timers.length; },
    MutationObserver: class { constructor(fn) { observer = fn; } },
    cache: new Map(), chrome: { runtime: { sendMessage() {} } },
    document: { querySelectorAll: sel => sel.includes('fail') && row.dataset.dxtState === 'fail' ? [row] : [] }, clearChannelTranslations() {}, clearFluxerChannelTranslations() {},
    captionLastResult: '', captionLastTranslated: '', captionRequest: 0, captionRetryAt: 0,
    subtitleSource: '', fluxerScanTimer: null,
    scanAll(force) { ctx.processContentEl(row, force); },
    fluxerScan() { ctx.reconcileRow(row); },
    scheduleTgScan() { timers.push(() => ctx.reconcileRow(row)); },
  });
  vm.runInContext(code, ctx);
  const process = site === 'twitch' ? ctx.processTwitchRow : site === 'youtube' ? ctx.processYouTubeRow : ctx.processContentEl;
  return { row, ctx, calls, rendered, timers, run: () => process(row),
    tick(ms) { now += ms; for (const fn of timers.splice(0)) fn(); },
    edit(text) {
      row.textContent = text;
      observer([{ type: 'characterData', target: { nodeType: 3, parentElement: row }, addedNodes: [], removedNodes: [] }]);
    },
    outside() { observer([{ type: 'characterData', target: { nodeType: 1, closest: () => null }, addedNodes: [], removedNodes: [] }]); },
    notify() { observer([{ type: 'childList', target: row, addedNodes: [wrap], removedNodes: [] }]); },
    async reply(i, text) { calls[i].resolve(text ? { ok: true, text } : { ok: false }); await settle(); },
  };
}

for (const site of ['discord', 'telegram-a', 'telegram-k', 'fluxer', 'twitch', 'youtube']) {
  test(site + ' 空壳补字、规则过滤、复用与乱序回包', async () => {
    const h = harness(site);
    h.ctx.settings.rulesEnabled = true;
    await h.run();
    h.edit('blocked'); h.tick(300);
    assert.equal(h.calls.length, 0);
    h.edit('before'); h.tick(300);
    h.edit('after'); h.tick(300);
    assert.deepEqual(h.calls.map(c => c.text), ['before', 'after']);
    await h.reply(1, '新');
    await h.reply(0, '旧');
    assert.deepEqual(h.rendered, ['新']);
    h.notify();
    assert.equal(h.timers.length, 0, '扩展自己的渲染不应触发扫描');
    h.edit('after'); h.tick(300);
    assert.equal(h.calls.length, 2);
    h.edit('next'); h.tick(300);
    assert.equal(h.calls[2].text, 'next');
  });
}

test('编辑防抖到期前旧请求返回，不渲染旧译文', async () => {
  const h = harness('discord');
  h.row.textContent = 'before'; h.run(); h.edit('after');
  await h.reply(0, '旧'); h.tick(200);
  assert.deepEqual(h.rendered, []);
  assert.equal(h.calls.length, 2);
  await h.reply(1, '新');
  assert.deepEqual(h.rendered, ['新']);
});

test('卸载的直播行不更新 DOM，也不计入翻译数', async () => {
  const h = harness('youtube');
  h.row.textContent = 'a'; h.run();
  h.row.isConnected = false; await h.reply(0, '甲');
  assert.equal(h.ctx.stats.translated, 0);
  assert.equal(h.row.dataset.dxtState, undefined);
});

test('直播失败退避不占扫描预算，手动重试仅清失败缓存', async () => {
  const h = harness('twitch');
  h.row.textContent = 'a'; h.run(); await h.reply(0);
  h.tick(9999); assert.equal(h.ctx.rowReady(h.row), false);
  h.tick(1); assert.equal(h.ctx.rowReady(h.row), true);
  h.run(); await h.reply(1); h.tick(10000);
  assert.equal(h.ctx.rowReady(h.row), false);
  h.ctx.cache.set('a', { ok: false }); h.ctx.cache.set('b', { ok: true });
  h.ctx.retryFailedMessages();
  assert.deepEqual([...h.ctx.cache.keys()], ['b']);
  assert.equal(h.calls.length, 3);
});

test('原译相同不应被每轮 Telegram 扫描误判为译文被删除', async () => {
  const h = harness('telegram-k');
  h.row.textContent = 'name'; h.run(); await h.reply(0, 'name');
  for (let i = 0; i < 20; i++) h.ctx.reconcileRow(h.row);
  assert.equal(h.calls.length, 1);
});

test('Fluxer 切换语言后重置论坛卡片和标题标记', () => {
  const h = harness('fluxer');
  const card = { dataset: { dxtPostState: 'done' } }, title = { dataset: { dxtPostDone: '1' } };
  h.ctx.document.querySelectorAll = s => s.includes('dxt-post-state') ? [card, title] : [];
  h.ctx.clearTranslations();
  assert.deepEqual(card.dataset, {});
  assert.deepEqual(title.dataset, {});
});

test('屏内预算用完就停止布局测量，未满时由屏外消息补齐', () => {
  const h = harness('discord'), chosen = [];
  const rows = Array.from({ length: 1000 }, (_, index) => ({ index, dataset: {} }));
  let reads = 0;
  h.ctx.isVisible = row => { reads++; return row.index >= 3; };
  h.ctx.scanRows(rows, false, row => chosen.push(row.index));
  assert.equal(reads, 33);
  assert.deepEqual(chosen, Array.from({ length: 30 }, (_, i) => i + 3));
  chosen.length = 0;
  h.ctx.scanRows(rows.slice(0,5), false, row => chosen.push(row.index));
  assert.deepEqual(chosen, [3,4,0,1,2]);
});

test('Telegram 输入框连续改动不触发消息扫描', () => {
  const h = harness('telegram-a');
  for (let i = 0; i < 100; i++) h.outside();
  assert.equal(h.timers.length, 0);
});

test('同一条消息在超时回收后迟到，只允许最后一次处理渲染', async () => {
  const h = harness('twitch');
  h.row.textContent = 'hello';
  h.run(); h.ctx.resetContentState(h.row); h.run();
  await h.reply(0, '旧'); await h.reply(1, '新');
  assert.deepEqual(h.rendered, ['新']);
  assert.equal(h.ctx.stats.translated, 1);
});
