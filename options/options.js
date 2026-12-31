/* Discord 外语翻译器 — 设置页逻辑 */
'use strict';

// 设置默认值来自 shared/settings.js（全项目唯一来源）
const DEFAULTS = { ...window.DXT_DEFAULTS };

const $ = (id) => document.getElementById(id);
const CACHE_KEY = 'dxt_cache_v1';

function fillSelect(sel, items, value) {
  sel.innerHTML = '';
  for (const it of items) {
    const opt = document.createElement('option');
    opt.value = it.code || it.value;
    opt.textContent = it.label;
    sel.appendChild(opt);
  }
  sel.value = value;
  // 原生 select 已隐藏，让自定义下拉的按钮文字跟上新值
  if (window.DXT_SELECT) window.DXT_SELECT.refreshAll();
}

function setResult(el, text, kind) {
  el.textContent = text;
  el.className = 'test-result' + (kind ? ' ' + kind : '');
}

let hintTimer;
function setSaveHint(text, kind) {
  clearTimeout(hintTimer);
  const el = $('saveHint');
  el.textContent = text;
  el.className = 'save-hint' + (kind ? ' ' + kind : '');
}

function readForm() {
  return {
    enabled: $('enabled').checked,
    target: $('target').value,
    provider: $('provider').value,
    llmBase: $('llmBase').value.trim(),
    llmKey: $('llmKey').value.trim(),
    llmModel: $('llmModel').value.trim() || 'deepseek-chat',
    hunyuanKey: $('hunyuanKey').value.trim(),
    hunyuanModel: $('hunyuanModel').value.trim() || 'hunyuan-turbos-latest',
    deeplKey: $('deeplKey').value.trim(),
    youdaoAppKey: $('youdaoAppKey').value.trim(),
    youdaoAppSecret: $('youdaoAppSecret').value.trim(),
    libreUrl: $('libreUrl').value.trim(),
    libreKey: $('libreKey').value.trim(),
    googleUrl: $('googleUrl').value.trim(),
    showFab: $('showFab').checked,
    fabSnap: $('fabSnap').checked,
    skipSameLang: $('skipSameLang').checked,
    selectionTranslate: $('selectionTranslate').checked,
    selectionAuto: $('selectionAuto').checked,
    outgoingEnabled: $('outgoingEnabled').checked,
    outgoingTarget: $('outgoingTarget').value,
    outgoingKeepOriginal: $('outgoingKeepOriginal').checked,
    channelTranslate: $('channelTranslate').checked,
    subtitleEnabled: $('subtitleEnabled').checked,
    subtitleShowOriginal: $('subtitleShowOriginal').checked,
    subtitleAutoCC: $('subtitleAutoCC').checked,
    speechEnabled: $('speechEnabled').checked,
    asrBase: $('asrBase').value.trim(),
    asrKey: $('asrKey').value.trim(),
    asrModel: $('asrModel').value.trim(),
    asrLang: $('asrLang').value.trim(),
    // —— 新增：外观 / 术语表 / 规则 / 界面语言 ——
    uiLang: $('uiLang').value,
    transLayout: $('transLayout').value,
    panelGlass: $('panelGlass').checked,
    transStyle: $('transStyle').value,
    hoverOriginal: $('hoverOriginal').checked,
    ttsEnabled: $('ttsEnabled').checked,
    favEnabled: $('favEnabled').checked,
    termEnabled: $('termEnabled').checked,
    termTable: $('termTable').value,
    rulesEnabled: $('rulesEnabled').checked,
    rulesList: $('rulesList').value,
    // —— 新增翻译源 ——
    llmPreset: $('llmPreset').value,
    baiduAppId: $('baiduAppId').value.trim(),
    baiduKey: $('baiduKey').value.trim(),
    tencentSecretId: $('tencentSecretId').value.trim(),
    tencentSecretKey: $('tencentSecretKey').value.trim(),
    deeplxUrl: $('deeplxUrl').value.trim(),
    yandexKey: $('yandexKey').value.trim(),
    yandexFolder: $('yandexFolder').value.trim(),
    azureKey: $('azureKey').value.trim(),
    azureRegion: $('azureRegion').value.trim(),
    cfAccount: $('cfAccount').value.trim(),
    cfToken: $('cfToken').value.trim(),
    gcloudKey: $('gcloudKey').value.trim(),
    geminiKey: $('geminiKey').value.trim(),
    geminiModel: $('geminiModel').value.trim(),
    claudeKey: $('claudeKey').value.trim(),
    claudeModel: $('claudeModel').value.trim(),
  };
}

function originOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin + '/*';
  } catch {
    return null;
  }
}

async function ensureHostPermission(baseUrl) {
  const origin = originOf(baseUrl);
  if (!origin) return true;
  try {
    if (await chrome.permissions.contains({ origins: [origin] })) return true;
    return await chrome.permissions.request({ origins: [origin] });
  } catch {
    return false;
  }
}

async function applyForm() {
  const s = readForm();
  const okLlm = await ensureHostPermission(s.llmBase);
  const okLibre = s.libreUrl ? await ensureHostPermission(s.libreUrl) : true;
  const okDeeplx = s.deeplxUrl ? await ensureHostPermission(s.deeplxUrl) : true;
  const okGoogle = s.googleUrl ? await ensureHostPermission(s.googleUrl) : true;
  // 语音识别接口多半是自建服务（localhost / 局域网），同样需要单独授权
  const okAsr = s.asrBase ? await ensureHostPermission(s.asrBase) : true;
  if ((!okLlm && s.provider === 'llm') || !okLibre || !okDeeplx || !okGoogle) {
    setSaveHint('未授予访问该接口地址的权限，对应翻译源可能失败。', 'err');
  }
  if (!okAsr) {
    setSaveHint('未授予访问语音识别接口的权限，主播语音可能无法工作。', 'err');
  }

  // 新增付费源：填了 Key 才需要授权对应域名（optional_host_permissions 里有 https://*/*）
  const extraHosts = [
    ['geminiKey', 'https://generativelanguage.googleapis.com/*', 'Gemini'],
    ['claudeKey', 'https://api.anthropic.com/*', 'Claude'],
    ['gcloudKey', 'https://translation.googleapis.com/*', 'Google Cloud'],
    ['azureKey', 'https://api.cognitive.microsofttranslator.com/*', 'Azure'],
    ['cfToken', 'https://api.cloudflare.com/*', 'Cloudflare'],
    ['yandexKey', 'https://translate.api.cloud.yandex.net/*', 'Yandex'],
  ];
  const denied = [];
  for (const [key, origin, name] of extraHosts) {
    if (!s[key]) continue;
    const granted = await ensureHostPermission(origin);
    if (!granted) denied.push(name);
  }
  if (denied.length) {
    setSaveHint('未授权访问：' + denied.join('、') + '，这些源会失败。', 'err');
  }
  await chrome.storage.sync.set(s);
  return s;
}

async function updateCacheInfo() {
  try {
    const r = await chrome.storage.local.get(CACHE_KEY);
    const n = Object.keys(r[CACHE_KEY] || {}).length;
    setResult($('cacheInfo'), '当前缓存 ' + n + ' 条');
  } catch {
    /* ignore */
  }
}

async function testBuiltin(text, target) {
  if (typeof Translator === 'undefined') throw new Error('此页面无法使用内置翻译，请在聊天页面的扩展面板测试');
  const pair = {
    sourceLanguage: target === 'en' ? 'zh' : 'en',
    targetLanguage: target === 'zh-TW' ? 'zh-Hant' : target.split('-')[0],
  };
  const state = await Translator.availability(pair);
  if (state !== 'available') {
    throw new Error(state === 'unavailable' ? '内置翻译不支持该语言对' : '请先在聊天页面下载内置翻译语言包');
  }
  const translator = await Translator.create(pair);
  try {
    return { ok: true, text: await translator.translate(text), provider: 'builtin' };
  } finally {
    translator.destroy?.();
  }
}

