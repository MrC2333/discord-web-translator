/* Discord 外语翻译器 — 后台 Service Worker
 *
 * 为什么放在后台：内容脚本的 fetch 会受页面 CORS / CSP 限制，
 * 而扩展 Service Worker 凭 host_permissions 可以自由请求翻译接口。
 *
 * 职责：多翻译源调度（自动回退）、请求节流、结果缓存、错误归一化。
 */
'use strict';

// 新增翻译源（百度 / Yandex / DeepLX / 火山 / Cloudflare / Azure / GoogleCloud / Gemini / Claude）
try {
  if (typeof DXT_PROVIDERS_EXTRA === 'undefined' && typeof importScripts === 'function') {
    importScripts('/background/providers-extra.js');
  }
} catch {
  /* 单元测试环境没有 importScripts，由测试自己注入 */
}

// 设置默认值来自 shared/settings.js（全项目唯一来源）
// Service Worker 里用 importScripts 加载；单元测试会注入同名的桩函数
try {
  if (typeof DXT_DEFAULTS === 'undefined' && typeof importScripts === 'function') {
    importScripts('/shared/settings.js');
  }
} catch {
  /* 单元测试环境没有 importScripts，忽略 */
}
const DEFAULTS = globalThis.DXT_DEFAULTS;

const LANG_NAMES = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  ru: 'Русский',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
  'pt-BR': 'Português (Brasil)',
  it: 'Italiano',
  ar: 'العربية',
  tr: 'Türkçe',
  th: 'ไทย',
  vi: 'Tiếng Việt',
  id: 'Bahasa Indonesia',
  hi: 'हिन्दी',
  pl: 'Polski',
  nl: 'Nederlands',
  uk: 'Українська',
};

// 各翻译源对目标语言代码的要求不同
const TARGET_MAP = {
  bing: { 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant', 'pt-BR': 'pt' },
  google: {},
  mymemory: {},
  llm: {},
};

// 令牌桶限速：允许少量突发（cap），整体按 interval 补充令牌。
// 串行排队会让并发失效，这里改成「突发 2 个 + 每 160ms 补 1 个」。
const LIMITER = {
  google: { cap: 2, interval: 160 },
  // 腾讯对短时间高频请求比较敏感：降低突发、放慢补充，减少被限流/系统繁忙
  tencent: { cap: 1, interval: 280 },
  bing: { cap: 2, interval: 180 },
  // MyMemory 对每分钟请求数很敏感：放慢到 1.5 秒一次，避免批量翻译时自己打出 429
  mymemory: { cap: 1, interval: 1500 },
};

const buckets = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function bucketOf(provider) {
  if (!buckets[provider]) {
    const cfg = LIMITER[provider] || { cap: 1, interval: 300 };
    buckets[provider] = { tokens: cfg.cap, cap: cfg.cap, interval: cfg.interval, last: Date.now() };
  }
  return buckets[provider];
}

function acquireToken(bucket) {
  return new Promise((resolve) => {
    const tick = () => {
      const now = Date.now();
      const add = Math.floor((now - bucket.last) / bucket.interval);
      if (add > 0) {
        bucket.tokens = Math.min(bucket.cap, bucket.tokens + add);
        bucket.last += add * bucket.interval;
      }
      if (bucket.tokens > 0) {
        bucket.tokens -= 1;
        resolve();
        return;
      }
      setTimeout(tick, Math.max(20, bucket.interval - (now - bucket.last)));
    };
    tick();
  });
}

/** 取到令牌后再执行请求（并发由调用方控制，这里只做整体限速） */
function limited(provider, task) {
  return acquireToken(bucketOf(provider)).then(task);
}

async function fetchWithTimeout(url, options = {}, ms = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* 翻译源熔断：连续失败 2 次的源在冷却期内被跳过，                      */
/* 避免「自动」模式下每条消息都先等一个不可用的接口超时。               */
/* 注意：语种不支持属于单条消息的问题，不参与熔断，否则一条俄语消息就   */
/* 会把腾讯整源熔断，导致后面所有语言都翻译不了。                       */
/* ------------------------------------------------------------------ */

const health = {};
const FAIL_SKIP_AFTER = 2; // 连续失败次数达到后熔断
const COOLDOWN = {
  network: 600e3, // 网络/接口故障：10 分钟（被墙的源不必频繁重试）
  rate: 120e3, // 限流：2 分钟（429 通常是分钟级窗口）
  quota: 900e3, // 免费额度用尽：15 分钟
  auth: 600e3, // Key/鉴权问题：10 分钟
  unsupported: 0, // 语种不支持：不熔断
};

// 探测节流：全部熔断时，每 10 秒给一个源一次「恢复探测」，避免唯一可用源被长期锁死
const PROBE_INTERVAL_MS = 10000;
let lastProbeAt = 0;

function classifyError(err) {
  const msg = String((err && err.message) || err || '');
  if (/engine is not found|not supported|unsupported|不支持|invalid language|no such language/i.test(msg)) {
    return 'unsupported';
  }
  if (/429|rate limit|too many|too frequent|频繁|限流/i.test(msg)) return 'rate';
  if (/额度|quota|每日/i.test(msg)) return 'quota';
  if (/401|403|unauthorized|鉴权|api key/i.test(msg)) return 'auth';
  return 'network';
}

function healthOf(provider) {
  if (!health[provider]) {
    health[provider] = { fails: 0, skipUntil: 0, lastError: '', lastClass: '', lastFailAt: 0 };
  }
  return health[provider];
}

function providerHealthy(provider) {
  return healthOf(provider).skipUntil <= Date.now();
}

function markProviderFailure(provider, err) {
  const h = healthOf(provider);
  h.lastError = String((err && err.message) || err);
  h.lastClass = classifyError(err);
  if (h.lastClass === 'unsupported') return; // 只影响这一条消息，不熔断整个源
  h.fails += 1;
  h.lastFailAt = Date.now();
  if (h.fails >= FAIL_SKIP_AFTER) {
    h.skipUntil = Date.now() + (COOLDOWN[h.lastClass] || COOLDOWN.network);
  }
}

function markProviderSuccess(provider) {
  const h = healthOf(provider);
  h.fails = 0;
  h.skipUntil = 0;
  h.lastError = '';
  h.lastClass = '';
}

function resetHealth() {
  for (const k of Object.keys(health)) delete health[k];
  lastProbeAt = 0;
}

/* ------------------------------------------------------------------ */
/* 缓存：chrome.storage.local，30 天过期，最多 1200 条                  */
/* ------------------------------------------------------------------ */

// 单条文本上限：再长就按句子切块（splitText）翻译，不再直接丢弃
const MAX_TEXT_LEN = 8000;

const CACHE_KEY = 'dxt_cache_v1';
const CACHE_MAX = 1200;
const CACHE_TTL = 30 * 864e5;
let cache = null;
let saveTimer = null;

async function loadCache() {
  if (cache) return cache;
  try {
    const r = await chrome.storage.local.get(CACHE_KEY);
    cache = r[CACHE_KEY] || {};
  } catch {
    cache = {};
  }
  const now = Date.now();
  for (const k of Object.keys(cache)) {
    if (!cache[k] || now - (cache[k].at || 0) > CACHE_TTL) delete cache[k];
  }
  return cache;
}

function scheduleCacheSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const keys = Object.keys(cache);
    if (keys.length > CACHE_MAX) {
      keys.sort((a, b) => (cache[a].at || 0) - (cache[b].at || 0));
      for (const k of keys.slice(0, keys.length - CACHE_MAX)) delete cache[k];
    }
    try {
      chrome.storage.local.set({ [CACHE_KEY]: cache });
    } catch {
      /* ignore */
    }
  }, 1000);
}

