'use strict';

// 站点生命周期回归。运行真实内容脚本，替换启动入口、网络和浏览器布局。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../content/content.js'), 'utf8');
const code = source.replace(/\n  init\(\);\s*}\)\(\);\s*$/, `
  settings = { enabled: true, target: 'zh-CN', channelTranslate: false };
  requestTranslation = request;
  isVisible = el => el.visible !== false;
  isLightPage = () => false;
  updateFab = () => {};
  makeTransBlock = (original, text) => {
    const block = document.createElement('span');
    block.className = 'dxt-trans';
    block.textContent = text;
    sources.set(block, original);
    return block;
  };
  Object.assign(api, {
    settings, extractTelegramText, scanAll, processChannelItem, processFluxerChannel,
    processQuote, processFluxerQuote, processEmbed, processFluxerPostCard,
    processContentEl, observer, clearChannelTranslations, recoverStuckRows,
    clearTranslations, scheduleQuoteStaleCheck, changeLanguage() { generation++; settings.target = 'ja'; }
  });
})();`);
assert.notEqual(code, source);

function element(text = '') {
  const node = {
    nodeType: 1, dataset: {}, style: {}, isConnected: true, className: '', children: [],
    classList: {
      contains: cls => node.className.split(' ').includes(cls),
      add: cls => { node.className += ' ' + cls; },
      remove: (...cls) => { node.className = node.className.split(' ').filter(c => !cls.includes(c)).join(' '); },
    },
    get textContent() { return text + this.children.map(c => c.textContent).join(''); },
    set textContent(value) {
      text = value;
      for (const child of this.children) { child.isConnected = false; child.parentElement = null; }
      this.children.length = 0;
    },
    get childNodes() { return [{ nodeType: 3, nodeValue: text }, ...this.children]; },
    get nextSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] || null; },
    get nextElementSibling() { return this.nextSibling; },
    getAttribute: key => key === 'class' ? node.className : null,
    closest: () => null, matches: () => false,
    querySelectorAll(sel) { return this.children.filter(c => c.className && sel.includes('.' + c.className.trim().split(' ')[0])); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    appendChild(n) { this.children.push(n); n.parentElement = this; return n; },
    insertBefore(n, ref) { this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, n); n.parentElement = this; },
    insertAdjacentElement(where, n) { this.parentElement.insertBefore(n, this.nextSibling); },
    contains(n) { return this === n || this.children.includes(n); },
    remove() { this.isConnected = false; if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); },
    cloneNode() { return element(text); },
  };
  return node;
}

function harness(site) {
  const api = {}, calls = [], timers = [];
  let now = 1000;
  const document = {
    querySelector: sel => sel.includes('dxt-site') ? { content: site } : null,
    querySelectorAll: () => [], createElement: () => element(),
  };
  vm.runInNewContext(code, {
    api, document, window: { addEventListener() {} }, Date: { now: () => now },
    MutationObserver: class { constructor(cb) { this.notify = cb; } },
    request: text => new Promise(resolve => calls.push({ text, resolve })),
    setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
    setInterval() { return 1; }, clearInterval() {},
  });
  return {
    api, document, calls, timers,
    tick(ms) { now += ms; for (const fn of timers.splice(0)) fn(); },
    async reply(i, text) { calls[i].resolve(text ? { ok: true, text } : { ok: false }); await new Promise(r => setImmediate(r)); },
  };
}

test('Telegram 剔除作者节点后保留正文中与作者重名的词和前缀', () => {
  const h = harness('telegram-a');
  const author = element('Ann');
  author.className = 'sender-name';
  const body = element();
  body.closest = () => ({ querySelector: () => author });
  body.appendChild(author);
  const message = body.appendChild(element('Announcement from Ann'));
  assert.equal(h.api.extractTelegramText(body), 'Announcement from Ann');
  message.textContent = 'Ann will join us';
  assert.equal(h.api.extractTelegramText(body), 'Ann will join us');
});

