// 翻译源错误与请求边界。只使用本地桩，每个用例独立启动一个后台上下文。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const source = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function worker(fetch, config = {}) {
  const timers = new Map();
  let now = Date.now();
  function setTimeout(fn, ms) {
    timers.set(fn, ms);
    return fn;
  }
  const context = vm.createContext({
    URL, URLSearchParams, TextEncoder, AbortController, fetch, setTimeout,
    Date: class extends Date { static now() { return now; } },
    clearTimeout: (id) => timers.delete(id),
    AbortSignal: {
      timeout(ms) {
        const ctrl = new AbortController();
        setTimeout(() => ctrl.abort(new DOMException('Timed out', 'TimeoutError')), ms);
        return ctrl.signal;
      },
    },
    chrome: {
      runtime: { onMessage: { addListener() {} } },
      storage: { sync: { get: async () => config }, local: { get: async () => ({}) } },
    },
    importScripts: (...files) => files.forEach((file) => vm.runInContext(source(file), context)),
  });
  vm.runInContext(source('background/service-worker.js'), context);
  return {
    api: context.__DXT_TEST__,
    extra: context.DXT_PROVIDERS_EXTRA,
    expire() {
      now += Math.max(0, ...timers.values());
      for (const [fn] of Array.from(timers)) {
        timers.delete(fn);
        fn();
      }
    },
  };
}

test('测试翻译源绕过成功缓存和失败冷却，测试结果不覆盖聊天缓存', async () => {
  let calls = 0;
  const { api } = worker(async () => {
    ++calls;
    if (calls === 2 || calls === 4) return json({}, 401);
    return json({ choices: [{ message: { content: '译文' + calls } }] });
  }, { llmKey: 'mock' });
  const msg = { text: 'probe', provider: 'llm' };
  assert.equal((await api.handleTranslate(msg)).text, '译文1');
  assert.equal((await api.handleTranslate({ ...msg, bypassCache: true })).ok, false);
  assert.equal((await api.handleTranslate({ ...msg, bypassCache: true })).text, '译文3');
  assert.equal((await api.handleTranslate(msg)).text, '译文1');
  const failed = { ...msg, text: 'another probe' };
  assert.equal((await api.handleTranslate(failed)).ok, false);
  assert.equal((await api.handleTranslate({ ...failed, bypassCache: true })).text, '译文5');
  assert.equal(calls, 5);
});

test('MyMemory 单条接受恰好 500 个 UTF-8 字节，超限不发请求也不截断', async () => {
  const queries = [];
  const { api } = worker(async (url) => {
    queries.push(new URL(url).searchParams.get('q'));
    return json({ responseData: { translatedText: '完整译文' }, responseStatus: 200 });
  });
  const one = (text) => api.handleTranslate({ text, provider: 'mymemory' });
  for (const text of ['X'.repeat(501), '文'.repeat(167), '😀'.repeat(125) + 'a']) {
    const result = await one(text);
    assert.equal(result.ok, false);
    assert.match(result.error, /500.*字节/);
    assert.equal(api.classifyError(result.error), 'unsupported');
  }
  const exact = '文'.repeat(164) + '🔥🚀';
  assert.equal(Buffer.byteLength(exact), 500);
  assert.equal((await one(exact)).text, '完整译文');
  assert.deepEqual(queries, [exact]);
});

test('auto 遇到超长单条直接跳过 MyMemory，继续尝试已配置的源', async () => {
  const hosts = [];
  const { api } = worker(async (url) => {
    const { hostname } = new URL(url);
    hosts.push(hostname);
    if (hostname === 'translate.googleapis.com') throw new Error('Failed to fetch');
    if (hostname === 'edge.microsoft.com') return json({}, 401);
    return json({ choices: [{ message: { content: '下一源成功' } }] });
  }, { llmKey: 'mock' });
  const result = await api.handleTranslate({ provider: 'auto', text: '文'.repeat(167) });
  assert.equal(result.text, '下一源成功');
  assert.equal(result.provider, 'llm');
  assert.ok(!hosts.includes('api.mymemory.translated.net'));
});