function hashText(t) {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** 缓存键：同一句话的译文与「用哪个源翻的」无关，所以不带 provider。
 *  这样切换翻译源后，之前翻过的句子仍能直接命中缓存。 */
function cacheKeyFor(target, text) {
  return hashText(`${target}|${text}`);
}

/* ------------------------------------------------------------------ */
/* 文本切分（Google 单请求 URL/表单不宜过长）                           */
/* ------------------------------------------------------------------ */

function splitText(text, max = 1500) {
  if (text.length <= max) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = Math.max(rest.lastIndexOf('. ', max), rest.lastIndexOf('。', max));
    if (cut < max * 0.5) cut = max;
    chunks.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function guessSourceLang(text) {
  const c = { cjk: 0, kana: 0, hangul: 0, cyrillic: 0, arabic: 0, thai: 0, latin: 0 };
  for (const ch of text) {
    const n = ch.codePointAt(0);
    if ((n >= 0x4e00 && n <= 0x9fff) || (n >= 0x3400 && n <= 0x4dbf)) c.cjk++;
    else if (n >= 0x3040 && n <= 0x30ff) c.kana++;
    else if (n >= 0xac00 && n <= 0xd7af) c.hangul++;
    else if (n >= 0x0400 && n <= 0x04ff) c.cyrillic++;
    else if (n >= 0x0600 && n <= 0x06ff) c.arabic++;
    else if (n >= 0x0e00 && n <= 0x0e7f) c.thai++;
    else if (/[A-Za-z\u00c0-\u024f]/.test(ch)) c.latin++;
  }
  if (c.kana > 0) return 'ja';
  if (c.hangul > 0) return 'ko';
  if (c.cjk > 0) return 'zh-CN';
  if (c.cyrillic > 0) return 'ru';
  if (c.arabic > 0) return 'ar';
  if (c.thai > 0) return 'th';
  return 'en';
}

/* ------------------------------------------------------------------ */
/* 翻译源：Google（gtx 免费接口）                                       */
/* ------------------------------------------------------------------ */

/* Google 的 tk 令牌算法（经典 TKK 方案，参考 Stichoza/google-translate-php） */
function googleRl(a, b) {
  for (let c = 0; c < b.length - 2; c += 3) {
    let d = b.charCodeAt(c + 2);
    d = d >= 97 ? d - 87 : d - 48;
    d = b[c + 1] === '+' ? a >>> d : a << d;
    a = b[c] === '+' ? (a + d) & 0xffffffff : a ^ d;
  }
  return a;
}

function googleTk(text) {
  const tkk = [406398, 2087938574];
  const d = [];
  let e = 0;
  for (let f = 0; f < text.length; f++) {
    let g = text.charCodeAt(f);
    if (g < 128) {
      d[e++] = g;
    } else {
      if (g < 2048) {
        d[e++] = (g >> 6) | 192;
      } else {
        if (
          (g & 0xfc00) === 0xd800 &&
          f + 1 < text.length &&
          (text.charCodeAt(f + 1) & 0xfc00) === 0xdc00
        ) {
          g = 0x10000 + ((g & 0x3ff) << 10) + (text.charCodeAt(++f) & 0x3ff);
          d[e++] = (g >> 18) | 240;
          d[e++] = ((g >> 12) & 63) | 128;
        } else {
          d[e++] = (g >> 12) | 224;
        }
        d[e++] = ((g >> 6) & 63) | 128;
      }
      d[e++] = (g & 63) | 128;
    }
  }
  let a = tkk[0];
  for (const v of d) {
    a += v;
    a = googleRl(a, '+-a^+6');
  }
  a = googleRl(a, '+-3^+b+-f');
  a ^= tkk[1];
  if (a < 0) a = (a & 0x7fffffff) + 0x80000000;
  a = a % 1000000;
  return a + '.' + (a ^ tkk[0]);
}

async function googleRequest(base, chunk, tl, useTk) {
  const url = useTk
    ? base +
      '/translate_a/single?client=webapp&hl=en&dt=t&sl=auto&tl=' +
      encodeURIComponent(tl) +
      '&ie=UTF-8&oe=UTF-8&tk=' +
      encodeURIComponent(googleTk(chunk))
    : base + '/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(tl) + '&dt=t&dj=1';
  const res = await limited('google', () =>
    fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: 'q=' + encodeURIComponent(chunk),
      },
      5000
    )
  );
  if (res.status === 429 || res.status >= 500) {
    const err = new Error('Google HTTP ' + res.status);
    err.retryable = true;
    throw err;
  }
  if (!res.ok) throw new Error('Google HTTP ' + res.status);
  const raw = await res.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Google 返回格式异常（可能被限流，请换翻译源）');
  }
  const t = Array.isArray(data)
    ? (data[0] || []).map((s) => (s && s[0]) || '').join('')
    : (data.sentences || []).map((s) => s.trans || '').join('');
  if (!t) throw new Error('Google 返回为空');
  return { text: t, lang: (Array.isArray(data) ? data[2] : data.src) || '' };
}

async function googleTranslate(text, target, settings) {
  const tl = target;
  const mirror =
    settings && typeof settings.googleUrl === 'string'
      ? settings.googleUrl.trim().replace(/\/+$/, '')
      : '';
  const base = mirror || 'https://translate.googleapis.com';
  const parts = [];
  let lang = '';
  for (const chunk of splitText(text, 1500)) {
    let lastErr = null;
    let ok = false;
    // 先带 tk（client=webapp），失败再回退到老的 gtx 方式
    for (const useTk of [true, false]) {
      try {
        const r = await googleRequest(base, chunk, tl, useTk);
        parts.push(r.text);
        lang = lang || r.lang;
        ok = true;
        break;
      } catch (e) {
        lastErr = e;
        // 网络层失败（被墙/DNS/TLS）换参数也没用，直接失败，避免多等一轮
        const netErr =
          (e && e.name === 'AbortError') || /Failed to fetch|NetworkError|Load failed/i.test(String((e && e.message) || ''));
        if (netErr) break;
      }
    }
    if (!ok) throw lastErr || new Error('Google 翻译失败');
  }
  return { text: parts.join('\n'), lang };
}

/* ------------------------------------------------------------------ */
/* 翻译源：Bing（网页版 translator 免费接口；cn.bing.com 国内可用）      */
/* ------------------------------------------------------------------ */

let bingSession = { host: '', ig: '', iid: '', key: '', token: '', exp: 0 };

const BING_HOSTS = ['https://cn.bing.com', 'https://www.bing.com'];
let bingHostIdx = 0;

function parseBingPage(html) {
  const ig = (html.match(/IG:"([0-9A-F]+)"/i) || [])[1];
  const iid = (html.match(/data-iid="([^"]+)"/) || [])[1];
  const helper = (html.match(/params_AbusePreventionHelper\s*=\s*\[([^\]]+)\]/) || [])[1] || '';
  const parts = helper.split(',').map((x) => x.trim().replace(/^"|"$/g, ''));
  if (!ig || !iid || !parts[0] || !parts[1]) return null;
  return { ig, iid, key: parts[0], token: parts[1] };
}

async function bingGetSession(force = false) {
  if (!force && bingSession.token && Date.now() < bingSession.exp) return bingSession;
  let lastErr = null;
  for (let i = 0; i < BING_HOSTS.length; i++) {
    const host = BING_HOSTS[(bingHostIdx + i) % BING_HOSTS.length];
    try {
      const res = await limited('bing', () =>
        fetchWithTimeout(
          host + '/translator',
          {
            headers: { Accept: 'text/html', 'Accept-Language': 'zh-CN,zh;q=0.9' },
            credentials: 'include',
          },
          8000
        )
      );
      if (!res.ok) throw new Error('Bing 页面 HTTP ' + res.status);
      const html = await res.text();
      const sess = parseBingPage(html);
      if (!sess) throw new Error('Bing 页面缺少翻译参数');
      let servedHost = host;
      try {
        const u = new URL(res.url);
        if (u.origin) servedHost = u.origin;
      } catch {
        /* 保留原 host */
      }
      bingHostIdx = (bingHostIdx + i) % BING_HOSTS.length;
      bingSession = { host: servedHost, ...sess, exp: Date.now() + 30 * 60000 };
      return bingSession;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Bing 页面不可用');
}

async function bingTranslate(text, target) {
  const tl = (TARGET_MAP.bing && TARGET_MAP.bing[target]) || target;
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const sess = await bingGetSession(attempt > 0);
      const body = new URLSearchParams({
        fromLang: 'auto-detect',
        text,
        to: tl,
        token: sess.token,
        key: sess.key,
      }).toString();
      const res = await limited('bing', () =>
        fetchWithTimeout(
          sess.host + '/ttranslatev3?isVertical=1&&IG=' + sess.ig + '&IID=' + encodeURIComponent(sess.iid),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            credentials: 'include',
            body,
          },
          8000
        )
      );
      if (res.status === 401 || res.status === 403) {
        bingSession.exp = 0;
        bingHostIdx = (bingHostIdx + 1) % BING_HOSTS.length;
        const err = new Error('Bing HTTP ' + res.status);
        err.retryable = true;
        throw err;
      }
      if (res.status === 429 || res.status >= 500) {
        const err = new Error('Bing HTTP ' + res.status);
        err.retryable = true;
        throw err;
      }
      if (!res.ok) throw new Error('Bing HTTP ' + res.status);
      const raw = await res.text();
      if (!raw.trim()) {
        bingSession.exp = 0;
        bingHostIdx = (bingHostIdx + 1) % BING_HOSTS.length;
        const err = new Error('Bing 返回为空');
        err.retryable = true;
        throw err;
      }
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        bingSession.exp = 0;
        throw new Error('Bing 返回格式异常');
      }
      const item = Array.isArray(data) ? data[0] : null;
      const translation = item && item.translations && item.translations[0];
      if (!translation || !translation.text) throw new Error('Bing 返回为空');
      return { text: translation.text, lang: (item.detectedLanguage || {}).language || '' };
    } catch (e) {
      lastErr = e;
      if (e && e.name === 'AbortError') break;
      if (!e.retryable || attempt === 2) break;
      await sleep(400);
    }
  }
  throw lastErr;
}

