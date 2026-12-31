/* 新增翻译源：按 kiss-translator（GPL-3.0）的请求形状移植
 *
 * 为什么单独一个文件：service-worker.js 已经很长，翻译源是纯「请求 + 解析」，
 * 抽出来更好维护，也方便单测（Node 里可以直接注入假 fetch 验证 URL/body）。
 *
 * 约定：每个函数 (text, target, settings) => Promise<{text, lang}>
 * 失败一律 throw Error（由上层 markProviderFailure 决定是否熔断）。
 */
(function (root) {
  'use strict';

  function req(url, options, ms = 20000) {
    // 与主翻译源一样，超时覆盖响应正文，避免请求永久停留在在途表中。
    return fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
  }

  async function detailOf(res, tag) {
    const body = await res.text().catch(() => '');
    return tag + ' HTTP ' + res.status + (body ? '：' + body.slice(0, 140) : '');
  }

  /* ---------------- 语言码映射 ---------------- */

  // 百度用自己的一套码（日语是 jp 不是 ja，繁体是 cht）
  const BAIDU = {
    'zh-CN': 'zh',
    'zh-TW': 'cht',
    en: 'en',
    ja: 'jp',
    ko: 'kor',
    ru: 'ru',
    fr: 'fra',
    de: 'de',
    es: 'spa',
    pt: 'pt',
    'pt-BR': 'pt',
    it: 'it',
    ar: 'ara',
    th: 'th',
    vi: 'vie',
    id: 'id',
    hi: 'hi',
    tr: 'tr',
    nl: 'nl',
    pl: 'pl',
    uk: 'uk',
  };

  // Yandex / Cloudflare / Azure 等用 ISO 639-1 两字母
  const ISO1 = {
    'zh-CN': 'zh',
    'zh-TW': 'zh',
    en: 'en',
    ja: 'ja',
    ko: 'ko',
    ru: 'ru',
    fr: 'fr',
    de: 'de',
    es: 'es',
    pt: 'pt',
    'pt-BR': 'pt',
    it: 'it',
    ar: 'ar',
    th: 'th',
    vi: 'vi',
    id: 'id',
    hi: 'hi',
    tr: 'tr',
    nl: 'nl',
    pl: 'pl',
    uk: 'uk',
  };

  const langName = {
    'zh-CN': 'Simplified Chinese',
    'zh-TW': 'Traditional Chinese',
    en: 'English',
    ja: 'Japanese',
    ko: 'Korean',
    ru: 'Russian',
    fr: 'French',
    de: 'German',
    es: 'Spanish',
    pt: 'Portuguese',
    'pt-BR': 'Brazilian Portuguese',
    it: 'Italian',
    ar: 'Arabic',
    th: 'Thai',
    vi: 'Vietnamese',
    id: 'Indonesian',
    hi: 'Hindi',
    tr: 'Turkish',
    nl: 'Dutch',
    pl: 'Polish',
    uk: 'Ukrainian',
  };

  /* ---------------- MD5（百度官方 API 签名要用） ---------------- */
  // 百度官方接口的 sign = md5(appid + q + salt + key)，Web Crypto 不支持 MD5，
  // 所以自带一份实现（标准算法，已在单测里用已知向量校验）。
  function md5(input) {
    const str = unescape(encodeURIComponent(String(input)));
    function add32(a, b) {
      return (a + b) & 0xffffffff;
    }
    function cmn(q, a, b, x, s, t) {
      a = add32(add32(a, q), add32(x, t));
      return add32((a << s) | (a >>> (32 - s)), b);
    }
    function ff(a, b, c, d, x, s, t) {
      return cmn((b & c) | (~b & d), a, b, x, s, t);
    }
    function gg(a, b, c, d, x, s, t) {
      return cmn((b & d) | (c & ~d), a, b, x, s, t);
    }
    function hh(a, b, c, d, x, s, t) {
      return cmn(b ^ c ^ d, a, b, x, s, t);
    }
    function ii(a, b, c, d, x, s, t) {
      return cmn(c ^ (b | ~d), a, b, x, s, t);
    }
    function md5cycle(x, k) {
      let [a, b, c, d] = x;
      a = ff(a, b, c, d, k[0], 7, -680876936);
      d = ff(d, a, b, c, k[1], 12, -389564586);
      c = ff(c, d, a, b, k[2], 17, 606105819);
      b = ff(b, c, d, a, k[3], 22, -1044525330);
      a = ff(a, b, c, d, k[4], 7, -176418897);
      d = ff(d, a, b, c, k[5], 12, 1200080426);
      c = ff(c, d, a, b, k[6], 17, -1473231341);
      b = ff(b, c, d, a, k[7], 22, -45705983);
      a = ff(a, b, c, d, k[8], 7, 1770035416);
      d = ff(d, a, b, c, k[9], 12, -1958414417);
      c = ff(c, d, a, b, k[10], 17, -42063);
      b = ff(b, c, d, a, k[11], 22, -1990404162);
      a = ff(a, b, c, d, k[12], 7, 1804603682);
      d = ff(d, a, b, c, k[13], 12, -40341101);
      c = ff(c, d, a, b, k[14], 17, -1502002290);
      b = ff(b, c, d, a, k[15], 22, 1236535329);
      a = gg(a, b, c, d, k[1], 5, -165796510);
      d = gg(d, a, b, c, k[6], 9, -1069501632);
      c = gg(c, d, a, b, k[11], 14, 643717713);
      b = gg(b, c, d, a, k[0], 20, -373897302);
      a = gg(a, b, c, d, k[5], 5, -701558691);
      d = gg(d, a, b, c, k[10], 9, 38016083);
      c = gg(c, d, a, b, k[15], 14, -660478335);
      b = gg(b, c, d, a, k[4], 20, -405537848);
      a = gg(a, b, c, d, k[9], 5, 568446438);
      d = gg(d, a, b, c, k[14], 9, -1019803690);
      c = gg(c, d, a, b, k[3], 14, -187363961);
      b = gg(b, c, d, a, k[8], 20, 1163531501);
      a = gg(a, b, c, d, k[13], 5, -1444681467);
      d = gg(d, a, b, c, k[2], 9, -51403784);
      c = gg(c, d, a, b, k[7], 14, 1735328473);
      b = gg(b, c, d, a, k[12], 20, -1926607734);
      a = hh(a, b, c, d, k[5], 4, -378558);
      d = hh(d, a, b, c, k[8], 11, -2022574463);
      c = hh(c, d, a, b, k[11], 16, 1839030562);
      b = hh(b, c, d, a, k[14], 23, -35309556);
      a = hh(a, b, c, d, k[1], 4, -1530992060);
      d = hh(d, a, b, c, k[4], 11, 1272893353);
      c = hh(c, d, a, b, k[7], 16, -155497632);
      b = hh(b, c, d, a, k[10], 23, -1094730640);
      a = hh(a, b, c, d, k[13], 4, 681279174);
      d = hh(d, a, b, c, k[0], 11, -358537222);
      c = hh(c, d, a, b, k[3], 16, -722521979);
      b = hh(b, c, d, a, k[6], 23, 76029189);
      a = hh(a, b, c, d, k[9], 4, -640364487);
      d = hh(d, a, b, c, k[12], 11, -421815835);
      c = hh(c, d, a, b, k[15], 16, 530742520);
      b = hh(b, c, d, a, k[2], 23, -995338651);
      a = ii(a, b, c, d, k[0], 6, -198630844);
      d = ii(d, a, b, c, k[7], 10, 1126891415);
      c = ii(c, d, a, b, k[14], 15, -1416354905);
      b = ii(b, c, d, a, k[5], 21, -57434055);
      a = ii(a, b, c, d, k[12], 6, 1700485571);
      d = ii(d, a, b, c, k[3], 10, -1894986606);
      c = ii(c, d, a, b, k[10], 15, -1051523);
      b = ii(b, c, d, a, k[1], 21, -2054922799);
      a = ii(a, b, c, d, k[8], 6, 1873313359);
      d = ii(d, a, b, c, k[15], 10, -30611744);
      c = ii(c, d, a, b, k[6], 15, -1560198380);
      b = ii(b, c, d, a, k[13], 21, 1309151649);
      a = ii(a, b, c, d, k[4], 6, -145523070);
      d = ii(d, a, b, c, k[11], 10, -1120210379);
      c = ii(c, d, a, b, k[2], 15, 718787259);
      b = ii(b, c, d, a, k[9], 21, -343485551);
      x[0] = add32(a, x[0]);
      x[1] = add32(b, x[1]);
      x[2] = add32(c, x[2]);
      x[3] = add32(d, x[3]);
    }
    function md5blk(s, i) {
      const md5blks = [];
      for (let j = 0; j < 64; j += 4) {
        md5blks[j >> 2] =
          s.charCodeAt(i + j) +
          (s.charCodeAt(i + j + 1) << 8) +
          (s.charCodeAt(i + j + 2) << 16) +
          (s.charCodeAt(i + j + 3) << 24);
      }
      return md5blks;
    }
    function rhex(n) {
      const s = '0123456789abcdef';
      let out = '';
      for (let j = 0; j < 4; j++) out += s.charAt((n >> (j * 8 + 4)) & 0x0f) + s.charAt((n >> (j * 8)) & 0x0f);
      return out;
    }
    const n = str.length;
    const state = [1732584193, -271733879, -1732584194, 271733878];
    let i;
    for (i = 64; i <= n; i += 64) md5cycle(state, md5blk(str, i - 64));
    const tail = [];
    const rest = str.substring(i - 64);
    for (let j = 0; j < rest.length; j++) tail[j] = rest.charCodeAt(j);
    tail[rest.length] = 0x80;
    const tailLen = rest.length + 1;
    const padded = tailLen <= 56 ? 64 : 128;
    for (let j = tailLen; j < padded; j++) tail[j] = 0;
    const bitLen = n * 8;
    tail[padded - 8] = bitLen & 0xff;
    tail[padded - 7] = (bitLen >>> 8) & 0xff;
    tail[padded - 6] = (bitLen >>> 16) & 0xff;
    tail[padded - 5] = (bitLen >>> 24) & 0xff;
    for (let off = 0; off < padded; off += 64) {
      const blk = [];
      for (let j = 0; j < 64; j += 4) {
        blk[j >> 2] =
          tail[off + j] +
          (tail[off + j + 1] << 8) +
          (tail[off + j + 2] << 16) +
          (tail[off + j + 3] << 24);
      }
      md5cycle(state, blk);
    }
    return state.map(rhex).join('');
  }

  /* ---------------- 百度（官方 API：appid + key + MD5 签名） ---------------- */

  /**
   * 百度翻译。
   *
   * 以前用的是免 Key 的网页接口（fanyi.baidu.com/transapi），
   * 现在那个接口一律返回 errno 1022「访问出现异常」—— 需要页面 token，拿不到。
   * 所以改成官方 API：appid + 密钥 + MD5 签名，稳定可预期。
   */
  async function baiduTranslate(text, target, settings) {
    const appid = String((settings && settings.baiduAppId) || '').trim();
    const key = String((settings && settings.baiduKey) || '').trim();
    if (!appid || !key) {
      throw new Error('百度翻译需要 appid 与密钥（在设置里填，官方接口已不再支持免 Key）');
    }
    const to = BAIDU[target] || 'en';
    const salt = String(Date.now());
    const sign = md5(appid + text + salt + key);
    const body = new URLSearchParams({
      q: text,
      from: 'auto',
      to,
      appid,
      salt,
      sign,
    });
    const res = await req('https://fanyi-api.baidu.com/api/trans/vip/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString(),
    });
    if (!res.ok) throw new Error(await detailOf(res, '百度'));
    const data = await res.json().catch(() => null);
    if (!data) throw new Error('百度返回不是 JSON');
    if (data.error_code) {
      const hint =
        data.error_code === '52003'
          ? '（appid 或密钥不对）'
          : data.error_code === '54003'
            ? '（请求过于频繁）'
            : data.error_code === '54001'
              ? '（签名错误）'
              : '';
      throw new Error('百度 ' + data.error_code + '：' + (data.error_msg || '') + hint);
    }
    const list = Array.isArray(data.trans_result) ? data.trans_result : [];
    const out = list.map((x) => (x && x.dst) || '').join(' ').trim();
    if (!out) throw new Error('百度返回为空');
    return { text: out, lang: data.from || '' };
  }

  /* ---------------- Yandex（官方，需 Api-Key + folderId） ---------------- */

  async function yandexTranslate(text, target, settings) {
    const key = String(settings.yandexKey || '').trim();
    const folderId = String(settings.yandexFolder || '').trim();
    if (!key) throw new Error('未配置 Yandex API Key');
    if (!folderId) throw new Error('未配置 Yandex folderId');
    const res = await req('https://translate.api.cloud.yandex.net/translate/v2/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Api-Key ' + key },
      body: JSON.stringify({
        folderId,
        texts: [text],
        targetLanguageCode: ISO1[target] || 'en',
      }),
    });
    if (!res.ok) throw new Error(await detailOf(res, 'Yandex'));
    const data = await res.json().catch(() => null);
    const item = data && data.translations && data.translations[0];
    if (!item || !item.text) throw new Error('Yandex 返回为空');
    return { text: item.text, lang: item.detectedLanguageCode || '' };
  }

  /* ---------------- Yandex 免费接口（免 Key） ---------------- */

  async function yandexFreeTranslate(text, target) {
    let id = '';
    for (let i = 0; i < 32; i++) id += Math.floor(Math.random() * 16).toString(16);
    // 注意：这个接口不接受 source_lang=auto（会返回 400 Invalid parameter），
    // 不传就按自动检测处理 —— 实测不传能正常返回。
    const qs = new URLSearchParams({
      id: id + '-0-0',
      srv: 'android',
      target_lang: ISO1[target] || 'en',
      text,
    });
    const res = await req('https://translate.yandex.net/api/v1/tr.json/translate?' + qs.toString(), {
      method: 'POST',
    });
    if (!res.ok) throw new Error(await detailOf(res, 'YandexFree'));
    const data = await res.json().catch(() => null);
    const out = data && data.text && data.text[0];
    if (!out) throw new Error('YandexFree 返回为空');
    return { text: out, lang: String((data.lang || '').split('-')[0]) };
  }

  /* ---------------- DeepLX（自建，兼容 deeplx 镜像） ---------------- */

  async function deeplxTranslate(text, target, settings) {
    const base = String(settings.deeplxUrl || '').trim();
    if (!base) throw new Error('未配置 DeepLX 地址');
    // 设置页提示填写服务根地址，悬浮面板提示填写完整路径，两种格式都接受。
    const url = new URL(base);
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith('/translate') ? path : path + '/translate';
    const res = await req(url.href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        source_lang: 'auto',
        target_lang: target.startsWith('zh') ? 'ZH' : (ISO1[target] || 'en').toUpperCase(),
      }),
    });
    if (!res.ok) throw new Error(await detailOf(res, 'DeepLX'));
    const data = await res.json().catch(() => null);
    if (!data) throw new Error('DeepLX 返回不是 JSON');
    // deeplx 各分支返回格式略有差异，能取到就取
    const out =
      (typeof data.data === 'string' && data.data) ||
      (Array.isArray(data.translations) && data.translations[0] && data.translations[0].text) ||
      (typeof data.translated_text === 'string' && data.translated_text) ||
      '';
    if (!out) throw new Error('DeepLX 返回为空' + (data.message ? '（' + data.message + '）' : ''));
    return { text: out, lang: data.source_lang || '' };
  }

  /* ---------------- DeepL 免费端点（oneshot：官方扩展 / iOS App 同款接口） ---------------- */
  //
  // 2026-11 起旧 www2.deepl.com/jsonrpc 会把「请更新客户端」当译文返回（200）。
  // 官方扩展和 iOS App 走的是 stateless oneshot 接口：
  //   POST https://oneshot-free.www.deepl.com/v1/translate
  //   Authorization: None（匿名字面量）
  //   body: { text: [...], target_lang, usage_type: 'translate', app_information }
  // 匿名单次上限 1500 个 UTF-16 码元；目标语言码分大小写（zh-Hans / zh-Hant / en-US / pt-BR）——
  // 写法不对会被原样回显，所以必须精确映射。

  const DEEPL_ONESHOT_TARGET = {
    'zh-CN': 'zh-Hans',
    'zh-TW': 'zh-Hant',
    en: 'en-US',
    'pt-BR': 'pt-BR',
    ja: 'ja',
    ko: 'ko',
    ru: 'ru',
    fr: 'fr',
    de: 'de',
    es: 'es',
    it: 'it',
    ar: 'ar',
    th: 'th',
    vi: 'vi',
    id: 'id',
    hi: 'hi',
    tr: 'tr',
    nl: 'nl',
    pl: 'pl',
    uk: 'uk',
  };

  const DEEPL_ONESHOT_MAX = 1500;
  let deeplInstanceId = '';
  let deeplSessionId = '';

  function deeplUuid() {
    try {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    } catch {
      /* fallthrough */
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function deeplOneshotIds() {
    if (!deeplInstanceId) deeplInstanceId = deeplUuid();
    if (!deeplSessionId) deeplSessionId = deeplUuid();
    return { instanceId: deeplInstanceId, sessionId: deeplSessionId };
  }

  /** 按 UTF-16 长度切成不超过 max 的块（优先在句末 / 空白处断） */
  function deeplChunks(text, max) {
    const out = [];
    let rest = String(text || '');
    while (rest.length > max) {
      const slice = rest.slice(0, max);
      let cut = max;
      const m = slice.search(/[.!?。！？\n]\s*[^.!?。！？\n]*$/);
      if (m > max * 0.5) cut = m + 1;
      else {
        const sp = slice.lastIndexOf(' ');
        if (sp > max * 0.5) cut = sp + 1;
      }
      if (rest.codePointAt(cut - 1) > 0xffff) cut--;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest) out.push(rest);
    return out;
  }

  async function deeplFreeTranslate(text, target) {
    const to = DEEPL_ONESHOT_TARGET[target] || ISO1[target] || 'en';
    const { instanceId, sessionId } = deeplOneshotIds();
    const parts = [];
    let lang = '';
    for (const chunk of deeplChunks(text, DEEPL_ONESHOT_MAX)) {
      const body = {
        text: [chunk],
        target_lang: to,
        usage_type: 'translate',
        app_information: {
          os: 'iOS',
          os_version: '26.0',
          app_version: '26.52',
          app_build: '5443737',
          instance_id: instanceId,
        },
      };
      const res = await req('https://oneshot-free.www.deepl.com/v1/translate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'None',
          'User-Agent': 'DeepL/26.52 CFNetwork/3826.600.41 Darwin/25.0.0',
          'x-app-os-version': '26.0',
          'x-app-instance-id': instanceId,
          'x-app-session-id': sessionId,
          Accept: '*/*',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        body: JSON.stringify(body),
      });
      if (res.status === 429) throw new Error('DeepL 免费端点限流（429）——稍后再试，或改用其它源');
      if (!res.ok) throw new Error(await detailOf(res, 'DeepLFree'));
      const data = await res.json().catch(() => null);
      const t = data && data.translations && data.translations[0];
      if (!t || !t.text) throw new Error('DeepLFree 返回为空');
      if (/older version of DeepL/i.test(t.text)) {
        throw new Error('DeepL 免费端点已提示需更新客户端（已不可用），请改用 DeepL 官方 API 或其它源');
      }
      // 不支持的语种会 200 原样回显 —— 判成失败，让上层换下一个源
      if (t.text.trim() === chunk.trim()) throw new Error('DeepL 未返回译文（该语种可能不支持）');
      parts.push(t.text);
      lang = lang || t.detected_source_language || '';
    }
    return { text: parts.join('\n'), lang };
  }


  /* ---------------- 火山引擎（网页版免 Key 接口） ---------------- */

  async function volcengineTranslate(text, target) {
    const res = await req('https://translate.volcengine.com/crx/translate/v1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_language: 'auto',
        target_language: ISO1[target] || 'en',
        text,
      }),
    });
    if (!res.ok) throw new Error(await detailOf(res, '火山引擎'));
    const data = await res.json().catch(() => null);
    const out = data && data.translation;
    if (!out) throw new Error('火山引擎返回为空' + (data && data.message ? '（' + data.message + '）' : ''));
    return { text: out, lang: (data.detected_language || '').split('-')[0] };
  }

  /* ---------------- Cloudflare Workers AI ---------------- */

  async function cloudflareTranslate(text, target, settings) {
    const account = String(settings.cfAccount || '').trim();
    const token = String(settings.cfToken || '').trim();
    if (!account || !token) throw new Error('未配置 Cloudflare 账号 ID 或 Token');
    const url =
      'https://api.cloudflare.com/client/v4/accounts/' +
      encodeURIComponent(account) +
      '/ai/run/@cf/meta/m2m100-1.2b';
    const res = await req(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        text,
        source_lang: 'en',
        target_lang: ISO1[target] || 'en',
      }),
    });
    if (!res.ok) throw new Error(await detailOf(res, 'Cloudflare'));
    const data = await res.json().catch(() => null);
    const out = data && data.result && data.result.translated_text;
    if (!out) throw new Error('Cloudflare 返回为空');
    return { text: out, lang: '' };
  }

  /* ---------------- Azure 认知服务翻译 ---------------- */

  async function azureTranslate(text, target, settings) {
    const key = String(settings.azureKey || '').trim();
    const region = String(settings.azureRegion || '').trim();
    if (!key) throw new Error('未配置 Azure Key');
    const url =
      'https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=' +
      encodeURIComponent(ISO1[target] || 'en');
    const headers = {
      'Content-Type': 'application/json',
      'Ocp-Apim-Subscription-Key': key,
    };
    if (region) headers['Ocp-Apim-Subscription-Region'] = region;
    const res = await req(url, { method: 'POST', headers, body: JSON.stringify([{ Text: text }]) });
    if (!res.ok) throw new Error(await detailOf(res, 'Azure'));
    const data = await res.json().catch(() => null);
    const item = Array.isArray(data) ? data[0] : null;
    const out = item && item.translations && item.translations[0] && item.translations[0].text;
    if (!out) throw new Error('Azure 返回为空');
    return { text: out, lang: (item.detectedLanguage && item.detectedLanguage.language) || '' };
  }

  /* ---------------- Google Cloud Translation（需 Key） ---------------- */

  async function googleCloudTranslate(text, target, settings) {
    const key = String(settings.gcloudKey || '').trim();
    if (!key) throw new Error('未配置 Google Cloud API Key');
    const res = await req(
      'https://translation.googleapis.com/language/translate/v2?key=' + encodeURIComponent(key),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: text, target: ISO1[target] || 'en', format: 'text' }),
      }
    );
    if (!res.ok) throw new Error(await detailOf(res, 'GoogleCloud'));
    const data = await res.json().catch(() => null);
    const t =
      data && data.data && data.data.translations && data.data.translations[0]
        ? data.data.translations[0]
        : null;
    if (!t || !t.translatedText) throw new Error('GoogleCloud 返回为空');
    // Cloud API 会把 HTML 实体编码回来
    const out = String(t.translatedText)
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
    return { text: out, lang: t.detectedSourceLanguage || '' };
  }

  /* ---------------- Gemini ---------------- */

  function transPrompt(text, target) {
    return (
      'Translate the following text into ' +
      (langName[target] || target) +
      '. Output ONLY the translation, no quotes, no explanation, keep the original line breaks:\n\n' +
      text
    );
  }

  async function geminiTranslate(text, target, settings) {
    const key = String(settings.geminiKey || '').trim();
    if (!key) throw new Error('未配置 Gemini API Key');
    const model = String(settings.geminiModel || 'gemini-2.0-flash').trim();
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) +
      ':generateContent?key=' +
      encodeURIComponent(key);
    const res = await req(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: transPrompt(text, target) }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    if (!res.ok) throw new Error(await detailOf(res, 'Gemini'));
    const data = await res.json().catch(() => null);
    const parts =
      data && data.candidates && data.candidates[0] && data.candidates[0].content
        ? data.candidates[0].content.parts
        : null;
    const out = Array.isArray(parts) ? parts.map((p) => (p && p.text) || '').join('').trim() : '';
    if (!out) throw new Error('Gemini 返回为空');
    return { text: out, lang: '' };
  }

  /* ---------------- Claude ---------------- */

  async function claudeTranslate(text, target, settings) {
    const key = String(settings.claudeKey || '').trim();
    if (!key) throw new Error('未配置 Claude API Key');
    const model = String(settings.claudeModel || 'claude-3-5-haiku-latest').trim();
    const res = await req('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        // 浏览器直连 Anthropic 必须显式允许，否则会被 CORS 拦下
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.2,
        messages: [{ role: 'user', content: transPrompt(text, target) }],
      }),
    });
    if (!res.ok) throw new Error(await detailOf(res, 'Claude'));
    const data = await res.json().catch(() => null);
    const blocks = data && data.content;
    const out = Array.isArray(blocks)
      ? blocks
          .filter((b) => b && b.type === 'text')
          .map((b) => b.text)
          .join('')
          .trim()
      : '';
    if (!out) throw new Error('Claude 返回为空');
    return { text: out, lang: '' };
  }

  /* ---------------- OpenAI 兼容预设（一份代码覆盖十几家） ---------------- */

  // 预设表在 shared/langs.js（UI 用），这里不再重复维护
  const LLM_PRESETS = (root.DXT_LLM_PRESETS || []);

  const api = {
    baidu: baiduTranslate,
    yandex: yandexTranslate,
    yandexfree: yandexFreeTranslate,
    deeplx: deeplxTranslate,
    deeplfree: deeplFreeTranslate,
    volcengine: volcengineTranslate,
    cloudflare: cloudflareTranslate,
    azure: azureTranslate,
    googlecloud: googleCloudTranslate,
    gemini: geminiTranslate,
    claude: claudeTranslate,
    LLM_PRESETS,
    md5,
    transPrompt,
    langName,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DXT_PROVIDERS_EXTRA = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