test('MyMemory 即使 HTTP 成功也拒绝业务错误，保留限流分类', async () => {
  const { api } = worker(async () => json({
    responseStatus: '429', responseData: { translatedText: 'service busy' },
  }));
  const result = await api.handleTranslate({ text: 'Hello', provider: 'mymemory' });
  assert.equal(result.ok, false);
  assert.equal(api.classifyError(result.error), 'rate');
});

async function myMemoryBatch(texts) {
  const queries = [];
  const { api, expire } = worker(async (url) => {
    const q = new URL(url).searchParams.get('q');
    queries.push(q);
    const translatedText = q.split('\n').map((line) => (line.match(/^\[\[\d+\]\] /)?.[0] || '') + '译').join('\n');
    return json({ responseStatus: 200, responseData: { translatedText } });
  });
  const pending = api.handleTranslateBatch({ provider: 'mymemory', texts });
  await tick();
  expire();
  const response = await Promise.race([pending, tick().then(() => null)]);
  assert.ok(queries.every((q) => Buffer.byteLength(q) <= 500));
  assert.ok(response?.results.every((r) => r.ok && r.text === '译'));
  return queries;
}

test('MyMemory 合并中文和 emoji，按 500 字节精确计算标记、空格及换行', async () => {
  const texts = ['汉'.repeat(80) + 'ab', '😀'.repeat(61) + 'c', '界'.repeat(80) + 'ef', '🚀'.repeat(61) + 'g'];
  const queries = await myMemoryBatch(texts);
  assert.deepEqual(queries.map((q) => Buffer.byteLength(q)), [500, 500]);
  assert.equal(queries[0], '[[1]] ' + texts[0] + '\n[[2]] ' + texts[1]);
  const overflow = ['a'.repeat(244), 'b'.repeat(244)];
  assert.deepEqual(await myMemoryBatch(overflow), overflow, '加上标记恰为 501 字节，必须分开');
});

test('MyMemory 第十个标记多一位，后续分块重新从 1 计数', async () => {
  const texts = Array.from('abcdefghij', (letter) => letter.repeat(43)).concat(['last', 'final']);
  const queries = await myMemoryBatch(texts);
  assert.equal(Buffer.byteLength(queries[0]), 500);
  assert.match(queries[0], /\[\[10\]\] j+$/);
  assert.equal(queries[1], '[[1]] last\n[[2]] final');
});

test('自动模式回退到 MyMemory 时按实际供应商限制重新分组', async () => {
  const queries = [];
  const { api, expire } = worker(async (url) => {
    const u = new URL(url);
    if (u.hostname === 'translate.googleapis.com') throw new Error('Failed to fetch');
    if (u.hostname === 'edge.microsoft.com') return json({}, 401);
    assert.equal(u.hostname, 'api.mymemory.translated.net');
    queries.push(u.searchParams.get('q'));
    return json({ responseStatus: 200, responseData: { translatedText: '译' + queries.length } });
  });
  const texts = ['a'.repeat(244), '文'.repeat(82)];
  const pending = api.handleTranslateBatch({ provider: 'auto', texts });
  await tick();
  expire();
  const res = await pending;
  assert.deepEqual(queries, texts);
  assert.deepEqual(Array.from(res.results, (r) => r.text), ['译1', '译2']);
});

test('Google 切分长段时严格遵守长度上限，emoji 在前后边界都能编码', () => {
  const { api } = worker();
  for (const n of [1499, 1500, 2999, 3000]) {
    const text = 'x'.repeat(n) + '😀tail';
    const parts = api.splitText(text);
    assert.equal(parts.join(''), text);
    for (const chunk of parts) {
      assert.ok(chunk.length <= 1500);
      assert.doesNotThrow(() => encodeURIComponent(chunk));
    }
  }
});