/* 翻译源：腾讯翻译君（网页版接口，国内可直连、免 Key）                  */
/* ------------------------------------------------------------------ */

const TENCENT_LANG = {
  'zh-CN': 'zh',
  'zh-TW': 'zh-TW',
  'pt-BR': 'pt',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  fr: 'fr',
  de: 'de',
  es: 'es',
  it: 'it',
  ru: 'ru',
  ar: 'ar',
  tr: 'tr',
  th: 'th',
  vi: 'vi',
  id: 'id',
  hi: 'hi',
  pl: 'pl',
  nl: 'nl',
  uk: 'uk',
};

async function tencentTranslate(text, target) {
  const tl = TENCENT_LANG[target] || target;
  const chunks = splitText(text, 1800);
  const parts = [];
  let lang = '';
  for (const chunk of chunks) {
    const body = JSON.stringify({
      header: { fn: 'auto_translation', client_key: 'browser-chrome-110.0.0-Mac OS' },
      type: 'text',
      model_category: 'normal',
      source: { lang: 'auto', text_list: [chunk] },
      target: { lang: tl },
    });
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await limited('tencent', () =>
          fetchWithTimeout(
            'https://transmart.qq.com/api/imt',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body,
            },
            6000
          )
        );
        if (res.status === 429 || res.status >= 500) {
          const err = new Error('腾讯翻译 HTTP ' + res.status);
          err.retryable = true;
          throw err;
        }
        if (!res.ok) throw new Error('腾讯翻译 HTTP ' + res.status);
        const data = await res.json();
        if (!data || !data.header || data.header.ret_code !== 'succ') {
          const msg = (data && data.message) || '未知错误';
          const err = new Error('腾讯翻译失败：' + msg);
          // 系统繁忙/请求频繁这类是可恢复的，值得重试一次
          err.retryable = /繁忙|频繁|稍后|重试|busy|retry|timeout/i.test(msg);
          throw err;
        }
        const t = (data.auto_translation || [])[0];
        if (typeof t !== 'string' || !t.trim()) throw new Error('腾讯翻译返回为空');
        parts.push(t);
        lang = lang || data.src_lang || '';
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        // 超时通常是网络/出口问题，立刻换下一个源比再等一次更划算
        if (e && e.name === 'AbortError') throw e;
        if (!e.retryable || attempt === 1) break;
        await sleep(700);
      }
    }
    if (lastErr) throw lastErr;
  }
  return { text: parts.join('\n'), lang };
}

/* ------------------------------------------------------------------ */
/* 翻译源：MyMemory（免费，限每日额度）                                 */
/* ------------------------------------------------------------------ */

async function myMemoryTranslate(text, target) {
  const src = guessSourceLang(text);
  const q = encodeURIComponent(text.slice(0, 1900));
  const langpair = `${src}|${target}`;
  const res = await limited('mymemory', () =>
    fetchWithTimeout(
      'https://api.mymemory.translated.net/get?q=' + q + '&langpair=' + encodeURIComponent(langpair),
      {},
      8000
    )
  );
  if (!res.ok) throw new Error('MyMemory HTTP ' + res.status);
  const data = await res.json();
  const t = data && data.responseData && data.responseData.translatedText;
  if (typeof t !== 'string' || !t.trim()) throw new Error('MyMemory 返回为空');
  if (/MYMEMORY WARNING/i.test(t)) throw new Error('MyMemory 今日免费额度已用完');
  return { text: t, lang: src };
}

/* ------------------------------------------------------------------ */
/* 翻译源：OpenAI 兼容大模型（DeepSeek / OpenAI / 自建）                */
/* ------------------------------------------------------------------ */

async function llmTranslate(text, target, settings) {
  const base = (settings.llmBase || DEFAULTS.llmBase).replace(/\/+$/, '');
  const key = (settings.llmKey || '').trim();
  if (!key) throw new Error('未配置大模型 API Key（请在扩展设置中填写）');
  const model = (settings.llmModel || DEFAULTS.llmModel).trim();
  const body = {
    model,
    temperature: 0,
    stream: false,
    messages: [
      {
        role: 'system',
        content:
          '你是一个聊天软件里的翻译引擎。把用户给出的消息翻译成' +
          (LANG_NAMES[target] || target) +
          '。\n要求：\n' +
          '- 这是即时聊天，译文要口语化、自然，不要书面语或公文腔\n' +
          '- 保留 @提及、#频道、链接、代码、emoji 与换行\n' +
          '- 游戏名、人名、产品名、缩写等专有名词保留原文，不要硬翻\n' +
          '- 不要解释、不要加引号，只输出译文\n' +
          '- 如果原文已经是目标语言，原样返回',
      },
      { role: 'user', content: text },
    ],
  };
  const res = await fetchWithTimeout(base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 160);
    throw new Error('大模型 HTTP ' + res.status + (detail ? '：' + detail : ''));
  }
  const data = await res.json();
  const out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!out || !String(out).trim()) throw new Error('大模型返回为空');
  return { text: String(out).trim(), lang: '' };
}

/* ------------------------------------------------------------------ */
/* 翻译源：腾讯混元（OpenAI 兼容接口，一个 API Key 即可）                */
/* ------------------------------------------------------------------ */

const HUNYUAN_BASE = 'https://api.hunyuan.cloud.tencent.com/v1';

async function hunyuanTranslate(text, target, settings) {
  const key = String((settings && settings.hunyuanKey) || '').trim();
  if (!key) throw new Error('未配置腾讯混元 API Key（请在扩展设置中填写）');
  return llmTranslate(text, target, {
    ...settings,
    llmBase: HUNYUAN_BASE,
    llmKey: key,
    llmModel: String((settings && settings.hunyuanModel) || '').trim() || 'hunyuan-lite',
  });
}

/* ------------------------------------------------------------------ */
/* 翻译源：DeepL（官方 API，免费 Key 每月 50 万字符）                  */
/* ------------------------------------------------------------------ */

const DEEPL_TARGET = {
  'zh-CN': 'ZH',
  'zh-TW': 'ZH-HANT',
  en: 'EN',
  ja: 'JA',
  ko: 'KO',
  fr: 'FR',
  de: 'DE',
  es: 'ES',
  it: 'IT',
  'pt-BR': 'PT-BR',
  ru: 'RU',
  nl: 'NL',
  pl: 'PL',
  uk: 'UK',
  tr: 'TR',
  id: 'ID',
  ar: 'AR',
};

async function deeplTranslate(text, target, settings) {
  const key = (settings.deeplKey || '').trim();
  if (!key) throw new Error('未配置 DeepL API Key');
  const base = /:fx$/.test(key) ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const body = new URLSearchParams({ text, target_lang: DEEPL_TARGET[target] || target.toUpperCase() });
  const res = await fetchWithTimeout(base + '/v2/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'DeepL-Auth-Key ' + key },
    body: body.toString(),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 120);
    throw new Error('DeepL HTTP ' + res.status + (detail ? '：' + detail : ''));
  }
  const data = await res.json();
  const item = data && data.translations && data.translations[0];
  if (!item || !item.text) throw new Error('DeepL 返回为空');
  return { text: item.text, lang: item.detected_source_language || '' };
}

