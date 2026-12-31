/* Discord 外语翻译器 — 弹窗逻辑 */
'use strict';

// 设置默认值来自 shared/settings.js（全项目唯一来源）
const DEFAULTS = { ...window.DXT_DEFAULTS };

const $ = (id) => document.getElementById(id);

function fillSelect(sel, items, value, useValue) {
  sel.innerHTML = '';
  for (const it of items) {
    const opt = document.createElement('option');
    if (useValue) {
      opt.value = it.value;
      opt.textContent = it.label;
    } else {
      opt.value = it.code;
      opt.textContent = it.label;
    }
    sel.appendChild(opt);
  }
  sel.value = value;
  // 原生 select 已隐藏，让自定义下拉的按钮文字跟上新值
  if (window.DXT_SELECT) window.DXT_SELECT.refreshAll();
}

// 支持的站点（和 content.js 的 SITE 判断保持一致）。
// 早先只写了 Discord / Telegram / Fluxer —— 后来加了 Twitch / YouTube，
// 这里没跟上：在直播页打开弹窗会被判成「不支持的页面」，
// 「用标签页音频翻译主播」这个按钮（恰恰是给直播用的）也就再也点不动了。
const SUPPORTED_TAB_RE =
  /^https:\/\/(([\w-]+\.)?discord\.com|web\.telegram\.org|([\w-]+\.)?fluxer\.(app|com)|(www\.)?twitch\.tv|(www\.|m\.)?youtube\.com)\//;

async function activeDiscordTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab || !tab.url || !SUPPORTED_TAB_RE.test(tab.url)) return null;
  return tab;
}

function setStatus(text, kind) {
  const el = $('status');
  el.textContent = text;
  el.className = 'status' + (kind ? ' ' + kind : '');
}

document.documentElement.dataset.theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