test('DeepL 分块时不会把 emoji 的两个码元分给不同请求', async () => {
  const chunks = [];
  const { extra } = worker(async (_, opts) => {
    chunks.push(JSON.parse(opts.body).text[0]);
    return json({ translations: [{ text: '译文' }] });
  });
  const text = 'x'.repeat(1499) + '😀tail';
  await extra.deeplfree(text, 'zh-CN');
  assert.equal(chunks.join(''), text);
  for (const chunk of chunks) assert.doesNotThrow(() => encodeURIComponent(chunk));
});

test('葡萄牙语不会在百度和 ISO 语言映射里退回英文', async () => {
  const calls = [];
  const { extra } = worker(async (_, opts) => {
    calls.push(opts.body);
    return json({ trans_result: [{ dst: 'Olá' }], translation: 'Olá' });
  });
  await extra.baidu('hello', 'pt-BR', { baiduAppId: 'app', baiduKey: 'mock' });
  await extra.volcengine('hello', 'pt-BR');
  assert.equal(new URLSearchParams(calls[0]).get('to'), 'pt');
  assert.equal(JSON.parse(calls[1]).target_language, 'pt');
});

test('DeepLX 同时接受服务根地址和面板给出的完整 /translate 路径', async () => {
  const calls = [];
  const { extra } = worker(async (url) => {
    calls.push(String(url));
    return json({ data: '译文' });
  });
  for (const path of ['/v1/', '/v1/translate/', '/v1/translate?mode=text']) {
    await extra.deeplx('hi', 'zh-CN', { deeplxUrl: 'https://example.test' + path });
  }
  assert.deepEqual(calls, [
    'https://example.test/v1/translate',
    'https://example.test/v1/translate',
    'https://example.test/v1/translate?mode=text',
  ]);
});

test('自动选择只包含同时填写 Key 和 folderId 的 Yandex', () => {
  const { api } = worker();
  const plan = (yandexFolder) => api.planProviders('en', 'auto', { yandexKey: 'mock', yandexFolder });
  assert.equal(plan(' ').includes('yandex'), false);
  assert.equal(plan('folder').includes('yandex'), true);
});

test('指定源被限流后跳过余下分块，保留成功、缓存和重复项，未发送项下次可重试', async () => {
  const calls = [];
  const { api } = worker(async (_, opts) => {
    const input = JSON.parse(opts.body).messages[1].content;
    calls.push(input);
    if (calls.length === 3) return json({}, 429);
    const content = input.startsWith('{') ? JSON.stringify({ translations: ['第一项', '第二项'] }) : '单条';
    return json({ choices: [{ message: { content } }] });
  }, { llmKey: 'mock' });
  const one = (text) => api.handleTranslate({ provider: 'llm', text });
  await one('cached');
  const [a, b, c, d, e, f] = Array.from('abcdef', (c) => c.repeat(1400));
  const { results } = await api.handleTranslateBatch({
    provider: 'llm', texts: ['cached', a, b, c, d, e, f, e],
  });
  assert.equal(calls.length, 3, '一次预热、一次成功、一次 429');
  assert.equal(results[0].cached, true);
  assert.equal(results[1].text, '第一项');
  assert.equal(results[2].text, '第二项');
  assert.ok(results.slice(3).every((r) => !r.ok && r.retrySingle === false && /429/.test(r.error)));
  assert.equal((await one(e)).text, '单条');
  assert.equal((await one(a)).cached, true);
  assert.equal(calls.length, 4);
});

test('指定源首块为超长单条且鉴权失败时，同批后续块停止发送', async () => {
  let calls = 0;
  const { api } = worker(async () => {
    ++calls;
    return json({}, 401);
  }, { llmKey: 'mock' });
  const { results } = await api.handleTranslateBatch({
    provider: 'llm', texts: ['x'.repeat(5000), 'next', 'last'],
  });
  assert.equal(calls, 1);
  assert.ok(results.every((r) => !r.ok && !r.retrySingle && /401/.test(r.error)));
});