/* ------------------------------------------------------------------ */
/* 翻译源：有道智云（官方 API，免费额度，国内可直连）                   */
/* ------------------------------------------------------------------ */

const YOUDAO_TARGET = {
  'zh-CN': 'zh-CHS',
  'zh-TW': 'zh-CHT',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  fr: 'fr',
  de: 'de',
  es: 'es',
  it: 'it',
  'pt-BR': 'pt',
  ru: 'ru',
  ar: 'ar',
  tr: 'tr',
  th: 'th',
  vi: 'vi',
  id: 'id',
  hi: 'hi',
  pl: 'pl',
  nl: 'nl',
  uk: 'uk',
};

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function youdaoTranslate(text, target, settings) {
  const appKey = (settings.youdaoAppKey || '').trim();
  const appSecret = (settings.youdaoAppSecret || '').trim();
  if (!appKey || !appSecret) throw new Error('未配置有道 appKey/appSecret');
  const salt = String(Date.now());
  const curtime = String(Math.floor(Date.now() / 1000));
  const input = text.length <= 20 ? text : text.slice(0, 10) + text.length + text.slice(-10);
  const sign = await sha256Hex(appKey + input + salt + curtime + appSecret);
  const body = new URLSearchParams({
    q: text,
    from: 'auto',
    to: YOUDAO_TARGET[target] || 'zh-CHS',
    appKey,
    salt,
    sign,
    signType: 'v3',
    curtime,
  });
  const res = await fetchWithTimeout('https://openapi.youdao.com/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error('有道 HTTP ' + res.status);
  const data = await res.json();
  if (data.errorCode && data.errorCode !== '0') throw new Error('有道翻译失败：' + data.errorCode);
  const t = data.translation && data.translation[0];
  if (!t) throw new Error('有道返回为空');
  return { text: t, lang: data.l || '' };
}

/* ------------------------------------------------------------------ */
/* 翻译源：LibreTranslate（自建 / 私有实例）                            */
/* ------------------------------------------------------------------ */

async function libreTranslate(text, target, settings) {
  const base = (settings.libreUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('未配置 LibreTranslate 地址');
  const body = {
    q: text,
    source: 'auto',
    target: target === 'zh-TW' ? 'zt' : target.split('-')[0],
    format: 'text',
  };
  if (settings.libreKey && settings.libreKey.trim()) body.api_key = settings.libreKey.trim();
  const res = await fetchWithTimeout(base + '/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 120);
    throw new Error('LibreTranslate HTTP ' + res.status + (detail ? '：' + detail : ''));
  }
  const data = await res.json();
  if (!data || !data.translatedText) throw new Error('LibreTranslate 返回为空');
  return { text: data.translatedText, lang: (data.detectedLanguage && data.detectedLanguage.language) || '' };
}

/* ------------------------------------------------------------------ */
/* 调度                                                               */
/* ------------------------------------------------------------------ */

// 各免费源支持的目标语言（腾讯对俄语等返回 engine not found，提前排除避免白试）
// 新增源能覆盖的语种（没列的按「全支持」处理）
const ALL_LANGS = new Set([
  'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'ru', 'fr', 'de', 'es', 'pt-BR',
  'it', 'ar', 'th', 'vi', 'id', 'hi', 'tr', 'nl', 'pl', 'uk',
]);

const PROVIDER_TARGETS = {
  // 百度网页接口覆盖较全，但不支持部分小语种
  baidu: new Set([
    'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'ru', 'fr', 'de', 'es', 'pt-BR',
    'it', 'ar', 'th', 'vi', 'id', 'hi', 'tr', 'nl', 'pl', 'uk',
  ]),
  yandex: ALL_LANGS,
  yandexfree: ALL_LANGS,
  deeplx: new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'pt-BR', 'ru', 'nl', 'pl', 'uk', 'tr', 'id', 'ar']),
  deeplfree: new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'pt-BR', 'ru', 'nl', 'pl', 'uk', 'tr', 'id', 'ar']),
  volcengine: ALL_LANGS,
  cloudflare: ALL_LANGS,
  azure: ALL_LANGS,
  googlecloud: ALL_LANGS,
  gemini: ALL_LANGS,
  claude: ALL_LANGS,
  tencent: new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'pt-BR']),
  deepl: new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'pt-BR', 'ru', 'nl', 'pl', 'uk', 'tr', 'id', 'ar']),
  youdao: new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'pt-BR', 'ru', 'ar', 'tr', 'th', 'vi', 'id', 'hi', 'pl', 'nl', 'uk']),
};

const PROVIDERS_EXTRA =
  (typeof DXT_PROVIDERS_EXTRA !== 'undefined' && DXT_PROVIDERS_EXTRA) || null;

const PROVIDER_LABELS = {
  google: 'Google 翻译',
  tencent: '腾讯翻译君',
  bing: 'Bing 翻译',
  mymemory: 'MyMemory',
  deepl: 'DeepL',
  youdao: '有道智云',
  libre: 'LibreTranslate',
  hunyuan: '腾讯混元',
  llm: '大模型',
  // —— 以下为新增源（形状移植自 kiss-translator）——
  baidu: '百度翻译',
  yandex: 'Yandex（需 Key）',
  yandexfree: 'Yandex 免费接口',
  deeplx: 'DeepLX（自建）',
  deeplfree: 'DeepL 免费端点',
  volcengine: '火山引擎',
  cloudflare: 'Cloudflare AI',
  azure: 'Azure 翻译',
  googlecloud: 'Google Cloud 翻译',
  gemini: 'Gemini',
  claude: 'Claude',
};

function providerSupports(provider, target) {
  const set = PROVIDER_TARGETS[provider];
  return !set || set.has(target);
}

async function runProvider(provider, text, target, settings) {
  switch (provider) {
    case 'google':
      return await googleTranslate(text, target, settings);
    case 'tencent':
      return await tencentTranslate(text, target);
    case 'bing':
      return await bingTranslate(text, target);
    case 'mymemory':
      return await myMemoryTranslate(text, target);
    case 'deepl':
      return await deeplTranslate(text, target, settings);
    case 'youdao':
      return await youdaoTranslate(text, target, settings);
    case 'libre':
      return await libreTranslate(text, target, settings);
    case 'llm':
      return await llmTranslate(text, target, settings);
    case 'hunyuan':
      return await hunyuanTranslate(text, target, settings);
    default:
      // 新增源统一走 providers-extra.js 里的实现
      if (PROVIDERS_EXTRA && typeof PROVIDERS_EXTRA[provider] === 'function') {
        return await PROVIDERS_EXTRA[provider](text, target, settings);
      }
      throw new Error('未知翻译源：' + provider);
  }
}

/**
 * 计算本次要依次尝试的翻译源顺序（含熔断跳过与探测逻辑）。
 * translateText / translateTextBatch 共用，保证单条与批量的行为一致。
 */
