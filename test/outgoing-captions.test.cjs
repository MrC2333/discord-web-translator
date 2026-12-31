'use strict';

// 在真实内容脚本上控制发送、调度和字幕回包时机，不依赖外网或真实计时。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../content/content.js'), 'utf8');
const languages = require('node:fs').readFileSync(require('node:path').join(__dirname, '../shared/langs.js'), 'utf8');
const section = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start + 1);
  assert(start >= 0 && end > start, a);
  return source.slice(start, end);
};
const settle = () => new Promise(resolve => setImmediate(resolve));

function pendingTranslations() {
  const wait = [];
  return {
    wait,
    requestTranslation(text, priority, target) {
      return new Promise(resolve => wait.push({ text, target, resolve }));
    },
  };
}

function composerHarness() {
  const sent = [], notices = [];
  const document = {
    querySelector() { return null; },
    execCommand(cmd, _showUI, text) {
      if (cmd === 'insertText') document.activeElement.value = text;
      return true;
    },
  };
  class KeyboardEvent {
    constructor(type, opts) { Object.assign(this, opts, { type }); }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this.stopped = true; }
  }
  const composer = {
    value: '你好世界', tagName: 'TEXTAREA', nodeType: 1, isConnected: true,
    select() {}, focus() { document.activeElement = this; },
    getAttribute() { return null; },
    closest(sel) { return sel === 'textarea' ? this : null; },
    dispatchEvent(e) {
      if (e.type !== 'keydown') return;
      e.target = this;
      ctx.handleOutgoingEnter(e);
      if (!e.defaultPrevented) { sent.push(this.value); this.value = ''; }
    },
  };
  composer.focus();
  const ctx = vm.createContext({
    ...pendingTranslations(), sent, composer, document, KeyboardEvent,
    settings: { enabled: true, outgoingEnabled: true, outgoingTarget: 'en', target: 'zh-CN' },
    alive: true, generation: 0, SITE: 'telegram', location: { href: 'https://web.telegram.org/k/#1' },
    window: { addEventListener() {} }, toast: message => notices.push(message),
    sleep: async () => {}, setTimeout: fn => fn(), clearTimeout() {},
  });
  vm.runInContext(languages + '\n' + section('  function scriptCounts(', '  function isSameLanguage(') +
    section('  const OUTGOING_LANGS =', '  /* ---------------- 启动') +
    section('  async function translateComposerNow()', '  function updateFab()'), ctx);
  const enter = (opts = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', target: composer, isTrusted: true, ...opts });
    return { event, task: ctx.handleOutgoingEnter(event) };
  };
  return { ctx, composer, enter, sent, notices, respond: () => ctx.wait[0].resolve({ ok: true, text: 'Hello world' }) };
}

test('等待翻译时再次按回车不会放行原文，扩展自己的发送事件仍可通过', async () => {
  const h = composerHarness();
  const first = h.enter(), second = h.enter();
  h.respond();
  await Promise.all([first.task, second.task]);
  assert(first.event.defaultPrevented && second.event.defaultPrevented);
  assert.equal(h.ctx.wait.length, 1);
  assert.deepEqual(h.sent, ['Hello world']);
  assert(!h.enter({ shiftKey: true }).event.defaultPrevented);
  assert(!h.enter({ isComposing: true }).event.defaultPrevented);
});

for (const [name, change] of [
  ['输入了新草稿', h => { h.composer.value = '下一条消息'; }],
  ['切换了聊天', h => { h.ctx.location.href = 'https://web.telegram.org/k/#2'; }],
  ['编辑器被卸载', h => { h.composer.isConnected = false; }],
  ['焦点移到另一个编辑器', h => { h.ctx.document.activeElement = { tagName: 'TEXTAREA' }; }],
  ['关闭了发送前翻译', h => { h.ctx.settings.outgoingEnabled = false; }],
  ['翻译设置已更新', h => { h.ctx.generation++; }],
]) {
  test('发送前翻译期间' + name + '，保留输入框且不发送', async () => {
    const h = composerHarness();
    const { task } = h.enter();
    change(h);
    const draft = h.composer.value;
    h.respond(); await task;
    assert.deepEqual(h.sent, []);
    assert.equal(h.composer.value, draft);
  });
}

