/* 后台逻辑单元测试（Node，无需浏览器）
 *
 * 用法：node test/background.test.cjs
 * 通过 mock fetch 验证各翻译源的请求构造、响应解析、自动回退与缓存。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

/* ---------- chrome API 桩 ---------- */
const syncStore = {};
// 腾讯云机器翻译凭据（新 tencentTranslate 需要；mock 走 tmt 接口）
syncStore.tencentSecretId = 'sid';
syncStore.tencentSecretKey = 'skey';
const localStore = {};
let fetchCalls = [];

globalThis.chrome = {
  runtime: {
    onMessage: { addListener() {} },
    // 离屏文档的消息通道：测试里默认返回成功，需要时用 __offscreenReply 改
    sendMessage: async (msg) => {
      if (msg && msg.type === 'offscreen-tab-audio-start') return globalThis.__offscreenReply || { ok: true };
      if (msg && msg.type === 'offscreen-tab-audio-stop') return { ok: true };
      return { ok: false, error: 'unsupported' };
    },
  },
  tabCapture: {
    // 默认模拟「扩展没有被用户调用过」的拒绝；测试里可替换
    getMediaStreamId: async () => {
      throw new Error('Extension has not been invoked for the current page');
    },
  },
  offscreen: {
    hasDocument: async () => false,
    createDocument: async () => {},
    closeDocument: async () => {},
  },
  storage: {
    onChanged: { addListener(fn) { globalThis.storageChanged = fn; } },
    sync: {
      get: async (defaults) => ({ ...defaults, ...syncStore }),
    },
    local: {
      get: async (key) => {
        const out = {};
        if (key) out[key] = localStore[key];
        return out;
      },
      set: async (obj) => {
        Object.assign(localStore, obj);
      },
    },
  },
};

/* ---------- mock fetch ---------- */
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
function text(str, status = 200) {
  return new Response(str, { status, headers: { 'content-type': 'text/plain' } });
}

const jwt = [
  Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64'),
  Buffer.from(JSON.stringify({ exp: 9999999999, iat: 1, region: 'eastasia', pad: 'x'.repeat(80) })).toString('base64'),
  'sig',
].join('.');

globalThis.fetch = async (url, options = {}) => {
  fetchCalls.push({ url: String(url), options });
  const u = String(url);

  if (u.includes('edge.microsoft.com/translate/translatetext')) {
    let arr = ['hello world'];
    try {
      arr = JSON.parse(options.body || '[]');
    } catch {}
    const t = arr[0] || '';
    if (t.includes('UNSUPPORTED')) {
      return json([{ translations: [], detectedLanguage: { language: 'en' } }]);
    }
    let out = t === 'hello world' ? '你好，世界' : '译:' + t;
    if (t.includes('[[')) {
      out = t.replace(/\[\[\s*(\d+)\s*\]\]\s*([^\n]*)/g, (_m, n, body2) => `[[${n}]] 译:${body2.trim()}`);
    }
    return json([{ translations: [{ text: out, to: 'zh-Hans' }], detectedLanguage: { language: 'en' } }]);
  }
  if (u.includes('tmt.tencentcloudapi.com')) {
    let body = {};
    try {
      body = JSON.parse(options.body || '{}');
    } catch {}
    const t = body.SourceText || '';
    if (t.includes('UNSUPPORTED')) {
      return json({ Response: { Error: { Code: 'FailedOperation.UnsupportedLanguage', Message: 'unsupported language' } } });
    }
    if (t.includes('系统繁忙')) {
      return json({ Response: { Error: { Code: 'InternalError', Message: '系统繁忙，请稍后重试' } } });
    }
    let out = t === 'hello world' ? '你好，世界' : '译:' + t;
    if (t.includes('[[')) {
      out = t.replace(/\[\[\s*(\d+)\s*\]\]\s*([^\n]*)/g, (_m, n, body2) => `[[${n}]] 译:${body2.trim()}`);
    }
    return json({ Response: { TargetText: out, Source: 'en', Target: 'zh', RequestId: 'x' } });
  }
  if (u.includes('/audio/transcriptions')) {
    // 记录 multipart 里的字段，供断言使用
    const body = options.body;
    const fields = {};
    if (body && typeof body.entries === 'function') {
      for (const [k, v] of body.entries()) fields[k] = v;
    }
    globalThis.__lastAsr = {
      auth: (options.headers && options.headers.Authorization) || '',
      model: fields.model && fields.model.toString ? fields.model : '',
      lang: fields.language ? String(fields.language) : '',
      fileSize: fields.file && fields.file.size,
      fileName: fields.file && fields.file.name,
    };
    if (u.includes('fail.test')) return text('bad key', 401);
    if (u.includes('empty.test')) return json({ text: '   ' });
    return json({ text: 'Hello from the streamer' });
  }
  if (u.includes('api.mymemory.translated.net')) {
    const q = decodeURIComponent((u.match(/[?&]q=([^&]+)/) || [])[1] || '');
    if (q.includes('QUOTA')) {
      return json({
        responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.' },
        responseStatus: 200,
      });
    }
    return json({ responseData: { translatedText: '你好，世界' }, responseStatus: 200 });
  }
  if (u.includes('client=webapp') && u.includes('tk=')) {
    if (String(options.body || '').includes('CAPTCHA')) return text('<html>sorry</html>');
    if (syncStore.__googleClassic) return json([[['你好', 'hello', null, null, 1]], null, 'en']);
    // 批量标记拼接：把每个 [[n]] 后面的原文翻成「译:n」，标记原样保留
    const rawBody = String(options.body || '');
    let q = '';
    try {
      q = decodeURIComponent((rawBody.match(/(?:^|&)q=([^&]*)/) || [])[1] || '');
    } catch {
      q = '';
    }
    if (q.includes('[[')) {
      const out = q.replace(/\[\[\s*(\d+)\s*\]\]\s*([^\n]*)/g, (_m, n, body2) => `[[${n}]] 译:${body2.trim()}`);
      return json([[[out, q, null, null, 1]], null, 'en']);
    }
    return json([[['你好，世界', 'hello world', null, null, 1]], null, 'en']);
  }
  if (u.includes('github.com/MrC2333/discord-web-translator/releases/latest')) {
    return text(
      '<html><div class="markdown-body"><h2>v9.9.9</h2><ul><li>页面兜底说明</li></ul></div></html>'
    );
  }
  if (u.includes('api.github.com/repos/') && u.includes('/releases/latest')) {
    return json({
      tag_name: 'v9.9.9',
      name: 'v9.9.9 — 测试版本',
      body: '### 新增\n- 测试更新说明',
      html_url: 'https://github.com/x/y/releases/tag/v9.9.9',
      published_at: '2026-12-01T00:00:00Z',
      assets: [{ name: 'discord-translator-9.9.9.zip', browser_download_url: 'https://example.com/a.zip' }],
    });
  }
  if (u.includes('mirror.test')) {
    return json({ sentences: [{ trans: '你好，世界', orig: 'hello world' }], src: 'en' });
  }
  if (u.includes('translate.googleapis.com')) {
    const body = options.body || '';
    if (body.includes('CAPTCHA')) return text('<html>sorry</html>');
    if (syncStore.__googleClassic) {
      return json([[['你好', 'hello', null, null, 1]], null, 'en']);
    }
    return json({ sentences: [{ trans: '你好，世界', orig: 'hello world' }], src: 'en' });
  }
  if (u.includes('api.hunyuan.cloud.tencent.com')) {
    return json({ choices: [{ message: { content: '你好，世界' } }] });
  }
  if (u.includes('deepl.com')) {
    return json({ translations: [{ text: '你好，世界', detected_source_language: 'EN' }] });
  }
  if (u.includes('openapi.youdao.com')) {
    return json({ errorCode: '0', translation: ['你好，世界'], l: 'en' });
  }
  if (u.includes('libretest.local')) {
    return json({ translatedText: '你好，世界', detectedLanguage: { language: 'en' } });
  }
  throw new Error('unexpected url: ' + u);
};