function planProviders(target, provider, settings) {
  let all;
  if (provider === 'auto') {
    all = ['google', 'tencent', 'bing', 'mymemory'].filter((p) => providerSupports(p, target));
    // 已配置的付费/自建源也加入自动切换（顺序在免费源之后）
    if (settings && settings.deeplKey && settings.deeplKey.trim() && providerSupports('deepl', target)) {
      all.push('deepl');
    }
    if (settings && settings.youdaoAppKey && settings.youdaoAppSecret && providerSupports('youdao', target)) {
      all.push('youdao');
    }
    if (settings && settings.libreUrl && settings.libreUrl.trim()) {
      all.push('libre');
    }
    if (settings && settings.llmKey && settings.llmKey.trim()) all.push('llm');
    if (settings && settings.hunyuanKey && settings.hunyuanKey.trim()) all.push('hunyuan');
    // 新增源：只有「用户明确配好了凭据」的才加入自动轮换。
    // 免 Key 的百度 / Yandex / 火山 / DeepL 免费端点**不**自动参与：
    // 它们是非官方接口，可能被墙或不稳定，让自动模式默认去试只会拖慢每条消息。
    const extraReady = [
      ['deeplx', !!(settings && String(settings.deeplxUrl || '').trim())],
      ['yandex', !!(settings && settings.yandexKey && String(settings.yandexKey).trim())],
      ['azure', !!(settings && settings.azureKey && String(settings.azureKey).trim())],
      ['cloudflare', !!(settings && settings.cfAccount && settings.cfToken)],
      ['googlecloud', !!(settings && settings.gcloudKey && String(settings.gcloudKey).trim())],
      ['gemini', !!(settings && settings.geminiKey && String(settings.geminiKey).trim())],
      ['claude', !!(settings && settings.claudeKey && String(settings.claudeKey).trim())],
    ];
    for (const [id, ready] of extraReady) {
      if (ready && providerSupports(id, target)) all.push(id);
    }
    if (!all.length) throw new Error('该语言暂无可用翻译源，请改用 Google 或大模型');
  } else {
    if (!providerSupports(provider, target)) {
      throw new Error((PROVIDER_LABELS[provider] || provider) + '不支持该语种，请改用 Google 或大模型');
    }
    all = [provider];
  }

  let list = all;
  if (provider === 'auto') {
    const healthy = all.filter(providerHealthy);
    const unhealthy = all.filter((p) => !providerHealthy(p));
    const probeDue = Date.now() - lastProbeAt > PROBE_INTERVAL_MS;
    list = healthy.slice();

    if (unhealthy.length) {
      // 按冷却结束时间排序，最早恢复的优先探测；
      // 时间相同时（同一毫秒被熔断）用失败次数兜底，避免探测总停在同一个源上
      unhealthy.sort(
        (a, b) =>
          healthOf(a).skipUntil - healthOf(b).skipUntil || healthOf(a).fails - healthOf(b).fails
      );
      if (!list.length) {
        // 全部熔断：每次只探测一个（轮流），既给恢复机会，又不至于每条消息全量重试
        list = [unhealthy[0]];
        lastProbeAt = Date.now();
      } else if (list.length <= 1) {
        // 只剩 0~1 个「看起来健康」的源时，额外带上一个熔断源一起试，
        // 否则唯一能用的源一旦被熔断，翻译就会长时间卡住
        list.push(unhealthy[0]);
        lastProbeAt = Date.now();
      } else if (probeDue) {
        // 还有多个健康源时，每 10 秒额外探测一个熔断源
        list.push(unhealthy[0]);
        lastProbeAt = Date.now();
      }
    } else if (!list.length) {
      list = all.slice();
    }
  }
  return list;
}

async function translateText(text, target, provider, settings) {
  const list = planProviders(target, provider, settings);
  const errors = [];
  let echoed = null;
  for (const p of list) {
    try {
      const r = await runProvider(p, text, target, settings);
      markProviderSuccess(p);
      // 一些源对俚语/缩写会原样返回（如 thank u → thank u）：
      // 一般继续试下一个源；但极短的消息（ok / gg / lol / +1）换源结果也一样，
      // 直接接受，省掉 1~3 次白跑请求。
      if (sameText(r.text, text)) {
        if (text.replace(/\s+/g, '').length <= 3) return { ...r, provider: p };
        if (!echoed) echoed = { ...r, provider: p };
        continue;
      }
      return { ...r, provider: p };
    } catch (e) {
      markProviderFailure(p, e);
      errors.push(p + ': ' + ((e && e.message) || e));
    }
  }
  if (echoed) return echoed;
  const hint =
    provider === 'auto' && !providerSupports('tencent', target)
      ? '（该语种免费源有限，建议在设置中启用大模型翻译）'
      : provider === 'auto'
        ? '（当前免费源均不可用：可在设置中填写 DeepSeek 等大模型 Key，或在设置里切换翻译源）'
        : '';
  throw new Error((errors.join('；') || '翻译失败') + hint);
}

function sameText(a, b) {
  const n = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return n(a) === n(b);
}

/* ------------------------------------------------------------------ */
/* 批量翻译：把一屏的多条消息合并成 1~2 个 HTTP 请求                     */
/*                                                                     */
/* 为什么要批量：聊天一屏常有 15~25 条消息，逐条请求要跑好几轮 RTT。    */
/* 合并后请求数从 O(条数) 降到 O(1)，免费额度消耗也同步下降。           */
/* 不同源的能力不一样，所以分三条路：                                   */
/*   1. 原生批量：腾讯（text_list 数组）、DeepL（多个 text 参数）        */
/*   2. 大模型：一次问一批，返回 JSON 数组，还能顺带拿到上下文           */
/*   3. 标记拼接：其余源用 [[1]] [[2]] 标记拼成一段，返回后按标记切分    */
/* 任何一条路失败（数量对不上/切不开），调用方会退回逐条请求，结果不变。 */
/* ------------------------------------------------------------------ */

// 一批里文本总长度上限（避免单次请求体过大被拒）
const BATCH_TOTAL_CHARS = 3000;
// 标记拼接用；翻译器一般会保留方括号数字
const BATCH_MARK_RE = /\[\[\s*(\d+)\s*\]\]/g;

function joinWithMarkers(texts) {
  return texts.map((t, i) => `[[${i + 1}]] ${t}`).join('\n');
}

/** 按 [[n]] 标记切分，数量或序号对不上就返回 null（调用方回退逐条） */
function splitByMarkers(out, count) {
  const s = String(out || '');
  const marks = [];
  BATCH_MARK_RE.lastIndex = 0;
  let m;
  while ((m = BATCH_MARK_RE.exec(s))) {
    marks.push({ idx: Number(m[1]) - 1, start: m.index, end: BATCH_MARK_RE.lastIndex });
  }
  if (marks.length !== count) return null;
  const parts = new Array(count);
  for (let i = 0; i < marks.length; i++) {
    const segEnd = i + 1 < marks.length ? marks[i + 1].start : s.length;
    const text = s.slice(marks[i].end, segEnd).trim();
    const idx = marks[i].idx;
    if (idx < 0 || idx >= count || parts[idx] !== undefined || !text) return null;
    parts[idx] = text;
  }
  return parts;
}

/** 按总长度把索引切成若干组，避免一次请求太大 */
function chunkIndexes(texts, maxTotal) {
  const out = [];
  let cur = [];
  let len = 0;
  for (let i = 0; i < texts.length; i++) {
    const l = String(texts[i] || '').length + 12;
    if (cur.length && len + l > maxTotal) {
      out.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(i);
    len += l;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** 腾讯：text_list 原生支持多条，一次请求返回 auto_translation 数组 */
async function tencentTranslateBatch(texts, target) {
  const tl = TENCENT_LANG[target] || target;
  const body = JSON.stringify({
    header: { fn: 'auto_translation', client_key: 'browser-chrome-110.0.0-Mac OS' },
    type: 'text',
    model_category: 'normal',
    source: { lang: 'auto', text_list: texts },
    target: { lang: tl },
  });
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await limited('tencent', () =>
        fetchWithTimeout(
          'https://transmart.qq.com/api/imt',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
          12000
        )
      );
      if (res.status === 429 || res.status >= 500) {
        const err = new Error('腾讯翻译 HTTP ' + res.status);
        err.retryable = true;
        throw err;
      }
      if (!res.ok) throw new Error('腾讯翻译 HTTP ' + res.status);
      const data = await res.json();
      if (!data || !data.header || data.header.ret_code !== 'succ') {
        const msg = (data && data.message) || '未知错误';
        const err = new Error('腾讯翻译失败：' + msg);
        err.retryable = /繁忙|频繁|稍后|重试|busy|retry|timeout/i.test(msg);
        throw err;
      }
      const list = (data.auto_translation || []).map((t) => String(t || '').trim());
      if (list.length !== texts.length || list.some((t) => !t)) {
        throw new Error('腾讯批量返回条数不符');
      }
      return { texts: list, lang: data.src_lang || '' };
    } catch (e) {
      lastErr = e;
      if (!e || !e.retryable || attempt === 1) break;
      await sleep(200);
    }
  }
  throw lastErr || new Error('腾讯翻译失败');
}

/** DeepL：/v2/translate 支持重复 text 参数，一次最多 50 条 */
async function deeplTranslateBatch(texts, target, settings) {
  const key = (settings.deeplKey || '').trim();
  if (!key) throw new Error('未配置 DeepL API Key');
  const base = /:fx$/.test(key) ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const body = new URLSearchParams();
  for (const t of texts) body.append('text', t);
  body.append('target_lang', DEEPL_TARGET[target] || target.toUpperCase());
  const res = await fetchWithTimeout(
    base + '/v2/translate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'DeepL-Auth-Key ' + key },
      body: body.toString(),
    },
    15000
  );
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 120);
    throw new Error('DeepL HTTP ' + res.status + (detail ? '：' + detail : ''));
  }
  const data = await res.json();
  const list = (data && data.translations) || [];
  if (list.length !== texts.length) throw new Error('DeepL 批量返回条数不符');
  return {
    texts: list.map((x) => String(x.text || '').trim()),
    lang: (list[0] && list[0].detected_source_language) || '',
  };
}

