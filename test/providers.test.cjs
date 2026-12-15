/* 新增翻译源的「请求形状」单测
 *
 * 这类代码最容易出的错不是逻辑，而是：URL 写错、字段名拼错、语言码映射错、
 * 返回结构取错位置 —— 而这些错误只有真发请求、并且有 Key 才会暴露。
 * 所以这里注入假 fetch，把每个源真正构造出来的 URL / method / body / headers
 * 和返回解析都断言死，不需要任何 Key、不联网。
 *
 * 用法：node test/providers.test.cjs
 */
'use strict';

const assert = require('node:assert');
const path = require('node:path');

let passed = 0;
const ok = (name) => {
  passed++;
  console.log('✓ ' + name);
};

/* ---------- 假 fetch：记录请求，按 URL 返回预设响应 ---------- */

let calls = [];
let routes = [];

function mockFetch(url, options) {
  const call = {
    url: String(url),
    method: (options && options.method) || 'GET',
    headers: (options && options.headers) || {},
    body: options && options.body,
  };
  calls.push(call);
  for (const [match, responder] of routes) {
    if (call.url.includes(match)) {
      const r = responder(call);
      return Promise.resolve({
        ok: r.ok !== false,
        status: r.status || 200,
        json: async () => r.json,
        text: async () => (typeof r.json === 'string' ? r.json : JSON.stringify(r.json)),
      });
    }
  }
  return Promise.resolve({
    ok: false,
    status: 599,
    json: async () => ({}),
    text: async () => 'no route: ' + call.url,
  });
}

globalThis.fetch = mockFetch;
const P = require(path.join(__dirname, '..', 'background', 'providers-extra.js'));

const lastCall = () => calls[calls.length - 1];
const bodyOf = (c) => {
  try {
    return JSON.parse(c.body);
  } catch {
    return c.body;
  }
};