async function testProvider() {
  const btn = $('testBtn');
  btn.disabled = true;
  setResult($('testResult'), '测试中…');
  try {
    const s = await applyForm();
    const text = s.target === 'en' ? '你好，欢迎使用翻译器！' : 'Hello, welcome to Discord! This is a translation test.';
    const res = s.provider === 'builtin'
      ? await testBuiltin(text, s.target)
      : await chrome.runtime.sendMessage({
          type: 'translate',
          bypassCache: true,
          text,
          provider: s.provider,
          target: s.target,
        });
    if (res && res.ok) {
      setResult($('testResult'), '✓ ' + res.text + '（来源：' + (res.provider || s.provider) + '）', 'ok');
    } else {
      setResult($('testResult'), '✗ ' + ((res && res.error) || '失败'), 'err');
    }
  } catch (e) {
    setResult($('testResult'), '✗ ' + (e && e.message ? e.message : e), 'err');
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- 术语 / 规则 计数 ---------------- */

const X = (typeof window !== 'undefined' && window.DXT_EXTRAS) || {};

function refreshCounts() {
  try {
    const t = X.countTerms ? X.countTerms($('termTable').value) : 0;
    $('termCount').textContent = t ? '共 ' + t + ' 条术语。' : '';
    const r = X.parseRules ? X.parseRules($('rulesList').value) : { deny: [], allow: [] };
    const n = r.deny.length + r.allow.length;
    $('ruleCount').textContent = n ? '共 ' + n + ' 条规则。' : '';
  } catch {
    /* 输入过程中的临时错误忽略 */
  }
}

/* ---------------- 生词本 ---------------- */

const FAV_KEY = 'dxt_fav_words';

async function loadFavs() {
  try {
    const r = await chrome.storage.local.get(FAV_KEY);
    return Array.isArray(r[FAV_KEY]) ? r[FAV_KEY] : [];
  } catch {
    return [];
  }
}

async function renderFavs() {
  const list = await loadFavs();
  $('favCount').textContent = list.length ? '已收藏 ' + list.length + ' 条。' : '还没有收藏。';
  const box = $('favList');
  box.innerHTML = '';
  // 只渲染最近 50 条，多了会拖慢设置页
  for (const item of list.slice(0, 50)) {
    const row = document.createElement('div');
    row.className = 'fav-item';
    const src = document.createElement('span');
    src.className = 'fav-src';
    src.textContent = item.src || '';
    const dst = document.createElement('span');
    dst.className = 'fav-dst';
    dst.textContent = item.dst || '';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'fav-del';
    del.textContent = '✕';
    del.title = '删除这条';
    del.addEventListener('click', async () => {
      const now = (await loadFavs()).filter((x) => x && x.src !== item.src);
      await chrome.storage.local.set({ [FAV_KEY]: now });
      await renderFavs();
    });
    row.append(src, dst, del);
    box.appendChild(row);
  }
}

function exportFavsCsv() {
  loadFavs().then((list) => {
    const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const head = '原文,译文,站点,目标语言,收藏时间';
    const lines = list.map((x) =>
      [esc(x.src), esc(x.dst), esc(x.site), esc(x.target), esc(new Date(x.at || 0).toLocaleString())].join(',')
    );
    // 带 BOM，Excel 打开中文不乱码
    const csv = '\ufeff' + [head, ...lines].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dxt-fav-words.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });
}

/* ---------------- 设置导入导出 ---------------- */

async function exportSettings() {
  const all = await chrome.storage.sync.get(DEFAULTS);
  const payload = {
    app: 'dxt',
    version: (chrome.runtime.getManifest() || {}).version || '',
    exportedAt: new Date().toISOString(),
    settings: all,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'dxt-settings.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  setSaveHint('设置已导出', 'ok');
}

function importSettings() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const src = data && data.settings ? data.settings : data;
      if (!src || typeof src !== 'object') throw new Error('bad');
      const clean = {};
      for (const k of Object.keys(DEFAULTS)) {
        if (src[k] !== undefined) clean[k] = src[k];
      }
      if (!Object.keys(clean).length) throw new Error('empty');
      await chrome.storage.sync.set(clean);
      setSaveHint('设置已导入，正在重新载入…', 'ok');
      // 设置项很多，直接重载页面最稳（init 会重新读一遍并填表）
      setTimeout(() => location.reload(), 600);
    } catch {
      setSaveHint('导入失败：不是有效的设置文件', 'err');
    }
  });
  input.click();
}