/**
 * 大模型批量：一次问一批，返回 JSON 数组。
 * 顺带把「相邻消息」作为上下文传进去，短句（same / yeah / gg）才能翻对。
 */
async function llmTranslateBatch(texts, target, settings) {
  const base = (settings.llmBase || DEFAULTS.llmBase).replace(/\/+$/, '');
  const key = (settings.llmKey || '').trim();
  if (!key) throw new Error('未配置大模型 API Key（请在扩展设置中填写）');
  const model = (settings.llmModel || DEFAULTS.llmModel).trim();
  const langName = LANG_NAMES[target] || target;
  const body = {
    model,
    temperature: 0,
    stream: false,
    messages: [
      {
        role: 'system',
        content:
          '你是聊天软件里的翻译引擎。用户会给你一个 JSON：{"messages":["...","..."]}，' +
          '这些是同一个频道里连续的多条消息，按时间顺序排列。\n' +
          '请把每一条都翻译成' + langName + '，并返回 JSON：{"translations":["...","..."]}。\n' +
          '返回的条数与顺序必须与输入完全一致。\n\n' +
          '要求：\n' +
          '- 这是即时聊天，译文要口语化、自然，不要书面语或公文腔\n' +
          '- 可以借助相邻消息理解代词、省略和俚语，但每一条只翻译它自己\n' +
          '- 保留 @提及、#频道、链接、代码、emoji 与换行\n' +
          '- 游戏名、人名、产品名、缩写等专有名词保留原文，不要硬翻\n' +
          '- 不要解释、不要加引号，只输出 JSON\n' +
          '- 如果某条原文已经是目标语言，原样返回那一条',
      },
      { role: 'user', content: JSON.stringify({ messages: texts }) },
    ],
  };
  const res = await fetchWithTimeout(
    base + '/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    },
    45000
  );
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 160);
    throw new Error('大模型 HTTP ' + res.status + (detail ? '：' + detail : ''));
  }
  const data = await res.json();
  const raw =
    data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!raw || !String(raw).trim()) throw new Error('大模型返回为空');
  // 模型有时会包 ```json 代码块，剥掉再解析
  const text = String(raw)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
    .trim();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // 兜底：截取第一个 [ ... ] 或 { ... }
    const arr = text.match(/\[[\s\S]*\]/);
    const obj = text.match(/\{[\s\S]*\}/);
    for (const cand of [obj, arr]) {
      if (!cand) continue;
      try {
        parsed = JSON.parse(cand[0]);
        break;
      } catch {
        /* 继续试下一个 */
      }
    }
  }
  let list = null;
  if (Array.isArray(parsed)) list = parsed;
  else if (parsed && Array.isArray(parsed.translations)) list = parsed.translations;
  if (!list || list.length !== texts.length) throw new Error('大模型批量返回条数不符');
  return { texts: list.map((t) => String(t == null ? '' : t).trim()), lang: '' };
}

async function hunyuanTranslateBatch(texts, target, settings) {
  const key = String((settings && settings.hunyuanKey) || '').trim();
  if (!key) throw new Error('未配置腾讯混元 API Key（请在扩展设置中填写）');
  return llmTranslateBatch(texts, target, {
    ...settings,
    llmBase: HUNYUAN_BASE,
    llmKey: key,
    llmModel: String((settings && settings.hunyuanModel) || '').trim() || 'hunyuan-lite',
  });
}

/** 按源的能力选择批量方式，返回 { texts, lang } */
async function runProviderBatch(p, texts, target, settings) {
  if (p === 'tencent') return await tencentTranslateBatch(texts, target);
  if (p === 'deepl') return await deeplTranslateBatch(texts, target, settings);
  if (p === 'llm') return await llmTranslateBatch(texts, target, settings);
  if (p === 'hunyuan') return await hunyuanTranslateBatch(texts, target, settings);
  // 其余源（google / bing / mymemory / libre / youdao）走标记拼接
  const joined = joinWithMarkers(texts);
  const r = await runProvider(p, joined, target, settings);
  const parts = splitByMarkers(r.text, texts.length);
  if (!parts) throw new Error('批量结果无法切分');
  return { texts: parts, lang: r.lang || '' };
}

/** 批量翻译入口：与 translateText 相同的源顺序与熔断逻辑 */
async function translateTextBatch(texts, target, provider, settings) {
  const list = planProviders(target, provider, settings);
  const errors = [];
  for (const p of list) {
    try {
      const parts = [];
      let lang = '';
      for (const idxs of chunkIndexes(texts, BATCH_TOTAL_CHARS)) {
        const sub = idxs.map((i) => texts[i]);
        const r = await runProviderBatch(p, sub, target, settings);
        idxs.forEach((i, k) => {
          parts[i] = r.texts[k];
        });
        lang = lang || r.lang || '';
      }
      markProviderSuccess(p);
      return { texts: parts, lang, provider: p };
    } catch (e) {
      markProviderFailure(p, e);
      errors.push(p + ': ' + ((e && e.message) || e));
    }
  }
  throw new Error(errors.join('；') || '批量翻译失败');
}

async function handleTranslateBatch(msg) {
  const texts = Array.isArray(msg.texts) ? msg.texts.map((t) => String(t == null ? '' : t)) : [];
  if (!texts.length) return { ok: false, error: '空批量' };
  if (texts.length > 40) return { ok: false, error: '批量过大' };
  if (texts.some((t) => !t.trim())) return { ok: false, error: '批量里有空文本' };
  if (texts.reduce((n, t) => n + t.length, 0) > 20000) return { ok: false, error: '批量文本过长' };

  let settings = DEFAULTS;
  try {
    settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  } catch {
    /* ignore */
  }
  const target = msg.target || settings.target;
  const provider = msg.provider || settings.provider;

  // 先查缓存，只把没命中的送去翻译
  const c = await loadCache();
  const now = Date.now();
  const results = new Array(texts.length);
  const missIdx = [];
  for (let i = 0; i < texts.length; i++) {
    const hit = c[cacheKeyFor(target, texts[i])];
    if (hit && (hit.ok || now - (hit.at || 0) < 15000)) {
      results[i] = hit.ok
        ? { ok: true, text: hit.t, lang: hit.l, provider: hit.p, cached: true }
        : { ok: false, error: hit.e || '翻译失败' };
    } else {
      missIdx.push(i);
    }
  }
  if (!missIdx.length) return { ok: true, results };

  const missTexts = missIdx.map((i) => texts[i]);
  let batch = null;
  try {
    batch = await translateTextBatch(missTexts, target, provider, settings);
  } catch (e) {
    // 整批失败：让调用方退回逐条，结果依然正确
    return { ok: false, error: String((e && e.message) || e) };
  }

  missIdx.forEach((i, k) => {
    const text = String(batch.texts[k] || '').trim();
    const res = { ok: true, text, lang: batch.lang || '', provider: batch.provider || provider };
    results[i] = res;
    c[cacheKeyFor(target, texts[i])] = { ok: true, t: text, l: res.lang, p: res.provider, at: Date.now() };
  });
  scheduleCacheSave();
  return { ok: true, results };
}

/* ------------------------------------------------------------------ */
/* 标签页音频兜底（tabCapture + offscreen）                              */
/*                                                                     */
/* 页面内的 WebAudio 接管在有些站点会失败（媒体元素已被站点自己的音频图   */
/* 占用，同一元素只能建一次 MediaElementSource）。这时改用 tabCapture：   */
/* 由 Service Worker 取 streamId，交给 offscreen 文档换出真实音频流。     */
/* ------------------------------------------------------------------ */