test('发送前翻译超过长度限制时拦截原文并保留草稿', async () => {
  const h = composerHarness();
  const draft = '消'.repeat(2001);
  h.composer.value = draft;
  const { event, task } = h.enter();
  await task;
  assert(event.defaultPrevented && event.stopped);
  assert.equal(h.composer.value, draft);
  assert.equal(h.ctx.wait.length, 0);
  assert.match(h.notices[0], /2000/);
});

test('翻译失败或取消时不自动发出原文', async () => {
  const h = composerHarness();
  const { task } = h.enter();
  h.ctx.wait[0].resolve({ ok: false, error: '翻译超时' });
  await task;
  assert.deepEqual(h.sent, []);
  assert.equal(h.composer.value, '你好世界');
  assert(h.notices.length);
  const retry = h.enter();
  assert.equal(h.ctx.wait.length, 2);
  h.ctx.wait[1].resolve({ ok: true, text: 'Hello again' }); await retry.task;
  assert.deepEqual(h.sent, ['Hello again']);
});

test('指定发送语言并附带原文时只发一次，保留换行且不带语言前缀', async () => {
  const h = composerHarness();
  h.ctx.settings.outgoingKeepOriginal = true;
  h.composer.value = 'ja: 你好世界';
  const { task } = h.enter();
  assert.equal(h.ctx.wait[0].text, '你好世界');
  assert.equal(h.ctx.wait[0].target, 'ja');
  h.ctx.wait[0].resolve({ ok: true, text: 'こんにちは世界' }); await task;
  assert.deepEqual(h.sent, ['こんにちは世界\n你好世界']);
});

for (const [raw, target] of [
  ['fr: Hello', 'fr'], ['en: Bonjour le monde', 'en'], ['ZH-tw: Hello', 'zh-TW'],
  ['zh: Hello', 'zh-CN'], ['pt: 你好世界', 'pt-BR'], ['pt-BR: 你好世界', 'pt-BR'],
]) {
  test('语言前缀按正式语种代码发送，' + raw + ' → ' + target, async () => {
    const h = composerHarness();
    h.composer.value = raw;
    const { task } = h.enter();
    assert.equal(h.ctx.wait[0]?.target, target);
    assert.equal(h.ctx.wait[0].text, raw.split(': ')[1]);
    h.respond(); await task;
  });
}

test('确定已经是英文时不重复调用翻译源', async () => {
  const h = composerHarness();
  h.composer.value = 'Are you ready for this?';
  await h.enter().task;
  assert.deepEqual(h.sent, ['Are you ready for this?']);
  assert.equal(h.ctx.wait.length, 0);
});

test('快捷键翻译等待期间输入的新草稿不会被覆盖', async () => {
  const h = composerHarness();
  const task = h.ctx.translateComposerNow();
  h.composer.value = '新草稿';
  h.respond(); await task;
  assert.equal(h.composer.value, '新草稿');
  assert.deepEqual(h.sent, []);
});

for (const delay of [50, 150]) {
  test('编辑器等待 ' + delay + 'ms 时改写草稿，不得覆盖或发送新草稿', async () => {
    const h = composerHarness();
    h.ctx.sleep = async ms => { if (ms === delay) h.composer.value = '改写后的草稿'; };
    const { task } = h.enter();
    h.respond(); await task;
    assert.deepEqual(h.sent, []);
    assert.equal(h.composer.value, '改写后的草稿');
  });
}