/* ---------------- 界面语言 ---------------- */

/** 把 data-i18n 标注的元素填成对应语言的文案 */
function applyI18n(lang) {
  if (!X.translate) return;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const txt = X.translate(lang, key, '');
    if (txt) el.textContent = txt;
  });
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  window.DXT_SELECT?.refreshAll();
}

async function init() {
  const settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  fillSelect($('target'), window.DXT_LANGS, settings.target);
  fillSelect($('provider'), window.DXT_PROVIDERS, settings.provider);
  $('enabled').checked = settings.enabled !== false;
  $('showFab').checked = settings.showFab !== false;
  $('fabSnap').checked = settings.fabSnap !== false;
  $('skipSameLang').checked = settings.skipSameLang !== false;
  $('selectionTranslate').checked = settings.selectionTranslate !== false;
  $('selectionAuto').checked = settings.selectionAuto === true;
  $('outgoingEnabled').checked = settings.outgoingEnabled === true;
  $('outgoingKeepOriginal').checked = settings.outgoingKeepOriginal === true;
  $('channelTranslate').checked = settings.channelTranslate === true;
  $('subtitleEnabled').checked = settings.subtitleEnabled === true;
  $('subtitleShowOriginal').checked = settings.subtitleShowOriginal !== false;
  $('subtitleAutoCC').checked = settings.subtitleAutoCC !== false;
  $('speechEnabled').checked = settings.speechEnabled === true;
  $('asrBase').value = settings.asrBase || 'https://api.openai.com/v1';
  $('asrKey').value = settings.asrKey || '';
  $('asrModel').value = settings.asrModel || 'whisper-1';
  $('asrLang').value = settings.asrLang || '';
  // 新增控件
  $('uiLang').value = settings.uiLang || 'zh';
  $('transLayout').value = settings.transLayout || 'auto';
  $('panelGlass').checked = settings.panelGlass !== false;
  $('transStyle').value = settings.transStyle || 'none';
  $('hoverOriginal').checked = settings.hoverOriginal !== false;
  $('ttsEnabled').checked = !!settings.ttsEnabled;
  $('favEnabled').checked = settings.favEnabled !== false;
  $('termEnabled').checked = !!settings.termEnabled;
  $('termTable').value = settings.termTable || '';
  $('rulesEnabled').checked = !!settings.rulesEnabled;
  $('rulesList').value = settings.rulesList || '';
  refreshCounts();
  // 新增翻译源
  fillSelect($('llmPreset'), window.DXT_LLM_PRESETS || [], settings.llmPreset || 'deepseek', true);
  $('baiduAppId').value = settings.baiduAppId || '';
  $('baiduKey').value = settings.baiduKey || '';
  $('tencentSecretId').value = settings.tencentSecretId || '';
  $('tencentSecretKey').value = settings.tencentSecretKey || '';
  $('deeplxUrl').value = settings.deeplxUrl || '';
  $('yandexKey').value = settings.yandexKey || '';
  $('yandexFolder').value = settings.yandexFolder || '';
  $('azureKey').value = settings.azureKey || '';
  $('azureRegion').value = settings.azureRegion || '';
  $('cfAccount').value = settings.cfAccount || '';
  $('cfToken').value = settings.cfToken || '';
  $('gcloudKey').value = settings.gcloudKey || '';
  $('geminiKey').value = settings.geminiKey || '';
  $('geminiModel').value = settings.geminiModel || 'gemini-2.0-flash';
  $('claudeKey').value = settings.claudeKey || '';
  $('claudeModel').value = settings.claudeModel || 'claude-3-5-haiku-latest';
  fillSelect($('outgoingTarget'), window.DXT_LANGS, settings.outgoingTarget || 'en');
  $('llmBase').value = settings.llmBase;
  $('llmKey').value = settings.llmKey;
  $('llmModel').value = settings.llmModel;
  $('hunyuanKey').value = settings.hunyuanKey || '';
  $('hunyuanModel').value = settings.hunyuanModel || 'hunyuan-turbos-latest';
  $('deeplKey').value = settings.deeplKey || '';
  $('youdaoAppKey').value = settings.youdaoAppKey || '';
  $('youdaoAppSecret').value = settings.youdaoAppSecret || '';
  $('libreUrl').value = settings.libreUrl || '';
  $('libreKey').value = settings.libreKey || '';
  $('googleUrl').value = settings.googleUrl || '';

  $('saveBtn').addEventListener('click', async () => {
    try {
      setSaveHint('保存中…');
      await applyForm();
      if (!$('saveHint').classList.contains('err')) {
        setSaveHint('设置已保存', 'ok');
        hintTimer = setTimeout(() => setSaveHint(''), 3000);
      }
    } catch (e) {
      setSaveHint('保存失败：' + (e && e.message ? e.message : e), 'err');
    }
  });

  $('testBtn').addEventListener('click', testProvider);

  $('clearCache').addEventListener('click', async () => {
    try {
      await chrome.storage.local.set({ [CACHE_KEY]: {}, dxt_cache_reset: crypto.randomUUID() });
      await updateCacheInfo();
      setResult($('cacheInfo'), '缓存已清除', 'ok');
    } catch (e) {
      setResult($('cacheInfo'), '清除失败：' + (e && e.message ? e.message : e), 'err');
    }
  });

  const preview = () => {
    $('sampleText').dataset.style = $('transStyle').value;
    $('sampleText').dataset.layout = $('transLayout').value;
  };
  $('transLayout').addEventListener('change', preview);
  $('transStyle').addEventListener('change', preview);
  preview();
  const showDirty = () => setSaveHint('有未保存的更改');
  document.querySelector('main').addEventListener('input', showDirty);
  document.querySelector('main').addEventListener('change', showDirty);

  // 新增控件的事件
  $('termTable').addEventListener('input', refreshCounts);
  $('rulesList').addEventListener('input', refreshCounts);
  $('favExport').addEventListener('click', exportFavsCsv);
  $('favClear').addEventListener('click', async () => {
    await chrome.storage.local.set({ [FAV_KEY]: [] });
    await renderFavs();
    setSaveHint('生词本已清空', 'ok');
  });
  $('settingsExport').addEventListener('click', exportSettings);
  $('settingsImport').addEventListener('click', importSettings);
  // 切界面语言立刻生效，不用等保存
  $('uiLang').addEventListener('change', () => applyI18n($('uiLang').value));
  // 选预设就把 Base URL / 模型填好（自定义除外）
  $('llmPreset').addEventListener('change', () => {
    const hit = (window.DXT_LLM_PRESETS || []).find((x) => x.value === $('llmPreset').value);
    if (!hit || hit.value === 'custom') return;
    $('llmBase').value = hit.base;
    $('llmModel').value = hit.model;
  });

  await renderFavs();
  applyI18n($('uiLang').value || 'zh');
  await updateCacheInfo();
}

// 切换时只隐藏分区，保留所有编辑中的值。
const pages = Array.from(document.querySelectorAll('.sections button'));
function selectPage(page) {
  if (!pages.some((btn) => btn.dataset.page === page)) page = 'chat';
  for (const btn of pages) btn.setAttribute('aria-pressed', String(btn.dataset.page === page));
  for (const card of document.querySelectorAll('main > .card')) card.hidden = card.dataset.page !== page;
  window.scrollTo(0, 0);
}
for (const btn of pages) btn.addEventListener('click', () => {
  if (location.hash !== '#' + btn.dataset.page) location.hash = btn.dataset.page;
  selectPage(btn.dataset.page);
});
window.addEventListener('hashchange', () => selectPage(location.hash.slice(1)));
selectPage(location.hash.slice(1));

init().catch((e) => {
  setSaveHint('初始化失败：' + (e && e.message ? e.message : e), 'err');
});