test('auto 首块失败后仍会处理下一块，允许其他可用源恢复', async () => {
  let google = 0;
  const { api } = worker(async (url) => {
    if (!String(url).includes('translate.googleapis.com')) return json({}, 401);
    if (++google === 1) throw new Error('Failed to fetch');
    return json({ sentences: [{ trans: '下一条成功' }] });
  });
  const { results } = await api.handleTranslateBatch({
    provider: 'auto', texts: ['x'.repeat(1490), 'y'.repeat(1490)],
  });
  assert.equal(results[0].ok, false);
  assert.equal(results[1].text, '下一条成功');
});

test('畸形单条响应不写缓存，DeepL 批量只重试结构异常的那一项', async () => {
  const calls = [];
  const { api } = worker(async (url, opts) => {
    if (String(url).includes('libre.test')) return json({ translatedText: { invalid: true } });
    const inputs = new URLSearchParams(opts.body).getAll('text');
    calls.push(inputs);
    return json({ translations: inputs.length === 2 ? [{ text: '译文' }, null] : [{ text: '补译' }] });
  }, { libreUrl: 'https://libre.test', deeplKey: 'mock' });
  assert.equal((await api.handleTranslate({ provider: 'libre', text: 'bad' })).ok, false);
  const { results } = await api.handleTranslateBatch({ provider: 'deepl', texts: ['first', 'bad'] });
  assert.equal(results[0].text, '译文');
  assert.equal(results[1].text, '补译');
  assert.deepEqual(calls, [['first', 'bad'], ['bad']]);
});

test('设置页测试按钮会检查 DeepLX 域名、请求实时测试，内置翻译只在本地运行', async () => {
  const fields = {};
  const get = (id) => fields[id] ??= { value: '', dataset: {}, appendChild() {}, addEventListener() {} };
  const messages = [], permissions = [];
  let destroyed = false;
  const ctx = vm.createContext({
    URL, clearTimeout, location: { hash: '' }, addEventListener() {}, scrollTo() {},
    document: {
      getElementById: get, querySelector: get, querySelectorAll: () => [], createElement: () => ({}),
    },
    chrome: {
      permissions: {
        contains: async ({ origins }) => !origins[0].includes('example.test'),
        request: async ({ origins }) => { permissions.push(...origins); return true; },
      },
      storage: { sync: { get: async (d) => d, set: async () => {} }, local: { get: async () => ({}) } },
      runtime: { sendMessage: async (m) => { messages.push(m); return { ok: true, text: '网络译文' }; } },
    },
    Translator: {
      availability: async () => 'available',
      create: async ({ sourceLanguage, targetLanguage }) => ({
        translate: async () => sourceLanguage + '>' + targetLanguage,
        destroy() { destroyed = true; },
      }),
    },
  });
  ctx.window = ctx;
  for (const file of ['shared/settings.js', 'shared/langs.js', 'options/options.js']) vm.runInContext(source(file), ctx);
  await tick();
  get('provider').value = 'deeplx';
  get('deeplxUrl').value = 'https://example.test/v1/translate';
  await ctx.testProvider();
  assert.deepEqual(permissions, ['https://example.test/*']);
  assert.equal(messages[0]?.bypassCache, true);
  get('deeplxUrl').value = '';
  get('provider').value = 'builtin';
  get('target').value = 'en';
  await ctx.testProvider();
  assert.match(get('testResult').textContent, /zh>en/);
  assert.equal(destroyed, true);
  assert.equal(messages.length, 1);
});

for (const provider of ['llm', 'volcengine']) {
  test(provider + ' 收到响应头后正文卡住，超时会终止读取并结束请求', async () => {
    let signal;
    const { api, expire } = worker(async (_, opts) => {
      signal = opts.signal;
      return new Response(new ReadableStream({
        start(ctrl) {
          signal.addEventListener('abort', () => ctrl.error(signal.reason), { once: true });
        },
      }));
    }, { llmKey: 'mock' });
    const result = api.handleTranslate({ text: 'stalled body', provider });
    await tick();
    assert.equal(signal.aborted, false);
    expire();
    assert.equal(signal.aborted, true);
    const response = await Promise.race([result, tick().then(() => null)]);
    assert.equal(response?.ok, false);
  });
}