function captionHarness() {
  const displays = [], audioCalls = [];
  let now = 1000;
  const element = () => {
    const classes = new Set();
    return {
      style: {}, isConnected: true, remove() { this.isConnected = false; }, setAttribute() {},
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
      append(orig, trans) {
        this.querySelector = sel => sel === '.dxt-sub-orig' ? orig : trans;
        Object.defineProperty(trans, 'textContent', { set(text) { displays.push([orig.textContent, text]); } });
      },
    };
  };
  const ctx = vm.createContext({
    ...pendingTranslations(), displays, audioCalls, generation: 0, alive: true,
    settings: { enabled: true, subtitleEnabled: true, speechEnabled: true, subtitleShowOriginal: true },
    document: { visibilityState: 'visible', documentElement: element(), body: { appendChild() {} },
      querySelector: () => null, createElement: element },
    window: { innerWidth: 1280, DXT_AUDIO: { encodeWav: v => v, toBase64: () => 'mock' } },
    chrome: { runtime: { sendMessage(_msg, cb) { audioCalls.push(cb); } } },
    Date: { now: () => now }, advance: ms => { now += ms; }, isYouTube: () => true,
    shouldTranslate: () => true, normalize: t => t.toLowerCase(),
    clearTimeout() {}, setTimeout() {},
  });
  vm.runInContext(section('  const YT_CAPTION_SEG =', '  async function startTabSpeech()'), ctx);
  ctx.tick = text => { ctx.readCaptionText = () => text; ctx.tickCaption(); };
  return ctx;
}

for (const mode of ['subtitle', 'speech']) {
  const submit = (h, t) => mode === 'subtitle' ? h.tick(t) : h.onSpeechText(t);
  test(mode + ' 两条译文倒序返回时只显示最新一句', async () => {
    const h = captionHarness();
    submit(h, 'First!'); submit(h, 'Second!');
    h.wait[1].resolve({ ok: true, text: '第二句' }); await settle();
    h.wait[0].resolve({ ok: true, text: '第一句' }); await settle();
    assert.deepEqual(h.displays, [['Second!', '第二句']]);
  });
  test(mode + ' 关闭后丢弃在途译文', async () => {
    const h = captionHarness();
    submit(h, 'First!');
    h.settings[mode + 'Enabled'] = false;
    h.wait[0].resolve({ ok: true, text: '第一句' }); await settle();
    assert.deepEqual(h.displays, []);
  });
}

test('新字幕还在翻译时，不可复用上一句的译文', async () => {
  const h = captionHarness();
  h.tick('First!');
  h.wait[0].resolve({ ok: true, text: '第一句' }); await settle();
  h.tick('Second!'); h.tick('Second!');
  assert.deepEqual(h.displays, [['First!', '第一句']]);
  assert.equal(h.wait.length, 2);
});

test('字幕失败后保持冷却，到期可重试相同字幕，成功后不再重复请求', async () => {
  const h = captionHarness();
  h.tick('First!');
  h.wait[0].resolve({ ok: false }); await settle();
  h.advance(14999); h.tick('First!');
  assert.equal(h.wait.length, 1);
  h.advance(1); h.tick('First!');
  assert.equal(h.wait.length, 2);
  h.wait[1].resolve({ ok: true, text: '第一句' }); await settle();
  h.advance(30000); h.tick('First!');
  assert.equal(h.wait.length, 2);
  assert.deepEqual(h.displays, [['First!', '第一句']]);
});

test('静音或结束后，迟到的 CC 不会重新弹出，语音字幕不被无关 CC 清空', async () => {
  const h = captionHarness();
  h.tick('First!');
  h.advance(8100); h.tick('');
  h.wait[0].resolve({ ok: true, text: '第一句' }); await settle();
  assert.deepEqual(h.displays, []);
  const speech = h.onSpeechText('Second!');
  h.wait[1].resolve({ ok: true, text: '第二句' }); await speech;
  h.tick('');
  assert.equal(vm.runInContext("subtitleEl.classList.contains('dxt-sub-visible')", h), true);
});

test('语音采集重启后旧 ASR 回包不翻译，也不会减少新会话的并发计数', async () => {
  const h = captionHarness();
  const old = h.sendSpeechChunk([1]);
  h.detachSpeechNode();
  const current = h.sendSpeechChunk([2]);
  h.audioCalls[0]({ ok: true, text: 'First!' }); await old;
  assert.equal(h.wait.length, 0);
  assert.equal(vm.runInContext('speechSending', h), 1);
  h.audioCalls[1]({ ok: true, text: 'Second!' }); await current;
  assert.equal(h.wait.length, 1);
  assert.equal(vm.runInContext('speechSending', h), 0);
  h.wait[0].resolve({ ok: true, text: '第二句' }); await settle();
  assert.deepEqual(h.displays, [['Second!', '第二句']]);
});