/* ---------- 加载被测试的 service worker ---------- */
// service-worker.js 会用 importScripts 加载 shared/ 下的公共脚本，
// Node 里没有这个 API，这里补一个能真的读文件的桩
globalThis.importScripts = (...paths) => {
  for (const p of paths) {
    const rel = String(p).replace(/^\/+/, '');
    const full = path.join(__dirname, '..', rel);
    (0, eval)(fs.readFileSync(full, 'utf8'));
  }
};

const code = fs.readFileSync(path.join(__dirname, '..', 'background', 'service-worker.js'), 'utf8');
eval(code);
const T = globalThis.__DXT_TEST__;
assert.ok(T, '__DXT_TEST__ 未导出');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let passed = 0;
  const ok = (name) => {
    passed++;
    console.log('✓ ' + name);
  };

  /* 1. Google dj=1 格式 */
  {
    const r = await T.googleTranslate('hello world', 'zh-CN');
    assert.strictEqual(r.text, '你好，世界');
    assert.strictEqual(r.lang, 'en');
    ok('Google dj=1 响应解析');
  }

  /* 2. Google 经典数组格式 */
  {
    syncStore.__googleClassic = true;
    const r = await T.googleTranslate('hello', 'zh-CN');
    assert.strictEqual(r.text, '你好');
    assert.strictEqual(r.lang, 'en');
    syncStore.__googleClassic = false;
    ok('Google 经典数组格式解析');
  }

  /* 3. Google 返回 HTML（被限流）应报错 */
  {
    let err = null;
    try {
      await T.googleTranslate('CAPTCHA test', 'zh-CN');
    } catch (e) {
      err = e;
    }
    assert.ok(err && /格式异常/.test(err.message), '应抛出格式异常');
    ok('Google 限流页面识别');
  }

  /* 3c. Google tk 令牌：优先带 tk 的 webapp 请求 */
  {
    const r = await T.googleTranslate('hello world', 'zh-CN', {});
    assert.strictEqual(r.text, '你好，世界');
    const call = fetchCalls.slice().reverse().find((c) => c.url.includes('client=webapp'));
    assert.ok(call && call.url.includes('&tk='), '应优先带 tk');
    ok('Google tk 令牌请求');
  }

  /* 3d. Google：tk 被拦时回退 gtx */
  {
    const origFetch = globalThis.fetch;
    let sawTk = false;
    let sawGtx = false;
    globalThis.fetch = async (url, options = {}) => {
      const u = String(url);
      if (u.includes('client=webapp')) {
        sawTk = true;
        return text('<html>sorry</html>');
      }
      if (u.includes('translate.googleapis.com')) {
        sawGtx = true;
        return json({ sentences: [{ trans: '你好，世界' }], src: 'en' });
      }
      return origFetch(url, options);
    };
    const r = await T.googleTranslate('fallback google', 'zh-CN', {});
    globalThis.fetch = origFetch;
    assert.strictEqual(r.text, '你好，世界');
    assert.ok(sawTk && sawGtx, 'tk 失败后应回退 gtx');
    ok('Google tk 失败回退');
  }

  /* 3b. Google 镜像地址（自定义反向代理） */
  {
    const r = await T.googleTranslate('hello world', 'zh-CN', { googleUrl: 'https://mirror.test/' });
    assert.strictEqual(r.text, '你好，世界');
    const call = fetchCalls.slice().reverse().find((c) => c.url.includes('mirror.test'));
    assert.ok(call, '应请求自定义镜像地址');
    assert.ok(call.url.startsWith('https://mirror.test/translate_a/single'), '路径应拼接到镜像地址');
    ok('Google 镜像地址生效');
  }

  /* 混元：OpenAI 兼容接口 */
  {
    const r = await T.hunyuanTranslate('hello world', 'zh-CN', { hunyuanKey: 'sk-test' });
    assert.strictEqual(r.text, '你好，世界');
    const call = fetchCalls.slice().reverse().find((c) => c.url.includes('api.hunyuan.cloud.tencent.com'));
    assert.ok(call, '应请求混元接口');
    assert.strictEqual(call.options.headers.Authorization, 'Bearer sk-test');
    assert.ok(call.url.endsWith('/chat/completions'), '应走 OpenAI 兼容路径');
    ok('腾讯混元接口');
  }

  /* auto 模式：免费源全挂时用混元兜底 */
  {
    T.resetHealth();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes('api.hunyuan.cloud.tencent.com')) {
        return json({ choices: [{ message: { content: '混元译文' } }] });
      }
      throw new Error('offline');
    };
    const r = await T.translateText('hunyuan auto test', 'zh-CN', 'auto', { hunyuanKey: 'sk-test' });
    globalThis.fetch = origFetch;
    assert.strictEqual(r.provider, 'hunyuan');
    assert.strictEqual(r.text, '混元译文');
    ok('auto 模式使用混元兜底');
  }

  /* 4. Bing（edge.microsoft.com 翻译接口） */  {
    syncStore.__x = 1;
    const r = await T.bingTranslate('hello world', 'zh-CN');
    assert.strictEqual(r.text, '你好，世界');
    assert.strictEqual(r.lang, 'en');
    ok('Bing 网页版翻译解析');
  }

  /* 4b. 腾讯翻译君：成功与引擎不支持 */
  {
    const TS = { tencentSecretId: 'sid', tencentSecretKey: 'skey' };
    const r = await T.tencentTranslate('hello world', 'zh-CN', TS);
    assert.strictEqual(r.text, '你好，世界');
    assert.strictEqual(r.lang, 'en');
    let err = null;
    try {
      await T.tencentTranslate('UNSUPPORTED here', 'zh-CN', TS);
    } catch (e) {
      err = e;
    }
    assert.ok(err && /腾讯云翻译失败/.test(err.message));
    ok('腾讯云机器翻译（TMT）解析与错误处理');
  }

  /* 5. MyMemory 正常与额度耗尽 */
  {
    const r = await T.myMemoryTranslate('hello world', 'zh-CN');
    assert.strictEqual(r.text, '你好，世界');
    let err = null;
    try {
      await T.myMemoryTranslate('QUOTA please', 'zh-CN');
    } catch (e) {
      err = e;
    }
    assert.ok(err && /额度/.test(err.message));
    ok('MyMemory 解析与额度检测');
  }

  /* 6. 文本切分 */
  {
    const long = 'Sentence one. '.repeat(400);
    const chunks = T.splitText(long, 1500);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((c) => c.length <= 1501));
    assert.strictEqual(chunks.join(''), long);
    ok('长文本切分');
  }

  /* 7. 源语言猜测 */
  {
    assert.strictEqual(T.guessSourceLang('こんにちは'), 'ja');
    assert.strictEqual(T.guessSourceLang('你好世界'), 'zh-CN');
    assert.strictEqual(T.guessSourceLang('Привет'), 'ru');
    assert.strictEqual(T.guessSourceLang('hello'), 'en');
    ok('源语言猜测');
  }

  /* 8. handleTranslate + 缓存命中 */
  {
    const callsBefore = fetchCalls.length;
    const r1 = await T.handleTranslate({ type: 'translate', text: 'cache me please', provider: 'google', target: 'zh-CN' });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.text, '你好，世界');
    const callsAfter = fetchCalls.length;
    assert.ok(callsAfter > callsBefore);

    const r2 = await T.handleTranslate({ type: 'translate', text: 'cache me please', provider: 'google', target: 'zh-CN' });
    assert.strictEqual(r2.cached, true);
    assert.strictEqual(fetchCalls.length, callsAfter, '第二次不应再发请求');
    ok('handleTranslate 与缓存');
  }

  /* 9. auto 模式：Google、腾讯都失败后回退到 Bing */
  {
    const origFetch = globalThis.fetch;
    let blocked = 0;
    globalThis.fetch = async (url, options = {}) => {
      const u = String(url);
      if (u.includes('translate.googleapis.com') || u.includes('tmt.tencentcloudapi.com')) {
        blocked++;
        throw new Error('network down');
      }
      return origFetch(url, options);
    };
    const r = await T.handleTranslate({ type: 'translate', text: 'fallback test 42', provider: 'auto', target: 'zh-CN' });
    globalThis.fetch = origFetch;
    assert.ok(blocked >= 2, 'Google 与腾讯都应尝试过');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.provider, 'bing');
    ok('auto 模式自动回退');
  }

  /* 10. 全部失败时返回错误 */
  {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error('offline');
    };
    const r = await T.handleTranslate({ type: 'translate', text: 'all fail 77', provider: 'auto', target: 'zh-CN' });
    globalThis.fetch = origFetch;
    assert.strictEqual(r.ok, false);
    assert.ok(/offline/.test(r.error));
    ok('全部失败返回错误');
  }

  /* 11. 熔断：连续失败的源在冷却期内被跳过 */
  {
    T.markProviderSuccess('google');
    T.markProviderSuccess('tencent');
    T.markProviderSuccess('bing');
    T.markProviderSuccess('mymemory');
    T.markProviderFailure('google', new Error('Failed to fetch'));
    T.markProviderFailure('google', new Error('Failed to fetch'));
    assert.strictEqual(T.providerHealthy('google'), false, 'Google 应被熔断');

    const callsBefore = fetchCalls.filter((c) => c.url.includes('translate.googleapis.com')).length;
    const r = await T.handleTranslate({
      type: 'translate',
      text: 'circuit breaker test',
      provider: 'auto',
      target: 'zh-CN',
    });
    const callsAfter = fetchCalls.filter((c) => c.url.includes('translate.googleapis.com')).length;
    assert.strictEqual(callsAfter, callsBefore, '熔断期间不应再请求 Google');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.provider, 'tencent');
    ok('翻译源熔断生效');
  }

  /* 12. 429 会重试一次（可重试错误） */
  {
    T.markProviderSuccess('google');
    const origFetch = globalThis.fetch;
    let n = 0;
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).includes('translate.googleapis.com')) {
        n++;
        if (n === 1) return new Response('rate limited', { status: 429 });
        return json({ sentences: [{ trans: '重试成功' }], src: 'en' });
      }
      return origFetch(url, options);
    };
    const r = await T.googleTranslate('retry me', 'zh-CN');
    globalThis.fetch = origFetch;
    assert.strictEqual(r.text, '重试成功');
    assert.strictEqual(n, 2, '429 应重试一次');
    ok('限流错误自动重试');
  }

  /* 13. 网络错误不重试（快速失败，交给下一个源） */
  {
    T.markProviderSuccess('google');
    const origFetch = globalThis.fetch;
    let n = 0;
    globalThis.fetch = async (url) => {
      if (String(url).includes('translate.googleapis.com')) {
        n++;
        throw new Error('Failed to fetch');
      }
      throw new Error('unexpected');
    };
    let err = null;
    try {
      await T.googleTranslate('network fail', 'zh-CN');
    } catch (e) {
      err = e;
    }
    globalThis.fetch = origFetch;
    assert.ok(err, '应抛出错误');
    assert.strictEqual(n, 1, '网络错误不应重试');
    ok('网络错误快速失败');
  }

  /* 14. 语种不支持不触发熔断（否则一条俄语消息会废掉腾讯整个源） */
  {
    T.markProviderSuccess('tencent');
    T.markProviderFailure('tencent', new Error('腾讯翻译失败：Required engine is not found'));
    T.markProviderFailure('tencent', new Error('腾讯翻译失败：Required engine is not found'));
    assert.strictEqual(T.providerHealthy('tencent'), true, '不支持的语种不应熔断');
    assert.strictEqual(T.classifyError(new Error('Required engine is not found')), 'unsupported');
    assert.strictEqual(T.classifyError(new Error('Google HTTP 429')), 'rate');
    assert.strictEqual(T.classifyError(new Error('Failed to fetch')), 'network');
    ok('错误分类与「语种不支持不熔断」');
  }

  /* 15. 全部源熔断后仍能自动恢复 */
  {
    T.resetHealth();
    for (const p of ['google', 'tencent', 'bing', 'mymemory']) {
      T.markProviderFailure(p, new Error('Failed to fetch'));
      T.markProviderFailure(p, new Error('Failed to fetch'));
    }
    assert.strictEqual(T.providerHealthy('google'), false);
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).includes('translate.googleapis.com')) throw new Error('blocked');
      return origFetch(url, options);
    };
    let r = null;
    for (let i = 0; i < 4 && !(r && r.ok); i++) {
      r = await T.handleTranslate({
        type: 'translate',
        text: 'recover from all down ' + i,
        provider: 'auto',
        target: 'zh-CN',
      });
    }
    globalThis.fetch = origFetch;
    assert.ok(r && r.ok, '应能从全部熔断中恢复');
    assert.strictEqual(r.provider, 'tencent', '应恢复到可用源');
    ok('全部熔断后自动恢复');
  }
  /* 16. 语种能力：腾讯不支持俄语，显式选择时应给出明确提示 */
  {
    assert.strictEqual(T.providerSupports('tencent', 'ru'), false);
    assert.strictEqual(T.providerSupports('tencent', 'zh-CN'), true);
    assert.strictEqual(T.providerSupports('google', 'ru'), true);
    let err = null;
    try {
      await T.translateText('Привет', 'ru', 'tencent', {});
    } catch (e) {
      err = e;
    }
    assert.ok(err && /不支持该语种/.test(err.message));
    ok('翻译源语种能力判断');
  }

  /* 17. 俄语自动模式应跳过腾讯，并在全失败时给出提示 */
  {
    T.resetHealth();
    const origFetch = globalThis.fetch;
    let tencentCalled = false;
    globalThis.fetch = async (url) => {
      if (String(url).includes('tmt.tencentcloudapi.com')) {
        tencentCalled = true;
        return json({ header: { ret_code: 'succ' }, auto_translation: ['不该走到这里'] });
      }
      throw new Error('offline');
    };
    let err = null;
    try {
      await T.translateText('Привет', 'ru', 'auto', {});
    } catch (e) {
      err = e;
    }
    globalThis.fetch = origFetch;
    assert.strictEqual(tencentCalled, false, '腾讯不应被请求');
    assert.ok(err && /免费源有限/.test(err.message));
    ok('俄语自动模式跳过腾讯并提示');
  }

  /* 18. DeepL 解析 */
  {
    const r = await T.deeplTranslate('hello world', 'zh-CN', { deeplKey: 'test:fx' });
    assert.strictEqual(r.text, '你好，世界');
    ok('DeepL 解析');
  }

  /* 19. 有道智云解析 */
  {
    const r = await T.youdaoTranslate('hello world', 'zh-CN', { youdaoAppKey: 'k', youdaoAppSecret: 's' });
    assert.strictEqual(r.text, '你好，世界');
    ok('有道智云解析');
  }

  /* 20. LibreTranslate 解析 */
  {
    const r = await T.libreTranslate('hello world', 'zh-CN', { libreUrl: 'https://libretest.local' });
    assert.strictEqual(r.text, '你好，世界');
    ok('LibreTranslate 解析');
  }

  /* 21. 自动切换：免费源全不可用时切到已配置的 DeepL */
  {
    T.resetHealth();
    for (const p of ['google', 'tencent', 'bing', 'mymemory']) {
      T.markProviderFailure(p, new Error('Failed to fetch'));
      T.markProviderFailure(p, new Error('Failed to fetch'));
    }
    const r = await T.translateText('auto switch test', 'zh-CN', 'auto', { deeplKey: 'test:fx' });
    assert.strictEqual(r.provider, 'deepl');
    assert.strictEqual(r.text, '你好，世界');
    ok('自动切换到新翻译源');
  }

  /* 18. 源原样返回时继续尝试下一个源（短俚语很常见） */
  {
    T.resetHealth();
    const origFetch = globalThis.fetch;
    let tencentCalled = false;
    globalThis.fetch = async (url, options = {}) => {
      const u = String(url);
      if (u.includes('translate.googleapis.com')) {
        return json({ sentences: [{ trans: 'thank u' }], src: 'en' });
      }
      if (u.includes('tmt.tencentcloudapi.com')) {
        tencentCalled = true;
        return json({ Response: { TargetText: '谢谢你', Source: 'en' } });
      }
      return origFetch(url, options);
    };
    const r = await T.translateText('thank u', 'zh-CN', 'auto', { tencentSecretId: 'sid', tencentSecretKey: 'skey' });
    globalThis.fetch = origFetch;
    assert.strictEqual(tencentCalled, true);
    assert.strictEqual(r.text, '谢谢你');
    assert.strictEqual(r.provider, 'tencent');
    ok('原样返回时继续尝试下一个源');
  }

  /* 18b. 极短消息原样返回时直接接受，不再白跑下一个源 */
  {
    T.resetHealth();
    const origFetch = globalThis.fetch;
    let tencentCalled = false;
    globalThis.fetch = async (url, options = {}) => {
      const u = String(url);
      if (u.includes('translate.googleapis.com')) {
        return json({ sentences: [{ trans: 'ok' }], src: 'en' });
      }
      if (u.includes('tmt.tencentcloudapi.com')) {
        tencentCalled = true;
        return json({ Response: { TargetText: '好的', Source: 'en' } });
      }
      return origFetch(url, options);
    };
    const r = await T.translateText('ok', 'zh-CN', 'auto', { tencentSecretId: 'sid', tencentSecretKey: 'skey' });
    globalThis.fetch = origFetch;
    assert.strictEqual(r.text, 'ok', '极短消息应直接接受原样结果');
    assert.strictEqual(tencentCalled, false, '不应再请求下一个源');
    ok('极短消息不重复试源');
  }

  /* 19. 全部熔断时轮换探测：不会只试固定的两个源 */
  {
    T.resetHealth();
    for (const p of ['google', 'tencent', 'bing', 'mymemory']) {
      T.markProviderFailure(p, new Error('Failed to fetch'));
      T.markProviderFailure(p, new Error('Failed to fetch'));
    }
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      const u = String(url);
      if (u.includes('translate.googleapis.com')) throw new Error('Failed to fetch');
      if (u.includes('tmt.tencentcloudapi.com')) {
        return json({ Response: { TargetText: '探测成功', Source: 'en' } });
      }
      throw new Error('offline');
    };
    // 第一次探测最早的 google，必然失败
    let firstErr = null;
    try {
      await T.translateText('probe one', 'zh-CN', 'auto', { tencentSecretId: 'sid', tencentSecretKey: 'skey' });
    } catch (e) {
      firstErr = e;
    }
    // 第二次应该轮到 tencent 并成功
    const r = await T.translateText('probe two', 'zh-CN', 'auto', { tencentSecretId: 'sid', tencentSecretKey: 'skey' });
    globalThis.fetch = origFetch;
    assert.ok(firstErr, '第一次探测应失败');
    assert.strictEqual(r.provider, 'tencent');
    assert.strictEqual(r.text, '探测成功');
    ok('全部熔断后轮换探测');
  }

  /* 20. 腾讯「系统繁忙」自动重试一次 */
  {
    T.resetHealth();
    const origFetch = globalThis.fetch;
    let n = 0;
    globalThis.fetch = async (url) => {
      if (String(url).includes('tmt.tencentcloudapi.com')) {
        n++;
        if (n === 1) return json({ Response: { Error: { Code: 'InternalError', Message: '系统繁忙，请稍后重试' } } });
        return json({ Response: { TargetText: '重试成功', Source: 'en' } });
      }
      throw new Error('unexpected');
    };
    const r = await T.tencentTranslate('busy test', 'zh-CN', { tencentSecretId: 'sid', tencentSecretKey: 'skey' });
    globalThis.fetch = origFetch;
    assert.strictEqual(n, 2);
    assert.strictEqual(r.text, '重试成功');
    ok('腾讯系统繁忙自动重试');
  }

  /* 更新检查：版本比较与 Release 解析 */
  {
    assert.strictEqual(T.isNewer('1.6.1', '1.6.0'), true);
    assert.strictEqual(T.isNewer('1.6.0', '1.6.0'), false);
    assert.strictEqual(T.isNewer('1.5.9', '1.6.0'), false);
    assert.strictEqual(T.isNewer('v2.0.0', '1.9.9'), true);
    assert.deepStrictEqual(T.parseVersion('v1.6.0'), [1, 6, 0]);

    const r = await T.checkUpdate(true);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.latest, '9.9.9');
    assert.strictEqual(r.hasUpdate, true);
    assert.ok(r.notes.includes('测试更新说明'), '应包含更新说明');
    assert.strictEqual(r.download, 'https://example.com/a.zip');
    ok('更新检查与 Release 解析');
  }

  /* 更新检查：页面兜底解析（API 被限流时） */
  {
    const parsed = T.parseReleasePage(
      '<div class="markdown-body"><ul><li>新增 Fluxer</li><li>修复引用</li></ul></div>',
      'https://github.com/x/y/releases/tag/v1.7.0'
    );
    assert.ok(parsed, '应解析出页面版本');
    assert.strictEqual(parsed.latest, '1.7.0');
    assert.ok(parsed.notes.includes('新增 Fluxer'), '应解析出说明');
    assert.ok(/\.zip$/.test(parsed.download), 'download 必须是 zip 直链，不能是 releases 页面');
    assert.strictEqual(
      parsed.download,
      'https://github.com/MrC2333/discord-web-translator/releases/download/v1.7.0/discord-translator-1.7.0.zip'
    );
    ok('更新检查页面兜底解析');
  }

  /* 更新检查：缓存命中时仍按「当前版本」重新判断 hasUpdate */
  {
    localStore['dxt_update_v1'] = {
      at: Date.now(),
      result: { ok: true, latest: '9.9.9', hasUpdate: false, notes: 'x', url: 'u', download: 'd' },
    };
    const r = await T.checkUpdate(false);
    assert.strictEqual(r.cached, true, '应命中缓存');
    assert.strictEqual(r.hasUpdate, true, '缓存里 hasUpdate=false 也要按当前版本重新判断');
    delete localStore['dxt_update_v1'];
    ok('更新检查缓存重新判断版本');
  }

  /* 商店版：checkUpdate 必须直接返回，且不发起任何网络请求 */
  {
    const before = fetchCalls.length;
    globalThis.DXT_BUILD = { store: true, storeUrl: '' };
    const r = await T.checkUpdate(true);
    assert.strictEqual(r.ok, false, '商店版 checkUpdate 应返回 ok:false');
    assert.strictEqual(r.store, true, '商店版 checkUpdate 应标记 store:true');
    assert.strictEqual(r.hasUpdate, false, '商店版 checkUpdate 不应提示有更新');
    assert.strictEqual(fetchCalls.length, before, '商店版 checkUpdate 不应发起网络请求');
    delete globalThis.DXT_BUILD;
    ok('商店版跳过 GitHub 更新检查');
  }

  /* 自托管版：同样的调用必须真的去查 GitHub（证明开关有效） */
  {
    const before = fetchCalls.length;
    globalThis.DXT_BUILD = { store: false, storeUrl: '' };
    delete localStore['dxt_update_v1'];
    const r = await T.checkUpdate(true);
    assert.strictEqual(r.store, undefined, '自托管版不应带 store 标记');
    assert.ok(fetchCalls.length > before, '自托管版应发起更新请求');
    assert.strictEqual(r.latest, '9.9.9', '自托管版应解析到最新版本');
    delete globalThis.DXT_BUILD;
    delete localStore['dxt_update_v1'];
    ok('自托管版仍正常检查更新');
  }

  /* 批量翻译：标记拼接 / 原生批量 / 缓存 */

  /* 1. 标记拼接与切分能对上 */
  {
    const texts = ['hello', 'world', 'こんにちは'];
    const joined = T.joinWithMarkers(texts);
    assert.ok(joined.includes('[[1]]') && joined.includes('[[3]]'), '标记未生成');
    const parts = T.splitByMarkers(joined, 3);
    assert.deepStrictEqual(parts, texts, '标记切分结果不一致');
    ok('批量标记拼接与切分');
  }

  /* 2. 条数对不上时必须返回 null（调用方据此回退逐条） */
  {
    assert.strictEqual(T.splitByMarkers('[[1]] a\n[[2]] b', 3), null, '缺标记时应返回 null');
    assert.strictEqual(T.splitByMarkers('没有标记的译文', 2), null, '无标记时应返回 null');
    // 乱序也能按序号还原
    const reordered = '[[2]] B\n[[1]] A';
    assert.deepStrictEqual(T.splitByMarkers(reordered, 2), ['A', 'B'], '乱序标记应按序号还原');
    ok('批量切分异常时安全失败');
  }

  /* 3. 按总长度切组 */
  {
    const texts = ['a'.repeat(1000), 'b'.repeat(1000), 'c'.repeat(1000)];
    const groups = T.chunkIndexes(texts, 2500);
    assert.strictEqual(groups.length, 2, '应按长度切成 2 组');
    assert.deepStrictEqual(groups[0], [0, 1]);
    assert.deepStrictEqual(groups[1], [2]);
    ok('批量按长度切组');
  }

  /* 4. 腾讯批量（原生的 text_list 已随 TranSmart 关闭，走标记拼接） */
  {
    const before = fetchCalls.length;
    const r = await T.translateTextBatch(['alpha', 'beta', 'gamma'], 'zh-CN', 'tencent', { tencentSecretId: 'sid', tencentSecretKey: 'skey' });
    assert.deepStrictEqual(r.texts, ['译:alpha', '译:beta', '译:gamma'], '批量结果不对');
    assert.strictEqual(fetchCalls.length - before, 1, '3 条文本应该只发 1 次请求');
    ok('腾讯批量（3 条 → 1 次请求）');
  }

  /* 5. Google 走标记拼接批量 */
  {
    const before = fetchCalls.length;
    const r = await T.translateTextBatch(['aa', 'bb', 'cc'], 'zh-CN', 'google', {});
    assert.deepStrictEqual(r.texts, ['译:aa', '译:bb', '译:cc'], '标记批量结果不对');
    assert.ok(fetchCalls.length - before <= 2, '标记批量请求数过多：' + (fetchCalls.length - before));
    ok('Google 标记拼接批量');
  }

  /* 6. handleTranslateBatch：命中缓存不重复请求 */
  {
    const texts = ['cache-me-1', 'cache-me-2'];
    const first = await T.handleTranslateBatch({ texts, target: 'zh-CN', provider: 'tencent' });
    assert.ok(first.ok && first.results.length === 2, '首次批量失败');
    const before = fetchCalls.length;
    const second = await T.handleTranslateBatch({ texts, target: 'zh-CN', provider: 'tencent' });
    assert.ok(second.ok && second.results.length === 2, '二次批量失败');
    assert.strictEqual(fetchCalls.length, before, '第二次应全部命中缓存');
    assert.deepStrictEqual(
      second.results.map((x) => x.text),
      first.results.map((x) => x.text),
      '缓存结果应与首次一致'
    );
    ok('批量翻译命中缓存');
  }

  /* 7. 空文本 / 超大请求要拒绝，避免后台白跑 */
  {
    const a = await T.handleTranslateBatch({ texts: [], target: 'zh-CN' });
    assert.strictEqual(a.ok, false, '空批量应拒绝');
    const b = await T.handleTranslateBatch({ texts: ['x'.repeat(30000)], target: 'zh-CN' });
    assert.strictEqual(b.ok, false, '超长批量应拒绝');
    const c = await T.handleTranslateBatch({ texts: ['ok', '  '], target: 'zh-CN' });
    assert.strictEqual(c.ok, false, '含空文本应拒绝');
    ok('批量入参校验');
  }

  /* 主播语音：把一段 WAV 送去语音识别 */

  /* 1. 正常识别 */
  {
    const b64 = Buffer.from('RIFFfakewavdata').toString('base64');
    const r = await T.handleAsr({ b64, base: 'https://api.openai.com/v1', model: 'whisper-1' });
    assert.strictEqual(r.ok, true, '识别应成功');
    assert.strictEqual(r.text, 'Hello from the streamer');
    const seen = globalThis.__lastAsr;
    assert.ok(seen.fileSize > 0, '请求里应带音频文件');
    assert.strictEqual(seen.fileName, 'chunk.wav');
    assert.strictEqual(seen.model.toString ? seen.model.toString() : seen.model, 'whisper-1', 'model 字段');
    ok('主播语音：识别成功并带上音频与模型');
  }

  /* 2. 没配接口地址要明确报错 */
  {
    const b64 = Buffer.from('x').toString('base64');
    const r = await T.handleAsr({ b64, base: '' });
    // DEFAULTS 里有默认 base，所以显式传空串时应回落到默认值而不是报错
    assert.ok(r.ok === true || /未配置/.test(r.error || ''), '空 base 要么回落默认值，要么报错');
    ok('主播语音：base 为空时的行为可控');
  }

  /* 3. 空音频直接拒绝，不发请求 */
  {
    const before = fetchCalls.length;
    const r = await T.handleAsr({ b64: '' });
    assert.strictEqual(r.ok, false, '空音频应拒绝');
    assert.strictEqual(fetchCalls.length, before, '不应发请求');
    ok('主播语音：空音频不发请求');
  }

  /* 4. 服务端报错要带回状态码 */
  {
    const b64 = Buffer.from('x').toString('base64');
    const r = await T.handleAsr({ b64, base: 'https://fail.test/v1' });
    assert.strictEqual(r.ok, false);
    assert.ok(/401/.test(r.error), '错误里应包含 HTTP 状态码：' + r.error);
    ok('主播语音：服务端错误可定位');
  }

  /* 5. 返回空文本时不当作成功内容 */
  {
    const b64 = Buffer.from('x').toString('base64');
    const r = await T.handleAsr({ b64, base: 'https://empty.test/v1' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.text, '', '空白结果应被 trim 成空串');
    ok('主播语音：空白结果处理');
  }

  /* 标签页音频兜底（tabCapture + offscreen） */

  /* 1. 浏览器拒绝（没被用户调用过）要给出可操作的提示 */
  {
    const r = await T.handleTabAudioStart(123);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.needInvoke, true, '应标记 needInvoke，提示用户先点扩展图标');
    assert.ok(/点一次扩展图标/.test(r.error), '提示应告诉用户怎么办：' + r.error);
    ok('兜底：浏览器拒绝时给出可操作提示');
  }

  /* 2. 没给 tabId 直接拒绝 */
  {
    const r = await T.handleTabAudioStart(0);
    assert.strictEqual(r.ok, false);
    assert.ok(/哪个标签页/.test(r.error), r.error);
    ok('兜底：缺少 tabId 时拒绝');
  }

  /* 3. 拿到 streamId 后交给 offscreen，成功则返回 ok */
  {
    const orig = chrome.tabCapture.getMediaStreamId;
    chrome.tabCapture.getMediaStreamId = async () => 'stream-abc';
    globalThis.__offscreenReply = { ok: true };
    const r = await T.handleTabAudioStart(456);
    chrome.tabCapture.getMediaStreamId = orig;
    globalThis.__offscreenReply = null;
    assert.strictEqual(r.ok, true, '应成功');
    ok('兜底：拿到 streamId 后交给离屏文档');
  }

  /* 4. 离屏文档失败要如实上报 */
  {
    const orig = chrome.tabCapture.getMediaStreamId;
    chrome.tabCapture.getMediaStreamId = async () => 'stream-abc';
    globalThis.__offscreenReply = { ok: false, error: '获取标签页音频失败：NotAllowedError' };
    const r = await T.handleTabAudioStart(789);
    chrome.tabCapture.getMediaStreamId = orig;
    globalThis.__offscreenReply = null;
    assert.strictEqual(r.ok, false);
    assert.ok(/NotAllowedError/.test(r.error), r.error);
    ok('兜底：离屏文档失败时如实上报');
  }

  /* 5. 停止接口不应抛错 */
  {
    const r = await T.handleTabAudioStop();
    assert.strictEqual(r.ok, true);
    ok('兜底：停止接口可用');
  }

  {
    assert(!T.planProviders('zh-CN', 'auto', {}).includes('tencent'));
    assert(T.planProviders('zh-CN', 'auto', syncStore).includes('tencent'));
    ok('未配置腾讯云时自动跳过');
    const original = globalThis.fetch;
    const calls = [];
    syncStore.llmKey = 'mock';
    const opts = { target: 'zh-CN', provider: 'llm' };
    const one = (text) => T.handleTranslate({ ...opts, text });
    const batch = (texts) => T.handleTranslateBatch({ ...opts, texts });
    globalThis.fetch = async (_, options) => {
      const input = JSON.parse(options.body).messages[1].content;
      calls.push(input);
      let content = '译' + input;
      if (input.startsWith('{')) {
        const { messages } = JSON.parse(input);
        content = JSON.stringify({ translations: messages.map((t) => t === 'bad' ? null : '译' + t) });
      }
      if (input === 'clear during request') storageChanged({ dxt_cache_reset: {} }, 'local');
      return json({ choices: [{ message: { content } }] });
    };
    try {
      const [a, b, c] = await Promise.all([
        batch(['foo', 'bar', ' foo ']), one('foo'), batch(['bar', 'foo']),
      ]);
      assert.deepStrictEqual(calls, [JSON.stringify({ messages: ['foo', 'bar'] })]);
      assert.deepStrictEqual(a.results.map((r) => r.text), ['译foo', '译bar', '译foo']);
      assert.strictEqual(b.text, '译foo');
      assert.strictEqual(c.results[0].text, '译bar');
      ok('并发两批和单条只发送一次，顺序正确');

      const partial = await batch(['good', 'bad']);
      assert.deepStrictEqual(partial.results.map((r) => r.text), ['译good', '译bad']);
      assert.strictEqual(calls.length, 3);
      assert.strictEqual(calls[2], 'bad');
      assert.strictEqual((await batch(['x'.repeat(8001)])).ok, false);
      ok('仅补译空结果，批量也限制单条长度');

      await one('clear during request');
      assert(!(await one('clear during request')).cached);
      assert(!(await one('foo')).cached);
      assert((await one('foo')).cached);
      ok('清理缓存后旧请求不会回填');

      globalThis.fetch = async () => json({}, 429);
      const limited = await batch(['rate one', 'rate two']);
      assert(limited.results.every((r) => !r.ok && r.retrySingle === false));
      ok('限流后不再拆成单条重发');
      assert(!(await one('change source')).ok);
      globalThis.fetch = original;
      assert((await T.handleTranslate({ ...opts, provider: 'bing', text: 'change source' })).ok);
      ok('失败冷却按翻译源隔离');
    } finally {
      globalThis.fetch = original;
      delete syncStore.llmKey;
    }
  }

  console.log(`\n全部通过：${passed} 项`);
})().catch((e) => {
  console.error('✗ 测试失败：', e);
  process.exit(1);
});