const OFFSCREEN_PATH = 'offscreen/offscreen.html';
let offscreenCreating = null;

async function hasOffscreen() {
  try {
    if (chrome.offscreen && typeof chrome.offscreen.hasDocument === 'function') {
      return await chrome.offscreen.hasDocument();
    }
  } catch {
    /* ignore */
  }
  return false;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return true;
  if (offscreenCreating) {
    await offscreenCreating;
    return true;
  }
  offscreenCreating = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['USER_MEDIA'],
      justification: '把标签页音频切成小段送去语音识别',
    })
    .finally(() => {
      offscreenCreating = null;
    });
  await offscreenCreating;
  return true;
}

async function closeOffscreen() {
  try {
    if (await hasOffscreen()) await chrome.offscreen.closeDocument();
  } catch {
    /* ignore */
  }
}

/** 开始抓某个标签页的音频（需要用户刚刚操作过扩展） */
async function handleTabAudioStart(tabId) {
  if (!tabId) return { ok: false, error: '不知道要抓哪个标签页' };
  let streamId = '';
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (e) {
    const msg = String((e && e.message) || e);
    // 浏览器要求「扩展刚被用户调用过」，否则拒绝
    if (/invoked|gesture|activeTab|not allowed/i.test(msg)) {
      return {
        ok: false,
        needInvoke: true,
        error: '浏览器要求先点一次扩展图标再试（抓标签页音频必须有用户操作）',
      };
    }
    return { ok: false, error: msg };
  }

  try {
    await ensureOffscreen();
    const r = await chrome.runtime.sendMessage({
      type: 'offscreen-tab-audio-start',
      streamId,
      tabId,
    });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || '离屏文档无响应' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function handleTabAudioStop() {
  try {
    await chrome.runtime.sendMessage({ type: 'offscreen-tab-audio-stop' });
  } catch {
    /* 离屏文档可能已经不在了 */
  }
  await closeOffscreen();
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* 主播语音：把一段 WAV 送去语音识别                                     */
/*                                                                     */
/* 接口按 OpenAI 的 /audio/transcriptions 约定做，所以以下都能直接用：   */
/*   · OpenAI whisper-1 / gpt-4o-transcribe                             */
/*   · 自建 faster-whisper / whisper.cpp server / Qwen3-ASR 等兼容服务   */
/*   · 各类中转站                                                       */
/* 音频只在用户主动开启时才发送，关掉即停。                              */
/* ------------------------------------------------------------------ */

const ASR_MAX_BYTES = 6 * 1024 * 1024; // 单段上限，防止误传超大音频

async function handleAsr(msg) {
  const b64 = String(msg.b64 || '');
  if (!b64) return { ok: false, error: '没有音频数据' };

  let settings = DEFAULTS;
  try {
    settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  } catch {
    /* ignore */
  }

  const base = String(msg.base || settings.asrBase || '').trim().replace(/\/+$/, '');
  const key = String(settings.asrKey || '').trim();
  const model = String(msg.model || settings.asrModel || 'whisper-1').trim();
  const lang = String(settings.asrLang || '').trim();
  if (!base) return { ok: false, error: '未配置语音识别接口地址（设置 → 主播语音）' };

  let bytes;
  try {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return { ok: false, error: '音频数据解码失败' };
  }
  if (bytes.length > ASR_MAX_BYTES) return { ok: false, error: '音频片段过大' };

  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'chunk.wav');
  form.append('model', model);
  if (lang) form.append('language', lang);

  let res;
  try {
    res = await fetchWithTimeout(
      base + '/audio/transcriptions',
      {
        method: 'POST',
        headers: key ? { Authorization: 'Bearer ' + key } : {},
        body: form,
      },
      45000
    );
  } catch (e) {
    const msg = String((e && e.message) || e);
    // 最常见：没给这个域名授权（扩展向本机发请求也要权限），或者本地服务没启动
    const hint = /Failed to fetch|NetworkError|Load failed|AbortError/i.test(msg)
      ? '连不上 ' +
        base +
        '。检查两件事：① 本地语音识别服务是否已启动；② 扩展是否被允许访问该域名（在设置页保存一次即可弹出授权）'
      : msg;
    return { ok: false, error: hint };
  }

  try {
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 160);
      throw new Error('语音识别 HTTP ' + res.status + (detail ? '：' + detail : ''));
    }
    const data = await res.json();
    const text = String((data && (data.text || (data.data && data.data.text))) || '').trim();
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function handleTranslate(msg) {
  const text = String(msg.text || '').trim();
  if (!text) return { ok: false, error: '空文本' };
  if (text.length > MAX_TEXT_LEN) return { ok: false, error: '文本过长' };

  let settings = DEFAULTS;
  try {
    settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  } catch {
    /* ignore */
  }
  const target = msg.target || settings.target;
  const provider = msg.provider || settings.provider;
  const key = cacheKeyFor(target, text);

  const c = await loadCache();
  const hit = c[key];
  // 失败结果只缓存 15 秒，避免一条消息失败后被锁死一分钟
  if (hit && (hit.ok ? true : Date.now() - (hit.at || 0) < 15000)) {
    return hit.ok
      ? { ok: true, text: hit.t, lang: hit.l, provider: hit.p, cached: true }
      : { ok: false, error: hit.e || '翻译失败' };
  }

  try {
    const r = await translateText(text, target, provider, settings);
    c[key] = { ok: true, t: r.text, l: r.lang || '', p: r.provider || provider, at: Date.now() };
    scheduleCacheSave();
    return { ok: true, text: r.text, lang: r.lang || '', provider: r.provider || provider };
  } catch (e) {
    const err = String((e && e.message) || e);
    c[key] = { ok: false, e: err, at: Date.now() };
    scheduleCacheSave();
    return { ok: false, error: err };
  }
}

/* ------------------------------------------------------------------ */
/* 构建标记（store 版由 tools/pack-store.cjs 改写 shared/build.js）      */
/* ------------------------------------------------------------------ */

// Service Worker 用 importScripts 读同一份标记；读不到时按自托管版处理
try {
  if (typeof DXT_BUILD === 'undefined' && typeof importScripts === 'function') {
    importScripts('/shared/build.js');
  }
} catch {
  /* 单元测试环境没有 importScripts，忽略 */
}

/* ------------------------------------------------------------------ */
/* 更新检查：读取 GitHub 最新 Release                                   */
/* ------------------------------------------------------------------ */

const UPDATE_REPO = 'MrC2333/discord-web-translator';
// 依次尝试：GitHub API → 备选 API → releases 页面 HTML（不需要 API 配额）
const UPDATE_APIS = [
  `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`,
  `https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=1`,
];
const UPDATE_PAGE = `https://github.com/${UPDATE_REPO}/releases/latest`;
const UPDATE_CACHE_KEY = 'dxt_update_v1';
const UPDATE_INTERVAL = 6 * 3600e3; // 6 小时内不重复请求

function parseRelease(data) {
  if (Array.isArray(data)) data = data[0] || {};
  const latest = String(data.tag_name || data.name || '').replace(/^v/i, '');
  const assets = data.assets || [];
  const zip = assets.find((a) => /\.zip$/i.test(a.name)) || null;
  return {
    ok: true,
    latest,
    name: data.name || data.tag_name || '',
    notes: String(data.body || '').slice(0, 4000),
    url: data.html_url || `https://github.com/${UPDATE_REPO}/releases`,
    // 只接受 zip 直链；没有附件时留空，由调用方回退到页面 URL
    download: zip ? zip.browser_download_url : '',
    publishedAt: data.published_at || '',
  };
}

/** 从 releases 页面 HTML 里解析版本与说明（API 被限流时的兜底） */
function parseReleasePage(html, finalUrl) {
  // 页面会重定向到 /releases/tag/vX.Y.Z
  let latest = '';
  const mUrl = String(finalUrl || '').match(/\/releases\/tag\/([^/?#]+)/i);
  if (mUrl) latest = decodeURIComponent(mUrl[1]);
  if (!latest) {
    const m = html.match(/\/releases\/tag\/(v?\d+\.\d+(?:\.\d+)?)/i);
    if (m) latest = m[1];
  }
  latest = latest.replace(/^v/i, '');
  if (!latest) return null;

  // 取一段可读的说明：优先 markdown-body
  let notes = '';
  const body = html.match(/<div[^>]*class="[^"]*markdown-body[^"]*"[^>]*>([\s\S]{0,20000}?)<\/div>/i);
  if (body) {
    notes = body[1]
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/(p|li|h\d|div)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 3000);
  }
  // 从页面里找真实的 zip 附件链接（releases 页面上附件是 /releases/download/<tag>/<file>.zip）
  let download = '';
  const mZip = html.match(/\/releases\/download\/[^"'\s]+\/[^"'\s]+\.zip/i);
  if (mZip) download = 'https://github.com' + mZip[0];
  if (!download && latest) {
    // 已知命名规则时直接拼出附件地址
    download = `https://github.com/${UPDATE_REPO}/releases/download/v${latest}/discord-translator-${latest}.zip`;
  }

  return {
    ok: true,
    latest,
    name: 'v' + latest,
    notes,
    url: `https://github.com/${UPDATE_REPO}/releases/tag/v${latest}`,
    // 注意：这里必须是 .zip 直链，不能是 releases 页面（否则会被存成 .htm）
    download,
    publishedAt: '',
  };
}

function parseVersion(v) {
  return String(v || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

async function checkUpdate(force = false) {
  // 商店版：更新由 Edge 加载项商店负责，不再请求 GitHub
  if (typeof DXT_BUILD !== 'undefined' && DXT_BUILD.store) {
    return { ok: false, store: true, error: '商店版由 Microsoft Edge 加载项商店自动更新', hasUpdate: false };
  }

  let current = '';
  try {
    current = chrome.runtime.getManifest().version;
  } catch {
    current = '';
  }

  if (!force) {
    try {
      const r = await chrome.storage.local.get(UPDATE_CACHE_KEY);
      const cached = r[UPDATE_CACHE_KEY];
      // 缓存里存的是「最新版本」信息；hasUpdate 必须用当前版本重新判断，
      // 否则升级/降级后仍会沿用旧结论（表现为永远提示或不提示）
      if (cached && cached.result && cached.result.ok && Date.now() - (cached.at || 0) < UPDATE_INTERVAL) {
        const c = cached.result;
        return {
          ...c,
          current,
          hasUpdate: !!c.latest && isNewer(c.latest, current),
          cached: true,
        };
      }
    } catch {
      /* ignore */
    }
  }

  let result;
  let lastErr = '';
  for (const api of UPDATE_APIS) {
    try {
      const res = await fetchWithTimeout(
        api,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Mozilla/5.0 (compatible; dxt-updater)',
          },
        },
        8000
      );
      if (res.status === 403 || res.status === 429) {
        lastErr = 'rate-limited';
        continue; // 换下一个接口
      }
      if (!res.ok) {
        lastErr = 'GitHub HTTP ' + res.status;
        continue;
      }
      const parsed = parseRelease(await res.json());
      result = { ...parsed, hasUpdate: !!parsed.latest && isNewer(parsed.latest, current) };
      lastErr = '';
      break;
    } catch (e) {
      lastErr = String((e && e.message) || e);
    }
  }
  if (!result) {
    // 兜底：直接抓 releases 页面（不消耗 API 配额，也不受 API 风控影响）
    try {
      const res = await fetchWithTimeout(
        UPDATE_PAGE,
        { headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; dxt-updater)' } },
        10000
      );
      if (res.ok) {
        const parsed = parseReleasePage(await res.text(), res.url);
        if (parsed) {
          result = { ...parsed, hasUpdate: isNewer(parsed.latest, current) };
          lastErr = '';
        }
      } else {
        lastErr = lastErr || 'GitHub HTTP ' + res.status;
      }
    } catch (e) {
      lastErr = lastErr || String((e && e.message) || e);
    }
  }
  if (!result) result = { ok: false, error: lastErr || '检查更新失败' };

  try {
    await chrome.storage.local.set({ [UPDATE_CACHE_KEY]: { at: Date.now(), result } });
  } catch {
    /* ignore */
  }
  return { ...result, current, cached: false };
}

/* ---------------- 快捷键 ---------------- */

/**
 * 浏览器快捷键（Alt+Q / Alt+S / Alt+I）。
 * Service Worker 收不到键盘事件，只能通过 commands API 拿到命令名，
 * 再转发给当前标签页的内容脚本执行。
 */
if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(async (command) => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) return;
      await chrome.tabs.sendMessage(tab.id, { type: 'dxt-command', command });
    } catch {
      // 当前页不是受支持站点时 sendMessage 会失败，静默忽略
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'translate') {
    handleTranslate(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true; // 异步响应
  }
  if (msg.type === 'tab-audio-start') {
    const tabId = (sender && sender.tab && sender.tab.id) || msg.tabId;
    handleTabAudioStart(tabId)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true;
  }
  if (msg.type === 'tab-audio-state') {
    (async () => {
      try {
        const r = await chrome.runtime.sendMessage({ type: 'offscreen-tab-audio-state' });
        sendResponse(r || { ok: true, active: false });
      } catch {
        sendResponse({ ok: true, active: false });
      }
    })();
    return true;
  }
  if (msg.type === 'tab-audio-stop') {
    handleTabAudioStop()
      .then(sendResponse)
      .catch(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'origin-perm') {
    (async () => {
      try {
        if (!chrome.permissions || !msg.origin) return sendResponse({ ok: true, granted: null });
        const granted = await chrome.permissions.contains({ origins: [msg.origin] });
        sendResponse({ ok: true, granted });
      } catch {
        sendResponse({ ok: true, granted: null });
      }
    })();
    return true;
  }
  if (msg.type === 'asr-ping') {
    (async () => {
      let settings = DEFAULTS;
      try {
        settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
      } catch {
        /* ignore */
      }
      const base = String(msg.base || settings.asrBase || '').trim().replace(/\/+$/, '');
      if (!base) return sendResponse({ ok: false, error: '没有填写接口地址' });
      try {
        const res = await fetchWithTimeout(base + '/health', {}, 6000);
        const body = await res.text().catch(() => '');
        if (!res.ok) return sendResponse({ ok: false, error: 'HTTP ' + res.status + '：' + body.slice(0, 120) });
        let info = null;
        try {
          info = JSON.parse(body);
        } catch {
          /* 不是 JSON 也没关系 */
        }
        sendResponse({ ok: true, info, base });
      } catch (e) {
        const m = String((e && e.message) || e);
        sendResponse({
          ok: false,
          error: /Failed to fetch|NetworkError|Load failed|AbortError/i.test(m)
            ? '连不上 ' + base + '（服务没启动，或扩展没有被允许访问该域名）'
            : m,
        });
      }
    })();
    return true;
  }
  if (msg.type === 'asr') {
    handleAsr(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true; // 异步响应
  }
  if (msg.type === 'translate-batch') {
    handleTranslateBatch(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true; // 异步响应
  }
  if (msg.type === 'ping') {
    sendResponse({ ok: true, version: '1.8.0' });
    return;
  }
  if (msg.type === 'check-update') {
    checkUpdate(!!msg.force)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true;
  }
  if (msg.type === 'reset-health') {
    resetHealth();
    sendResponse({ ok: true });
    return;
  }
});

/* 供 Node 单元测试使用（扩展运行时无副作用） */
globalThis.__DXT_TEST__ = {
  googleTranslate,
  tencentTranslate,
  bingTranslate,
  myMemoryTranslate,
  llmTranslate,
  hunyuanTranslate,
  translateText,
  handleTranslate,
  splitText,
  guessSourceLang,
  hashText,
  healthOf,
  providerHealthy,
  markProviderFailure,
  markProviderSuccess,
  resetHealth,
  classifyError,
  providerSupports,
  checkUpdate,
  isNewer,
  translateTextBatch,
  handleTranslateBatch,
  handleAsr,
  handleTabAudioStart,
  handleTabAudioStop,
  handleTranslate,
  planProviders,
  joinWithMarkers,
  splitByMarkers,
  chunkIndexes,
  cacheKeyFor,
  parseVersion,
  parseReleasePage,
  deeplTranslate,
  youdaoTranslate,
  libreTranslate,
};