for (const site of ['telegram-a', 'telegram-k', 'fluxer']) {
  test(site + ' 长列表优先可见的消息，按每轮 30 条处理完 200 条且不重复', async () => {
    const h = harness(site);
    const rows = Array.from({ length: 200 }, (_, i) => {
      const row = element(), msg = element('Message ' + i);
      msg.visible = i >= 190;
      msg.matches = sel => sel.includes('render-message-content');
      row.appendChild(msg);
      row.querySelectorAll = () => [msg];
      return row;
    });
    h.document.querySelectorAll = sel => {
      if (sel.includes('render-message-content') || sel.includes('.message-content') || sel.includes('.bubble-content')) return rows.map(r => r.children[0]);
      if (sel.includes('data-message-id') || sel.includes('data-mid')) return rows;
      return [];
    };
    for (let round = 1; round <= 8; round++) {
      const start = h.calls.length;
      h.api.scanAll();
      assert.equal(h.calls.length, Math.min(round * 30, 200));
      for (const call of h.calls.slice(start)) call.resolve({ ok: true, text: '已翻译' });
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(h.calls[0].text, 'Message 190');
    assert.equal(new Set(h.calls.map(c => c.text)).size, 200);
    assert.equal(rows.filter(row => row.children[0].dataset.dxtState === 'done').length, 200);
  });
}

test('Fluxer 输入框连续修改不触发全页消息扫描', () => {
  const h = harness('fluxer');
  for (let i = 0; i < 100; i++) {
    h.api.observer.notify([{ type: 'characterData', target: element(), addedNodes: [], removedNodes: [] }]);
  }
  assert.equal(h.timers.length, 0);
});

function fixture(kind) {
  const h = harness(kind.startsWith('Fluxer') ? 'fluxer' : 'discord');
  const host = element(), src = host.appendChild(element('Before edit'));
  h.api.settings.channelTranslate = true;
  src.className = 'name_channel';
  const find = host.querySelectorAll.bind(host);
  host.querySelectorAll = sel => sel.includes('name_') || sel.includes('card-title') ? [src] : find(sel);
  const process = {
    'Discord 频道': () => h.api.processChannelItem(host),
    'Fluxer 频道': () => h.api.processFluxerChannel(src),
    'Discord 引用': () => h.api.processQuote(src),
    'Fluxer 引用': () => h.api.processFluxerQuote(src),
    'Discord 卡片': () => h.api.processEmbed(src),
    'Fluxer 帖子': () => h.api.processFluxerPostCard(host),
  }[kind];
  return { ...h, host, src, process };
}

for (const kind of ['Discord 频道', 'Fluxer 频道', 'Discord 引用', 'Fluxer 引用', 'Discord 卡片', 'Fluxer 帖子']) {
  test(kind + ' 编辑早于回包时拦截旧译文，复用已完成的节点可重译', async () => {
    const h = fixture(kind);
    h.process();
    assert.equal(h.calls[0]?.text, 'Before edit');
    h.src.textContent = 'After edit';
    await h.reply(0, '过期结果');
    assert.doesNotMatch(h.host.textContent, /过期结果/);
    h.process();
    assert.equal(h.calls[1]?.text, 'After edit');
    await h.reply(1, '新译文');
    assert.match(h.host.textContent, /新译文/);
    h.process();
    assert.equal(h.calls.length, 2);
    h.src.textContent = 'Recycled row';
    h.process();
    assert.equal(h.calls[2]?.text, 'Recycled row');
    await h.reply(2, '复用后');
    assert.match(h.host.textContent, /复用后/);
    assert.doesNotMatch(h.host.textContent, /新译文/);
  });
}

for (const kind of ['Discord 频道', 'Fluxer 频道']) {
  test(kind + ' 翻译失败遵守冷却，成功但原译相同不重复请求', async () => {
    const h = fixture(kind);
    h.process();
    await h.reply(0, null);
    assert.equal(h.host.dataset.dxtcState, 'fail');
    h.process();
    assert.equal(h.calls.length, 1);
    h.tick(11000);
    h.process();
    assert.equal(h.calls.length, 2);
    await h.reply(1, 'Before edit');
    h.tick(11000);
    h.process();
    assert.equal(h.calls.length, 2);
  });

  test(kind + ' 关闭再打开时，旧回包不覆盖第二次请求，关闭后保留站点布局', async () => {
    const h = fixture(kind);
    h.host.style.display = 'grid';
    h.document.querySelectorAll = sel => {
      if (sel === '[data-dxtc-state]' || sel.includes('.dxt-channel-host')) return [h.host];
      return h.host.querySelectorAll(sel);
    };
    h.process();
    h.api.settings.channelTranslate = false;
    h.api.clearChannelTranslations();
    h.api.settings.channelTranslate = true;
    h.process();
    await h.reply(0, '过期结果');
    assert.doesNotMatch(h.host.textContent, /过期结果/);
    await h.reply(1, '新频道');
    assert.match(h.host.textContent, /新频道/);
    h.api.clearChannelTranslations();
    assert.equal(h.host.textContent, 'Before edit');
    assert.equal(h.host.style.display, 'grid');
    assert.equal(h.host.className.trim(), '');
  });
}

test('积压超过 70 秒仍保留有效的正文与卡片任务，仅回收孤立 busy 状态', async () => {
  const h = harness('discord');
  const row = element('Pending chat');
  const card = element().appendChild(element('Pending card'));
  const orphan = element();
  orphan.dataset = { dxtState: 'busy', dxtBusyAt: '1000' };
  h.document.querySelectorAll = () => [row, card, orphan];
  h.api.processContentEl(row);
  h.api.processEmbed(card);
  h.tick(90000);
  h.api.recoverStuckRows();
  assert.equal(row.dataset.dxtState, 'busy');
  assert.equal(card.dataset.dxtState, 'busy');
  assert.equal(orphan.dataset.dxtState, undefined);
  await h.reply(0, '消息');
  await h.reply(1, '卡片');
  assert.equal(row.dataset.dxtState, 'done');
  assert.equal(card.dataset.dxtState, 'done');
  assert.match(row.textContent, /消息/);
  assert.match(card.parentElement.textContent, /卡片/);
});

for (const site of ['discord', 'twitch', 'youtube']) {
  test(site + ' 离开文档后编辑并重新挂载的旧消息需要重新翻译', async () => {
    const h = harness(site);
    const row = element(), body = row.appendChild(element('First sentence'));
    const siteSelector = { discord: 'message-content-', twitch: 'chat-line-message', youtube: 'yt-live-chat-' }[site];
    row.matches = sel => sel.includes(siteSelector);
    if (site === 'twitch') row.cloneNode = () => element(body.textContent);
    if (site === 'youtube') {
      const query = row.querySelector.bind(row);
      row.querySelector = sel => sel === '#message' ? body : query(sel);
    }
    h.api.processContentEl(row);
    await h.reply(0, '第一条');
    assert.match(row.textContent, /第一条/);
    row.isConnected = false;
    body.textContent = 'Second sentence';
    row.isConnected = true;
    h.api.observer.notify([{ type: 'childList', target: element(), addedNodes: [row], removedNodes: [] }]);
    h.tick(400);
    assert.equal(h.calls[1]?.text, 'Second sentence');
    await h.reply(1, '第二条');
    assert.equal(row.textContent, 'Second sentence第二条');
  });
}

test('旧消息在文档外错过清理，重新挂回时即使原文没变也采用新目标语言', async () => {
  const h = harness('discord');
  const row = element('Good morning');
  h.api.processContentEl(row);
  await h.reply(0, '早上好');
  row.isConnected = false;
  h.api.changeLanguage();
  row.isConnected = true;
  h.api.processContentEl(row);
  assert.equal(h.calls[1]?.text, 'Good morning');
  await h.reply(1, 'おはよう');
  assert.equal(row.textContent, 'Good morningおはよう');
});