(async () => {
  /* ---------------- MD5（百度签名用） ---------------- */
  {
    assert.strictEqual(P.md5('abc'), '900150983cd24fb0d6963f7d28e17f72', 'MD5("abc") 不对');
    assert.strictEqual(P.md5(''), 'd41d8cd98f00b204e9800998ecf8427e', 'MD5("") 不对');
    assert.strictEqual(P.md5('你好'), '7eca689f0d3389d9dea66ae112e5cfd7', 'MD5("你好") 不对');
    ok('MD5 已知向量（含中文，走 UTF-8）');
  }

  /* ---------------- 百度（官方 API + MD5 签名） ---------------- */
  {
    calls = [];
    routes = [
      ['fanyi-api.baidu.com', () => ({ json: { trans_result: [{ src: 'hello', dst: '你好' }], from: 'en' } })],
    ];
    const r = await P.baidu('hello', 'zh-CN', { baiduAppId: 'APP', baiduKey: 'KEY' });
    const c = lastCall();
    assert.ok(c.url.includes('fanyi-api.baidu.com/api/trans/vip/translate'), 'URL 不对：' + c.url);
    assert.strictEqual(c.method, 'POST');
    const body = new URLSearchParams(c.body);
    assert.strictEqual(body.get('q'), 'hello');
    assert.strictEqual(body.get('from'), 'auto');
    assert.strictEqual(body.get('to'), 'zh', '百度中文码应是 zh');
    assert.strictEqual(body.get('appid'), 'APP');
    // 签名 = md5(appid + q + salt + key)
    const expect = P.md5('APP' + 'hello' + body.get('salt') + 'KEY');
    assert.strictEqual(body.get('sign'), expect, '签名不对');
    assert.strictEqual(r.text, '你好');
    ok('百度官方：appid + MD5 签名 + trans_result 解析');
  }

  // 没配 appid/密钥时给出可操作提示（旧的免 Key 接口已失效）
  {
    await assert.rejects(() => P.baidu('hello', 'en', {}), /appid 与密钥/, '缺凭据应报明确错误');
    ok('百度：缺 appid/密钥时报错可读');
  }

  // 百度日语要用 jp 而不是 ja
  {
    calls = [];
    routes = [['fanyi-api.baidu.com', () => ({ json: { trans_result: [{ dst: 'こんにちは' }] } })]];
    await P.baidu('hello', 'ja', { baiduAppId: 'A', baiduKey: 'K' });
    const body = new URLSearchParams(lastCall().body);
    assert.strictEqual(body.get('to'), 'jp', '百度日语码应是 jp');
    ok('百度：日语码是 jp（不是 ja）');
  }

  // 百度错误码要翻译成人话
  {
    calls = [];
    routes = [['fanyi-api.baidu.com', () => ({ json: { error_code: '52003', error_msg: 'UNAUTHORIZED USER' } })]];
    await assert.rejects(
      () => P.baidu('hello', 'en', { baiduAppId: 'A', baiduKey: 'K' }),
      /52003.*appid 或密钥不对/,
      '错误码应带可操作提示'
    );
    ok('百度：52003 提示「appid 或密钥不对」');
  }

  /* ---------------- Yandex 官方 ---------------- */
  {
    calls = [];
    routes = [
      [
        'translate.api.cloud.yandex.net',
        () => ({ json: { translations: [{ text: '你好', detectedLanguageCode: 'en' }] } }),
      ],
    ];
    const r = await P.yandex('hello', 'zh-CN', { yandexKey: 'K', yandexFolder: 'F' });
    const c = lastCall();
    const body = bodyOf(c);
    assert.strictEqual(body.folderId, 'F');
    assert.deepStrictEqual(body.texts, ['hello']);
    assert.strictEqual(body.targetLanguageCode, 'zh', 'Yandex 用两字母码');
    assert.strictEqual(c.headers.Authorization, 'Api-Key K', 'Authorization 头不对');
    assert.strictEqual(r.text, '你好');
    ok('Yandex：JSON + Api-Key 头 + texts 数组');
  }

  // 缺 folderId 要给出可操作的错误
  {
    await assert.rejects(
      () => P.yandex('hi', 'en', { yandexKey: 'K' }),
      /folderId/,
      '缺 folderId 应报明确错误'
    );
    ok('Yandex：缺 folderId 报错可读');
  }

  /* ---------------- Yandex 免费 ---------------- */
  {
    calls = [];
    routes = [['translate.yandex.net', () => ({ json: { text: ['你好'], lang: 'en-zh' } })]];
    const r = await P.yandexfree('hello', 'zh-CN');
    const c = lastCall();
    assert.strictEqual(c.method, 'POST');
    assert.ok(/[?&]target_lang=zh(&|$)/.test(c.url), 'target_lang 参数不对：' + c.url);
    assert.ok(/[?&]srv=android(&|$)/.test(c.url), '缺 srv=android');
    // 实测这个接口不接受 source_lang=auto（会 400 Invalid parameter），不能传
    assert.ok(!/[?&]source_lang=/.test(c.url), '不应传 source_lang：' + c.url);
    assert.ok(/[?&]id=[0-9a-f]{32}-0-0(&|$)/.test(c.url), 'id 格式不对：' + c.url);
    assert.strictEqual(r.text, '你好');
    ok('YandexFree：随机 id + 查询串 + text[0] 解析');
  }

  /* ---------------- DeepLX ---------------- */
  {
    calls = [];
    routes = [['/translate', () => ({ json: { data: '你好', source_lang: 'EN' } })]];
    const r = await P.deeplx('hello', 'zh-CN', { deeplxUrl: 'https://dx.example.com/' });
    const c = lastCall();
    assert.strictEqual(c.url, 'https://dx.example.com/translate', '末尾斜杠没去掉：' + c.url);
    const body = bodyOf(c);
    assert.strictEqual(body.text, 'hello');
    assert.strictEqual(body.source_lang, 'auto');
    assert.strictEqual(body.target_lang, 'ZH', 'DeepLX 目标语言应大写');
    assert.strictEqual(r.text, '你好');
    ok('DeepLX：去尾斜杠 + 大写语言码 + data 解析');
  }

  // deeplx 另一种返回格式
  {
    calls = [];
    routes = [['/translate', () => ({ json: { translations: [{ text: '你好' }] } })]];
    const r = await P.deeplx('hello', 'en', { deeplxUrl: 'https://dx.example.com' });
    assert.strictEqual(r.text, '你好', 'translations[] 格式没兼容');
    ok('DeepLX：兼容 translations[] 返回格式');
  }

  /* ---------------- DeepL 免费端点（oneshot 接口） ---------------- */
  {
    calls = [];
    routes = [
      [
        'oneshot-free.www.deepl.com/v1/translate',
        () => ({ json: { translations: [{ detected_source_language: 'en', text: '你好' }] } }),
      ],
    ];
    const r = await P.deeplfree('hello', 'zh-CN');
    const c = lastCall();
    assert.ok(c.url.includes('oneshot-free.www.deepl.com/v1/translate'), 'URL 不对：' + c.url);
    assert.strictEqual(c.method, 'POST');
    assert.strictEqual(c.headers.Authorization, 'None', '匿名要送字面量 Authorization: None');
    assert.ok(/DeepL\/26\.52/.test(c.headers['User-Agent']), 'UA 不对：' + c.headers['User-Agent']);
    assert.ok(c.headers['x-app-os-version'], '缺 x-app-os-version');
    assert.ok(c.headers['x-app-instance-id'], '缺 x-app-instance-id');
    assert.ok(c.headers['x-app-session-id'], '缺 x-app-session-id');
    const body = bodyOf(c);
    assert.deepStrictEqual(body.text, ['hello']);
    assert.strictEqual(body.target_lang, 'zh-Hans', '中文目标码应是 zh-Hans');
    assert.strictEqual(body.usage_type, 'translate');
    assert.ok(body.app_information && body.app_information.os === 'iOS', '缺 app_information');
    assert.strictEqual(body.app_information.instance_id, c.headers['x-app-instance-id'], 'instance_id 应一致');
    assert.strictEqual(r.text, '你好');
    ok('DeepLFree：oneshot 接口 + iOS 头 + zh-Hans');
  }

  {
    calls = [];
    routes = [['oneshot-free.www.deepl.com', () => ({ json: { translations: [{ text: '嗨' }] } })]];
    await P.deeplfree('hi', 'zh-TW');
    assert.strictEqual(bodyOf(lastCall()).target_lang, 'zh-Hant', '繁体应是 zh-Hant');
    ok('DeepLFree：繁体走 zh-Hant');
  }

  // 不支持的语种会 200 原样回显 → 必须当失败
  {
    calls = [];
    routes = [['oneshot-free.www.deepl.com', () => ({ json: { translations: [{ text: 'hello' }] } })]];
    await assert.rejects(() => P.deeplfree('hello', 'zh-CN'), /未返回译文/, '原样回显应判失败');
    ok('DeepLFree：原样回显判为未返回译文');
  }

  {
    calls = [];
    routes = [['oneshot-free.www.deepl.com', () => ({ ok: false, status: 429, json: 'too many' })]];
    await assert.rejects(() => P.deeplfree('hello', 'zh-CN'), /限流/, '429 应报限流');
    ok('DeepLFree：429 报限流');
  }


  /* ---------------- 火山引擎 ---------------- */
  {
    calls = [];
    routes = [['translate.volcengine.com', () => ({ json: { translation: '你好', detected_language: 'en' } })]];
    const r = await P.volcengine('hello', 'zh-CN');
    const body = bodyOf(lastCall());
    assert.strictEqual(body.text, 'hello');
    assert.strictEqual(body.target_language, 'zh');
    assert.strictEqual(body.source_language, 'auto');
    assert.strictEqual(r.text, '你好');
    ok('火山引擎：text / target_language + translation 解析');
  }

  /* ---------------- Cloudflare ---------------- */
  {
    calls = [];
    routes = [['api.cloudflare.com', () => ({ json: { result: { translated_text: '你好' } } })]];
    const r = await P.cloudflare('hello', 'zh-CN', { cfAccount: 'ACC', cfToken: 'TOK' });
    const c = lastCall();
    assert.ok(c.url.includes('/accounts/ACC/ai/run/@cf/meta/m2m100-1.2b'), '账号路径不对：' + c.url);
    assert.strictEqual(c.headers.Authorization, 'Bearer TOK');
    const body = bodyOf(c);
    assert.strictEqual(body.target_lang, 'zh');
    assert.strictEqual(r.text, '你好');
    ok('Cloudflare：账号路径 + Bearer + result.translated_text');
  }

  /* ---------------- Azure ---------------- */
  {
    calls = [];
    routes = [
      [
        'api.cognitive.microsofttranslator.com',
        () => ({ json: [{ translations: [{ text: '你好' }], detectedLanguage: { language: 'en' } }] }),
      ],
    ];
    const r = await P.azure('hello', 'zh-CN', { azureKey: 'K', azureRegion: 'eastasia' });
    const c = lastCall();
    assert.ok(/api-version=3\.0/.test(c.url), '缺 api-version');
    assert.ok(/[?&]to=zh(&|$)/.test(c.url), 'to 参数不对：' + c.url);
    assert.strictEqual(c.headers['Ocp-Apim-Subscription-Key'], 'K');
    assert.strictEqual(c.headers['Ocp-Apim-Subscription-Region'], 'eastasia');
    assert.deepStrictEqual(bodyOf(c), [{ Text: 'hello' }], 'body 应是 [{Text}]');
    assert.strictEqual(r.text, '你好');
    ok('Azure：Ocp-Apim 头 + [{Text}] + 数组返回解析');
  }

  /* ---------------- Google Cloud ---------------- */
  {
    calls = [];
    routes = [
      [
        'translation.googleapis.com',
        () => ({ json: { data: { translations: [{ translatedText: '你好 &amp; 再见', detectedSourceLanguage: 'en' }] } } }),
      ],
    ];
    const r = await P.googlecloud('hello', 'zh-CN', { gcloudKey: 'GK' });
    const c = lastCall();
    assert.ok(c.url.includes('key=GK'), 'key 没带上：' + c.url);
    const body = bodyOf(c);
    assert.strictEqual(body.q, 'hello');
    assert.strictEqual(body.target, 'zh');
    assert.strictEqual(r.text, '你好 & 再见', 'HTML 实体没还原');
    ok('GoogleCloud：key 查询串 + 实体还原');
  }

  /* ---------------- Gemini ---------------- */
  {
    calls = [];
    routes = [
      [
        'generativelanguage.googleapis.com',
        () => ({ json: { candidates: [{ content: { parts: [{ text: '你好' }] } }] } }),
      ],
    ];
    const r = await P.gemini('hello', 'zh-CN', { geminiKey: 'GK', geminiModel: 'gemini-2.0-flash' });
    const c = lastCall();
    assert.ok(c.url.includes('/models/gemini-2.0-flash:generateContent'), '模型路径不对：' + c.url);
    assert.ok(c.url.includes('key=GK'));
    const body = bodyOf(c);
    assert.ok(/Simplified Chinese/.test(body.contents[0].parts[0].text), '提示词里没写目标语言');
    assert.strictEqual(r.text, '你好');
    ok('Gemini：generateContent + 提示词带目标语言');
  }

  /* ---------------- Claude ---------------- */
  {
    calls = [];
    routes = [['api.anthropic.com', () => ({ json: { content: [{ type: 'text', text: '你好' }] } })]];
    const r = await P.claude('hello', 'zh-CN', { claudeKey: 'CK' });
    const c = lastCall();
    assert.strictEqual(c.headers['x-api-key'], 'CK');
    assert.ok(c.headers['anthropic-version'], '缺 anthropic-version');
    assert.strictEqual(
      c.headers['anthropic-dangerous-direct-browser-access'],
      'true',
      '浏览器直连必须带这个头，否则被 CORS 拦'
    );
    const body = bodyOf(c);
    assert.ok(body.max_tokens > 0, '缺 max_tokens');
    assert.strictEqual(body.messages[0].role, 'user');
    assert.strictEqual(r.text, '你好');
    ok('Claude：x-api-key + anthropic-version + 浏览器直连头');
  }

  /* ---------------- 错误处理 ---------------- */
  {
    // 用一个不需要凭据的源来验「非 2xx → 带源名与状态」的错误格式
    calls = [];
    routes = [['translate.volcengine.com', () => ({ ok: false, status: 429, json: 'rate limited' })]];
    await assert.rejects(
      () => P.volcengine('hello', 'en'),
      /火山引擎 HTTP 429/,
      '非 2xx 应报 HTTP 状态'
    );
    ok('非 2xx 会抛出带源名与状态的错误');
  }

  {
    calls = [];
    routes = [['translate.api.cloud.yandex.net', () => ({ json: {} })]];
    await assert.rejects(() => P.yandex('hello', 'en', { yandexKey: 'K', yandexFolder: 'F' }), /返回为空/);
    ok('返回结构不对时报「返回为空」而不是静默成功');
  }

  /* ---------------- 预设表 ---------------- */
  {
    // 预设表在 shared/langs.js（UI 用），这里确认它覆盖了 kiss 里那些 OpenAI 兼容的源
    const fs = require('node:fs');
    const langs = fs.readFileSync(path.join(__dirname, '..', 'shared', 'langs.js'), 'utf8');
    const wanted = [
      'deepseek', 'openai', 'siliconflow', 'aliyun', 'qwenmt', 'zhipu', 'moonshot',
      'cerebras', 'openrouter', 'orcarouter', 'requesty', 'xiaomi', 'ephone', 'apimart',
      'opencode', 'ollama', 'custom',
    ];
    const missing = wanted.filter((v) => !new RegExp("value: '" + v + "'").test(langs));
    assert.deepStrictEqual(missing, [], '预设表缺：' + missing.join(', '));
    ok(`OpenAI 兼容预设共 ${wanted.length} 家（覆盖 kiss 里同协议的源）`);
  }

  console.log(`\n全部通过：${passed} 项`);
})().catch((e) => {
  console.error('\n✗ 失败：', e && e.message);
  process.exit(1);
});