async function init() {
  const settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };

  // 界面语言：按设置把 data-i18n 标注的文案换掉
  try {
    const X = window.DXT_EXTRAS;
    const lang = settings.uiLang || 'zh';
    if (X && X.translate) {
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        const txt = X.translate(lang, el.getAttribute('data-i18n'), '');
        if (txt) el.textContent = txt;
      });
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    }
  } catch {
    /* 文案替换失败不影响功能 */
  }

  fillSelect($('target'), window.DXT_LANGS, settings.target, false);
  fillSelect($('provider'), window.DXT_PROVIDERS, settings.provider, true);
  fillSelect($('outgoingTarget'), window.DXT_LANGS, settings.outgoingTarget || 'en', false);
  const english = settings.uiLang === 'en';
  document.querySelector('h1').textContent = english ? 'Chat translator' : '聊天翻译器';
  $('enabled').checked = settings.enabled !== false;
  $('sendLanguage').hidden = !settings.outgoingEnabled;
  $('outgoingEnabled').checked = settings.outgoingEnabled === true;

  $('enabled').addEventListener('change', (e) => {
    chrome.storage.sync.set({ enabled: e.target.checked });
  });
  $('target').addEventListener('change', (e) => {
    chrome.storage.sync.set({ target: e.target.value });
  });
  $('provider').addEventListener('change', (e) => {
    chrome.storage.sync.set({ provider: e.target.value });
  });
  $('outgoingEnabled').addEventListener('change', (e) => {
    $('sendLanguage').hidden = !e.target.checked;
    chrome.storage.sync.set({ outgoingEnabled: e.target.checked });
  });
  $('outgoingTarget').addEventListener('change', (e) => {
    chrome.storage.sync.set({ outgoingTarget: e.target.value });
  });

  $('openOptions').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  /* ---------- 更新检查 ---------- */

  // 商店版由 Microsoft Edge 加载项商店负责更新：不查 GitHub、不下载 zip
  const IS_STORE = typeof DXT_BUILD !== 'undefined' && !!DXT_BUILD.store;
  const STORE_URL = (typeof DXT_BUILD !== 'undefined' && DXT_BUILD.storeUrl) || '';

  const DISMISS_KEY = 'dxt_update_dismiss';
  let updateInfo = null;

  function showUpdateCard(info) {
    updateInfo = info;
    $('updateTitle').textContent = `发现新版本 v${info.latest}（当前 v${info.current}）`;
    const notes = (info.notes || '').trim();
    $('updateNotes').textContent = notes || '该版本没有填写更新说明，点「前往下载」查看详情。';
    $('updateCard').hidden = false;
  }

  async function runUpdateCheck(force) {
    if (IS_STORE) {
      // 商店版：版本更新由浏览器在后台完成，这里只提示去看商店页
      if (force) setStatus('商店版由 Microsoft Edge 加载项商店自动更新，无需手动下载。', 'ok');
      return;
    }
    let info = null;
    try {
      info = await chrome.runtime.sendMessage({ type: 'check-update', force: !!force });
    } catch {
      info = null;
    }
    if (!info) {
      if (force) setStatus('检查更新失败：后台无响应。', 'err');
      return;
    }
    if (!info.ok) {
      if (force) setStatus('检查更新失败：' + (info.error || '网络错误'), 'err');
      return;
    }
    if (!info.hasUpdate) {
      if (force) setStatus('已是最新版本 v' + (info.current || ''), 'ok');
      return;
    }
    // 用户选择「稍后提醒」后，同一版本当天不再弹出
    const dismissed = await chrome.storage.local.get(DISMISS_KEY);
    const rec = dismissed[DISMISS_KEY] || {};
    const today = new Date().toISOString().slice(0, 10);
    if (!force && rec.version === info.latest && rec.day === today) return;
    showUpdateCard(info);
  }

  async function dismissUpdate() {
    $('updateCard').hidden = true;
    if (updateInfo) {
      await chrome.storage.local.set({
        [DISMISS_KEY]: { version: updateInfo.latest, day: new Date().toISOString().slice(0, 10) },
      });
    }
  }

  $('updateClose').addEventListener('click', dismissUpdate);
  $('updateLater').addEventListener('click', dismissUpdate);
  $('updateDownload').addEventListener('click', async () => {
    if (!updateInfo) return;
    const zipUrl = updateInfo.download || '';
    const isZip = /\.zip(\?|#|$)/i.test(zipUrl);
    const name = `discord-translator-${updateInfo.latest || 'latest'}.zip`;

    // 只有确认是 zip 直链才用 downloads API，避免把 releases 页面存成 .htm
    if (isZip && chrome.downloads && chrome.downloads.download) {
      try {
        await new Promise((resolve, reject) => {
          chrome.downloads.download({ url: zipUrl, filename: name, saveAs: false }, (id) => {
            if (chrome.runtime.lastError || id === undefined) {
              reject(new Error(chrome.runtime.lastError?.message || 'download failed'));
            } else {
              resolve(id);
            }
          });
        });
        setStatus('已开始下载 ' + name + '。解压后运行 install-autoupdate.bat 可开启全自动更新。', 'ok');
        return;
      } catch {
        /* 回退到打开页面 */
      }
    }
    // 没有直链：打开 Release 页面让用户手动下载
    chrome.tabs.create({ url: updateInfo.url || zipUrl || 'https://github.com/MrC2333/discord-web-translator/releases' });
    setStatus('已打开 Release 页面，请手动下载 zip。', 'ok');
  });
  $('checkUpdate').addEventListener('click', (e) => {
    e.preventDefault();
    if (IS_STORE) {
      if (STORE_URL) chrome.tabs.create({ url: STORE_URL });
      else setStatus('商店版由 Microsoft Edge 加载项商店自动更新，无需手动检查。', 'ok');
      return;
    }
    $('checkUpdate').textContent = '检查中…';
    runUpdateCheck(true).finally(() => {
      $('checkUpdate').textContent = '检查更新';
    });
  });

  // 打开弹窗时静默检查一次（有缓存，不会每次都请求）
  if (!IS_STORE) runUpdateCheck(false);

  const tab = await activeDiscordTab();
  if (!tab) {
    setStatus('请先打开 Discord、Telegram、Fluxer、Twitch 或 YouTube 网页版再使用。');
    $('translateAll').disabled = true;
    $('diagnose').disabled = true;
    $('tabAudio').disabled = true;
    return;
  }
  // 获取当前网页的实际主题，避免系统和站点深浅偏好相反时弹窗刺眼。
  chrome.tabs.sendMessage(tab.id, { type: 'dxt-theme' }, { frameId: 0 })
    .then((r) => {
      if (typeof r?.light === 'boolean') document.documentElement.dataset.theme = r.light ? 'light' : 'dark';
    }).catch(() => { /* 内容脚本尚未就绪时跟随系统 */ });
  const host = new URL(tab.url).hostname;
  const site = host.includes('youtube') ? 'YouTube' : host.includes('twitch') ? 'Twitch'
    : host.includes('telegram') ? 'Telegram' : host.includes('fluxer') ? 'Fluxer' : 'Discord';
  setStatus(site + (english ? ' · Settings auto-save' : ' · 更改自动保存'));

  $('translateAll').addEventListener('click', async () => {
    $('translateAll').disabled = true;
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'translate-all' });
      setStatus(
        res && res.ok
          ? '已开始翻译，译文会显示在每条消息下方。'
          : '没有收到页面响应，请刷新当前页面后重试。',
        res && res.ok ? 'ok' : 'err'
      );
    } catch (e) {
      setStatus('无法连接页面脚本，请刷新当前页面后重试。', 'err');
    }
    setTimeout(() => {
      $('translateAll').disabled = false;
    }, 1500);
  });

  // 抓标签页音频必须有「用户调用过扩展」这个前提，popup 里的点击正好满足；
  // 内容脚本里的点击不算，所以这条兜底入口放在这里。
  $('tabAudio').addEventListener('click', async () => {
    $('tabAudio').disabled = true;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'tab-audio-start', tabId: tab.id });
      if (r && r.ok) {
        // 顺便把这个开关打开，页面才会把识别结果接进字幕条
        await chrome.storage.sync.set({ speechEnabled: true });
        // 已经开启语音时 sync 不会再次触发 onChanged，需要让页面停掉原先的媒体采集分支。
        await chrome.tabs.sendMessage(tab.id, { type: 'dxt-tab-audio-active' }, { frameId: 0 }).catch(() => {});
        setStatus('已开始抓取本标签页音频，主播说话会显示字幕。', 'ok');
      } else {
        setStatus('抓取失败：' + ((r && r.error) || '未知原因'), 'err');
      }
    } catch (e) {
      setStatus('抓取失败：' + ((e && e.message) || e), 'err');
    }
    setTimeout(() => {
      $('tabAudio').disabled = false;
    }, 1500);
  });

  $('diagnose').addEventListener('click', async () => {
    $('diagnose').disabled = true;
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'diagnose' });
      if (!res || !res.ok) throw new Error('页面脚本未响应');
      const text = JSON.stringify(res, null, 2);
      let copied = false;
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        /* fallback */
      }
      if (!copied) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      setStatus('诊断信息已复制，请粘贴给开发者。', 'ok');
    } catch (e) {
      setStatus(
        '诊断失败：' + (e && e.message ? e.message : e) + '，请刷新当前页面后重试。',
        'err'
      );
    }
    setTimeout(() => {
      $('diagnose').disabled = false;
    }, 1500);
  });
}

init().catch((e) => {
  setStatus('初始化失败：' + (e && e.message ? e.message : e), 'err');
});