test('页面采集的两段 ASR 乱序返回，旧音频不会覆盖已显示的新字幕', async () => {
  const h = captionHarness();
  const first = h.sendSpeechChunk([1]), second = h.sendSpeechChunk([2]);
  h.audioCalls[1]({ ok: true, text: 'Second!' }); await second;
  h.wait[0].resolve({ ok: true, text: '第二句' }); await settle();
  h.audioCalls[0]({ ok: true, text: 'First!' }); await first;
  assert.equal(h.wait.length, 1);
  assert.deepEqual(h.displays, [['Second!', '第二句']]);
});

function queueHarness() {
  const calls = [];
  const ctx = vm.createContext({
    settings: { provider: 'builtin', target: 'zh-CN' }, generation: 0, alive: true,
    calls, cache: new Map(), inflight: new Map(), setTimeout, clearTimeout,
    tryBuiltinOnly: async () => ({ ok: false, error: '无语言包' }),
    chrome: { runtime: { sendMessage(msg, cb) {
      calls.push(msg);
      cb(msg.type === 'translate-batch'
        ? { ok: true, results: msg.texts.map(() => ({ ok: false, retrySingle: true })) }
        : { ok: true, text: 'translated' });
    } } },
  });
  vm.runInContext(section('  const QUEUE_HI =', '  /* ---------------- 可见性') +
    section('  function requestViaBackground(', '  /* ---------------- 浏览器内置翻译'), ctx);
  return ctx;
}

for (const n of [1, 2]) {
  test('固定内置模式只允许跨语言发送回退到 auto，含批量和逐条补发，条数 ' + n, async () => {
    const h = queueHarness(), results = [];
    const jobs = Array.from({ length: n }, (_, i) =>
      ({ text: '外发' + i, target: 'en', resolve: r => results.push(r) }));
    await h.runBatch([{ text: 'incoming', resolve: r => results.push(r) }, ...jobs]);
    assert.equal(results.length, n + 1);
    assert.equal(results[0].ok, false);
    assert.equal(h.calls.length, n === 1 ? 1 : 3);
    assert(h.calls.every(c => c.provider === 'auto' && c.target === 'en'));
  });
}

test('调试逐条模式也要保留固定内置翻译的离线语义', async () => {
  const h = queueHarness();
  vm.runInContext('noBatch = true', h);
  let result;
  await h.runBatch([{ text: 'incoming', resolve: r => { result = r; } }]);
  assert.equal(h.calls.length, 0);
  assert.equal(result.ok, false);
});

test('切换配置即结束旧调用，旧回包不占用或释放新一代并发槽', async () => {
  const h = queueHarness(), waiting = [], results = [];
  h.settings.provider = 'llm';
  h.requestViaBackground = text => new Promise(resolve => waiting.push({ text, resolve }));
  h.enqueue = text => {
    h.job = { text, resolve: r => results.push(r), queuedAt: Date.now() };
    vm.runInContext('QUEUE_HI.push(job); flushBatch()', h);
  };
  h.enqueue('a'); h.enqueue('b');
  assert.equal(waiting.length, 2);
  h.generation++;
  h.drainQueue('changed');
  await settle();
  assert.deepEqual(results.map(r => r.ok), [false, false]);
  h.enqueue('c'); h.enqueue('d');
  assert.equal(waiting.length, 4);
  waiting.slice(0, 2).forEach(j => j.resolve({ ok: true, text: 'old' }));
  await settle();
  assert.equal(vm.runInContext('batchInflight', h), 2);
  assert.equal(results.length, 2);
  waiting.slice(2).forEach(j => j.resolve({ ok: true, text: 'new' }));
  await settle();
  assert.equal(vm.runInContext('batchInflight', h), 0);
  assert.deepEqual(results.map(r => r.ok), [false, false, true, true]);
});
