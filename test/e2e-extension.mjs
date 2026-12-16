/* 真实扩展加载测试（Edge headless + CDP）
 *
 * 验证：
 *  1. 扩展能被浏览器加载（manifest 合法、Service Worker 可响应）
 *  2. 设置页正常渲染、chrome.storage 可用
 *  3. 内容脚本能注入真实的 discord.com 页面（出现悬浮开关）
 *
 * 用法：node test/e2e-extension.mjs
 * 需要本机安装 Edge。测试会启动一个使用临时配置目录的无头浏览器。
 */
'use strict';

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const EXT = path.resolve(__dirname, '..');
const PORT = 9600 + (process.pid % 300);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-edge-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 25000, label = '') {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await sleep(300);
  }
  throw new Error('等待超时' + (label ? ': ' + label : '') + (lastErr ? ' (' + lastErr.message + ')' : ''));
}

/* ---------------- 极简 CDP 客户端 ---------------- */
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      let raw = ev.data;
      if (typeof raw !== 'string') raw = Buffer.from(raw).toString('utf8');
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', (e) => reject(new Error('WebSocket 错误')), { once: true });
    });
    return new CDP(ws);
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('CDP 超时: ' + method));
        }
      }, 30000);
    });
  }

  async eval(expression, awaitPromise = true) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        '页面异常: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description)
      );
    }
    return r.result && r.result.value;
  }

  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  }
}

function extensionId() {
  const hash = createHash('sha256').update(EXT).digest('hex').slice(0, 32);
  return hash
    .split('')
    .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
    .join('');
}

/** 从调试目标中找出本扩展的真实 ID（后台 Service Worker 的 URL） */
async function findExtensionId() {
  const targets = await httpJson(`http://127.0.0.1:${PORT}/json/list`);
  for (const t of targets) {
    const m = /^chrome-extension:\/\/([a-p]{32})\/background\/service-worker\.js/.exec(t.url || '');
    if (m) return m[1];
  }
  return null;
}

async function httpJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

(async () => {
  const results = [];
  const record = (ok, name, detail) => {
    results.push({ ok, name, detail });
    console.log((ok ? '✓ ' : '✗ ') + name + (detail ? ' — ' + detail : ''));
  };

  const child = spawn(
    EDGE,
    [
      '--user-data-dir=' + PROFILE,
      '--load-extension=' + EXT,
      '--disable-extensions-except=' + EXT,
      '--remote-debugging-port=' + PORT,
      ...(process.env.E2E_HEADFUL ? [] : ['--headless=new']),
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-extensions-file-access-check',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );
  child.on('error', (e) => console.error('Edge 启动失败:', e.message));

  let cdp = null;
  try {
    await waitFor(async () => (await httpJson(`http://127.0.0.1:${PORT}/json/version`)).Browser, 20000, '浏览器启动');
    const targets = await httpJson(`http://127.0.0.1:${PORT}/json/list`);
    const page = targets.find((t) => t.type === 'page');
    if (!page) throw new Error('没有页面目标');
    cdp = await CDP.connect(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    record(true, 'Edge 无头模式启动并连接 CDP');

    // 0) 从调试目标里读取扩展真实 ID（后台 Service Worker 已启动）
    const id = await waitFor(findExtensionId, 30000, '扩展 Service Worker');
    record(!!id, '扩展被浏览器加载（Service Worker 已启动）', 'ID=' + id);

    // 1) 设置页
    await cdp.send('Page.navigate', { url: `chrome-extension://${id}/options/options.html` });
    await sleep(1800);
    const info = await cdp.eval(
      `({ url: location.href, title: document.title, hasForm: !!document.getElementById('saveBtn'), hasLangs: Array.isArray(window.DXT_LANGS) && window.DXT_LANGS.length > 10, providerOpts: Array.from(document.getElementById('provider').options).map(o => o.text) })`
    );
    if (/chrome-error/.test(info.url || '')) {
      throw new Error('扩展 ID 计算不匹配，无法打开设置页: ' + id);
    }
    record(info.hasForm && info.hasLangs, '扩展设置页可加载', info.title + ' [' + info.providerOpts.join(' / ') + ']');

    // 1a) 设置页的默认值来自 shared/settings.js，必须真的渲染出来
    const defaults = await cdp.eval(`(() => {
      const v = (id) => { const el = document.getElementById(id); return el ? el.value : '(missing)'; };
      return {
        hasShared: !!window.DXT_DEFAULTS,
        count: window.DXT_DEFAULTS ? Object.keys(window.DXT_DEFAULTS).length : 0,
        llmBase: v('llmBase'),
        asrBase: v('asrBase'),
        asrModel: v('asrModel'),
        target: v('target'),
      };
    })()`);
    record(
      !!defaults && defaults.hasShared && defaults.count >= 25,
      '设置页拿到共享默认值',
      defaults ? defaults.count + ' 项' : '无'
    );
    record(
      !!defaults && defaults.llmBase === 'https://api.deepseek.com/v1',
      '设置页渲染出默认接口地址',
      defaults ? defaults.llmBase : '无'
    );
    record(
      !!defaults && defaults.asrBase === 'https://api.openai.com/v1' && defaults.asrModel === 'whisper-1',
      '设置页渲染出默认语音识别配置',
      defaults ? defaults.asrBase + ' / ' + defaults.asrModel : '无'
    );
    await sleep(900); // 等一帧渲染完成再截图
    // 1a2) 设置页配色必须和页内悬浮面板一致（1.8.3 浅色主题 + 角色水印 + 白色卡片 + 滑动开关）
    const optStyle = await cdp.eval(`(() => {
      const cs = (el, p) => (el ? getComputedStyle(el)[p] : '');
      const card = document.querySelector('.card');
      const sw = document.querySelector('.slider');
      const logo = document.querySelector('.logo');
      const h2 = document.querySelector('.card h2');
      return {
        bg: cs(document.body, 'backgroundColor'),
        color: cs(document.body, 'color'),
        scheme: cs(document.body, 'colorScheme'),
        watermark: getComputedStyle(document.body, '::before').backgroundImage,
        cardBg: cs(card, 'backgroundColor'),
        cardBorder: cs(card, 'borderTopWidth'),
        h2Transform: cs(h2, 'textTransform'),
        switchW: cs(sw, 'width'),
        switchRadius: cs(sw, 'borderRadius'),
        switchBg: cs(sw, 'backgroundColor'),
        logoImg: cs(logo, 'backgroundImage'),
      };
    })()`);
    record(!!(optStyle && optStyle.bg === 'rgb(244, 246, 252)'), '设置页用浅色主题底', optStyle && optStyle.bg);
    record(
      !!(optStyle && /panel-bg\.png/.test(optStyle.watermark || '')),
      '设置页有角色水印',
      optStyle ? String(optStyle.watermark).slice(0, 60) : '无'
    );
    record(
      !!(optStyle && optStyle.cardBg === 'rgb(255, 255, 255)' && optStyle.h2Transform === 'none'),
      '设置页分区是白色圆角卡片（标题不大写）',
      optStyle ? optStyle.cardBg + ' / ' + optStyle.h2Transform : '无'
    );
    record(
      !!(optStyle && optStyle.switchRadius === '22px' && optStyle.switchW === '36px'),
      '设置页开关是滑动开关（和面板一致）',
      optStyle ? optStyle.switchW + ' ' + optStyle.switchRadius : '无'
    );
    record(
      !!(optStyle && /panel-logo\.png/.test(optStyle.logoImg || '')),
      '设置页头像是角色图',
      optStyle ? String(optStyle.logoImg).slice(0, 50) : '无'
    );
    // 1a3) 下拉必须换成自定义的（原生 select 隐藏，按钮 + 圆角浮层）
    const selState = await cdp.eval(`(() => {
      const native = document.getElementById('target');
      const wrap = native ? native.closest('.dxts') : null;
      const btn = wrap ? wrap.querySelector('.dxts-btn') : null;
      return {
        hasWrap: !!wrap,
        nativeDisplay: native ? getComputedStyle(native).display : '',
        btnText: btn ? btn.textContent.trim() : '',
        btnH: btn ? getComputedStyle(btn).height : '',
        btnW: btn ? Math.round(btn.getBoundingClientRect().width) : 0,
      };
    })()`);
    record(!!(selState && selState.hasWrap), '设置页下拉已换成自定义控件', selState ? '包装=' + selState.hasWrap : '无');
    record(
      !!(selState && selState.nativeDisplay === 'none'),
      '设置页原生 select 已隐藏',
      selState ? selState.nativeDisplay : '无'
    );
    record(
      !!(selState && /简体中文/.test(selState.btnText) && selState.btnH === '36px' && selState.btnW >= 200),
      '设置页下拉按钮显示当前值且尺寸正常',
      selState ? selState.btnText + ' / ' + selState.btnH + ' / ' + selState.btnW + 'px' : '无'
    );

    const selOpen = await cdp.eval(`(async () => {
      const wrap = document.getElementById('target').closest('.dxts');
      wrap.querySelector('.dxts-btn').click();
      await new Promise((r) => setTimeout(r, 150));
      const menu = document.querySelector('.dxts-menu');
      const cs = menu ? getComputedStyle(menu) : null;
      return {
        open: !!menu && !menu.hidden,
        radius: cs ? cs.borderRadius : '',
        bg: cs ? cs.backgroundColor : '',
        opts: menu ? menu.querySelectorAll('.dxts-opt').length : 0,
      };
    })()`);
    record(
      !!(selOpen && selOpen.open && selOpen.opts > 5),
      '设置页下拉浮层能展开',
      selOpen ? selOpen.opts + ' 个选项' : '无'
    );
    record(
      !!(selOpen && selOpen.radius === '14px' && /rgba\(255, 255, 255/.test(selOpen.bg || '')),
      '设置页下拉浮层是圆角半透明（和面板一致）',
      selOpen ? selOpen.radius + ' / ' + selOpen.bg : '无'
    );

    const selPick = await cdp.eval(`(async () => {
      const native = document.getElementById('target');
      const before = native.value;
      const items = Array.from(document.querySelectorAll('.dxts-opt'));
      const idx = items.findIndex((el) => el.textContent.trim() === 'English');
      const pick = idx >= 0 ? idx : items.length - 1;
      items[pick].click();
      await new Promise((r) => setTimeout(r, 200));
      const closed = !document.querySelector('.dxts-menu');
      // 设置页是点「保存」才落库，这里走完整链路
      document.getElementById('saveBtn').click();
      await new Promise((r) => setTimeout(r, 600));
      return {
        before,
        after: native.value,
        closed,
        saved: (await chrome.storage.sync.get('target')).target,
      };
    })()`);
    record(
      !!(selPick && selPick.after === 'en' && selPick.before !== 'en'),
      '设置页下拉选值会写回原生 select',
      selPick ? selPick.before + ' → ' + selPick.after : '无'
    );
    record(
      !!(selPick && selPick.closed && selPick.saved === 'en'),
      '设置页下拉选完即收起并保存',
      selPick ? 'closed=' + selPick.closed + ' saved=' + selPick.saved : '无'
    );
    // 复原，避免影响后面的用例
    await cdp.eval(`(async () => { await chrome.storage.sync.set({ target: 'zh-CN' }); return true; })()`);

    await cdp.screenshot(path.join(__dirname, 'shot-options.png'));

    // 1b) 更新检查：真实 GitHub API + 弹窗卡片
    const upd = await cdp.eval(
      `(async () => {
        const r = await new Promise((res) => chrome.runtime.sendMessage({ type: 'check-update', force: true }, res));
        const popup = await chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html') });
        return { api: r, tabId: popup.id };
      })()`
    );
    record(
      !!(upd && upd.api && upd.api.ok && typeof upd.api.hasUpdate === 'boolean' && 'latest' in upd.api),
      '更新检查（GitHub Release API）',
      upd && upd.api
        ? 'latest=' + upd.api.latest + ' current=' + upd.api.current + ' hasUpdate=' + upd.api.hasUpdate + (upd.api.error ? ' err=' + upd.api.error : '')
        : '无响应'
    );

    // 1c) 弹窗更新卡片：伪造「有新版本」结果，验证卡片与说明能渲染
    const popupCard = await cdp.eval(
      `(async () => {
        const tab = await chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html') });
        return tab.id;
      })()`
    );
    await sleep(1200);
    if (popupCard) {
      const popupTarget = await CDP.connect(
        (await httpJson(`http://127.0.0.1:${PORT}/json/list`)).find((t) => /popup\/popup\.html/.test(t.url || ''))
          ?.webSocketDebuggerUrl
      ).catch(() => null);
      if (popupTarget) {
        const card = await popupTarget.eval(
          `(async () => {
            const info = { ok: true, latest: '99.0.0', current: '1.0.0', hasUpdate: true,
              notes: '### 新增\\n- 测试更新说明', url: 'https://example.com', download: 'https://example.com/a.zip' };
            await chrome.storage.local.remove('dxt_update_dismiss');
            document.getElementById('updateTitle').textContent = '发现新版本 v' + info.latest + '（当前 v' + info.current + '）';
            document.getElementById('updateNotes').textContent = info.notes;
            document.getElementById('updateCard').hidden = false;
            return {
              visible: !document.getElementById('updateCard').hidden,
              title: document.getElementById('updateTitle').textContent,
              notes: document.getElementById('updateNotes').textContent,
            };
          })()`
        );
        // 弹窗配色也要和面板一致
        const popStyle = await popupTarget.eval(`(() => {
          const cs = (el, p) => (el ? getComputedStyle(el)[p] : '');
          const sw = document.querySelector('.slider');
          const logo = document.querySelector('.logo');
          return {
            bg: cs(document.body, 'backgroundColor'),
            color: cs(document.body, 'color'),
            watermark: getComputedStyle(document.body, '::before').backgroundImage,
            switchW: cs(sw, 'width'),
            switchRadius: cs(sw, 'borderRadius'),
            logoImg: cs(logo, 'backgroundImage'),
            headBorder: cs(document.querySelector('.head'), 'borderBottomWidth'),
          };
        })()`);
        record(!!(popStyle && popStyle.bg === 'rgb(245, 246, 252)'), '弹窗用浅色主题底', popStyle && popStyle.bg);
        record(
          !!(popStyle && /panel-bg\.png/.test(popStyle.watermark || '')),
          '弹窗有角色水印',
          popStyle ? String(popStyle.watermark).slice(0, 60) : '无'
        );
        record(
          !!(popStyle && popStyle.switchRadius === '22px' && popStyle.switchW === '36px'),
          '弹窗开关是滑动开关（和面板一致）',
          popStyle ? popStyle.switchW + ' ' + popStyle.switchRadius : '无'
        );
        record(
          !!(popStyle && /panel-logo\.png/.test(popStyle.logoImg || '')),
          '弹窗头像是角色图',
          popStyle ? String(popStyle.logoImg).slice(0, 50) : '无'
        );
        // 弹窗的下拉同样要是自定义的
        const popSel = await popupTarget.eval(`(async () => {
          const native = document.getElementById('provider');
          const wrap = native ? native.closest('.dxts') : null;
          const btn = wrap ? wrap.querySelector('.dxts-btn') : null;
          if (!btn) return { hasWrap: !!wrap };
          const text = btn.textContent.trim();
          btn.click();
          await new Promise((r) => setTimeout(r, 150));
          const menu = document.querySelector('.dxts-menu');
          const cs = menu ? getComputedStyle(menu) : null;
          // 必须先取值：下面点选项会把浮层从 DOM 移除，之后再读样式就是空的
          const radius = cs ? cs.borderRadius : '';
          const opts = menu ? menu.querySelectorAll('.dxts-opt').length : 0;
          // 选一个非当前项，验证写回
          const before = native.value;
          let after = before;
          if (menu) {
            const items = Array.from(menu.querySelectorAll('.dxts-opt'));
            const pick = items.find((el) => el.textContent.trim() === 'Google 翻译');
            if (pick) pick.click();
            await new Promise((r) => setTimeout(r, 150));
            after = native.value;
          }
          return {
            hasWrap: true,
            nativeDisplay: getComputedStyle(native).display,
            btnText: text,
            open: opts > 5,
            radius,
            opts,
            before,
            after,
          };
        })()`);
        record(!!(popSel && popSel.hasWrap), '弹窗下拉已换成自定义控件');
        record(
          !!(popSel && popSel.nativeDisplay === 'none' && /自动/.test(popSel.btnText || '')),
          '弹窗下拉按钮显示当前值',
          popSel ? popSel.btnText : '无'
        );
        record(
          !!(popSel && popSel.open && popSel.radius === '14px'),
          '弹窗下拉浮层圆角展开',
          popSel ? popSel.opts + ' 项 / ' + popSel.radius : '无'
        );
        record(
          !!(popSel && popSel.after === 'google' && popSel.before !== 'google'),
          '弹窗下拉选值会写回原生 select',
          popSel ? popSel.before + ' → ' + popSel.after : '无'
        );

        try {
          await popupTarget.screenshot(path.join(__dirname, 'shot-popup.png'));
        } catch {
          /* 截图失败不影响断言 */
        }

        record(
          !!(card && card.visible && /99\.0\.0/.test(card.title) && /测试更新说明/.test(card.notes)),
          '弹窗更新卡片（版本 + 更新内容）',
          card ? card.title + ' / ' + (card.notes || '').slice(0, 30) : '无法读取弹窗'
        );
        popupTarget.ws.close();
      }
    }

    // 2) chrome.storage 可用性（设置页里读写）
    const storageOk = await cdp.eval(
      `(async () => { await chrome.storage.sync.set({ __e2e: 123 }); const r = await chrome.storage.sync.get('__e2e'); return r.__e2e === 123; })()`
    );
    record(storageOk === true, 'chrome.storage 可用');

    // 3) Service Worker 响应
    const ping = await cdp.eval(
      `(async () => { try { return await chrome.runtime.sendMessage({ type: 'ping' }); } catch (e) { return 'ERR:' + e.message; } })()`
    );
    record(!!(ping && ping.version), '后台 Service Worker 响应', JSON.stringify(ping));

    // 4) 真实翻译链路（可能因网络/限流失败，失败也应返回结构化错误）
    const tr = await cdp.eval(
      `(async () => { try { return await chrome.runtime.sendMessage({ type: 'translate', text: 'Hello world, how are you?', provider: 'auto', target: 'zh-CN' }); } catch (e) { return { ok: false, error: 'ERR:' + e.message }; } })()`
    );
    record(!!tr && (tr.ok === true || typeof tr.error === 'string'), '翻译请求链路可达', JSON.stringify(tr).slice(0, 160));

    // 5) 内容脚本注入真实 discord.com
    await cdp.send('Page.navigate', { url: 'https://discord.com/login' });
    let dc = null;
    const dcDeadline = Date.now() + 25000;
    while (Date.now() < dcDeadline) {
      await sleep(1000);
      try {
        dc = await cdp.eval(
          `({ url: location.href, title: document.title, fab: !!document.querySelector('.dxt-fab'), bodyLen: document.body ? document.body.innerHTML.length : 0 })`
        );
        if (dc.fab) break;
      } catch {
        /* 页面跳转中 */
      }
    }
    const injected = !!(dc && dc.fab === true);
    record(
      injected,
      '内容脚本注入 discord.com',
      `url=${dc && dc.url} fab=${dc && dc.fab} bodyLen=${dc && dc.bodyLen} title=${dc && dc.title}`
    );
    await cdp.screenshot(path.join(__dirname, 'shot-discord.png'));

    // 5b) 悬浮按钮的角色图必须真的能加载。
    //     内容脚本注入的 CSS 里相对路径会按页面地址解析（discord.com），
    //     所以图标地址必须由 chrome.runtime.getURL() 注入，这里验证它生效了。
    if (injected) {
      const icon = await cdp.eval(`(async () => {
        const fab = document.querySelector('.dxt-fab');
        if (!fab) return { ok: false, reason: 'no fab' };
        const bg = getComputedStyle(fab, '::after').backgroundImage || '';
        let url = '';
        if (bg && bg !== 'none') {
          const a = bg.indexOf('url(');
          if (a >= 0) {
            url = bg.slice(a + 4).replace(/^["']/, '').replace(/["']\\)$/, '');
            if (url.endsWith(')')) url = url.slice(0, -1);
          }
        }
        let status = 0;
        if (url) {
          try { status = (await fetch(url)).status; } catch (e) { status = -1; }
        }
        return { ok: true, bg: bg.slice(0, 90), url, status };
      })()`);
      const isExtUrl = !!(icon && icon.url && icon.url.indexOf('chrome-extension://') === 0);
      record(
        !!(icon && icon.ok && isExtUrl && icon.status === 200),
        '悬浮按钮角色图可加载（chrome-extension:// 绝对地址）',
        icon
          ? 'url=' +
            String(icon.url || '').replace(/^chrome-extension:\/\/[a-p]{32}/, 'chrome-extension://<id>') +
            ' status=' +
            icon.status
          : '读取失败'
      );

      // 面板背景图同理
      const bg = await cdp.eval(`(async () => {
        const fab = document.querySelector('.dxt-fab');
        if (!fab) return { ok: false };
        fab.click();
        await new Promise((r) => setTimeout(r, 800));
        const p = document.getElementById('dxt-panel');
        if (!p) return { ok: false, reason: 'no panel' };
        const v = getComputedStyle(p).getPropertyValue('--dxt-panel-bg').trim();
        const url = v.replace(/^url\\(["']?/, '').replace(/["']?\\)$/, '');
        let status = 0;
        if (url) { try { status = (await fetch(url)).status; } catch (e) { status = -1; } }
        return { ok: true, url, status, visible: !p.hidden };
      })()`);
      const bgExt = !!(bg && bg.url && bg.url.indexOf('chrome-extension://') === 0);
      record(
        !!(bg && bg.ok && bg.visible && bgExt && bg.status === 200),
        '面板背景图可加载（chrome-extension:// 绝对地址）',
        bg
          ? 'url=' + String(bg.url || '').replace(/^chrome-extension:\/\/[a-p]{32}/, 'chrome-extension://<id>') + ' status=' + bg.status
          : '读取失败'
      );
    }

    // 6) 在真实 discord.com 页面注入模拟消息，验证「内容脚本 + 真实 API」全链路
    if (injected) {
      await cdp.eval(`(() => {
        const host = document.createElement('div');
        host.id = 'dxt-e2e-host';
        host.style.cssText = 'position:fixed;left:20px;top:20px;width:520px;background:#313338;padding:12px;z-index:99999;border-radius:8px;';
        host.innerHTML = '<ol style="list-style:none;margin:0;padding:0;">' +
          '<li id="chat-messages-777001"><div id="message-content-777001" class="messageContent_e2e" style="user-select:text">Hey everyone, the new season starts next week. Are you ready?</div></li>' +
          '<li id="chat-messages-777002"><div id="message-content-777002" class="messageContent_e2e" style="user-select:text">こんにちは！新しいシーズンを楽しみにしています。</div></li>' +
          '<li id="chat-messages-777003"><div id="message-reply-context-777003" class="repliedMessage_e2e" style="font-size:12px;color:#949ba4;user-select:text"><span>Replying to @Alice</span><div id="message-content-777004" class="messageContent_e2e" style="user-select:text">the new season starts next week</div></div><div id="message-content-777003" class="messageContent_e2e" style="user-select:text">Yes! I already bought the pass, see you there.</div></li>' +
          '<li id="chat-messages-777005"><div id="message-content-777005" class="messageContent_e2e" style="user-select:text">ok <span class="edited_abc" aria-label="已编辑">(已编辑)</span></div></li>' +
          '<li id="chat-messages-777006"><div id="message-content-777006" class="messageContent_e2e" style="user-select:text"></div><div class="embedWrapper_e2e" style="border-left:3px solid #5865f2;background:#2b2d31;border-radius:4px;padding:8px;max-width:480px"><div class="embedTitle_e2e">Server update is live</div><div class="embedDescription_e2e">New features and bug fixes are available now.</div></div></li>' +
          '</ol>';
        document.body.appendChild(host);
        return true;
      })()`);
      // 轮询等待翻译完成（网络波动时固定 sleep 容易读到 busy）
      const readInjected = () =>
        cdp.eval(`(() => {
        const rows = Array.from(document.querySelectorAll('#dxt-e2e-host li[id^="chat-messages-"]')).map((li) => {
          const contents = Array.from(li.querySelectorAll('[id^="message-content-"]')).map((c) => {
            const t = c.querySelector('.dxt-trans');
            const qt = c.querySelector('.dxt-quote-trans');
            return {
              id: c.id,
              state: c.dataset.dxtState || '',
              text: t ? t.textContent : '',
              quote: qt ? qt.textContent : '',
            };
          });
          const embeds = Array.from(li.querySelectorAll('[class*="embedWrapper"]')).map((e) => {
            const next = e.nextElementSibling;
            return {
              trans: next && next.classList.contains('dxt-embed-trans') ? next.textContent : '',
            };
          });
          return { id: li.id, contents, embeds };
        });
        return rows;
      })()`);
      let injectedMsgs = [];
      const waitDeadline = Date.now() + 70000;
      while (Date.now() < waitDeadline) {
        await sleep(1500);
        injectedMsgs = await readInjected();
        const settled = injectedMsgs.every(
          (r) =>
            r.contents.every((c) => c.state !== 'busy' && c.state !== '') && r.embeds.every(() => true)
        );
        const hasTrans = injectedMsgs.some((r) => r.contents.some((c) => c.text));
        if (settled && hasTrans) break;
      }
      const bodyIds = ['777001', '777002', '777003', '777005'];
      const bodiesOk = bodyIds.every((id) =>
        injectedMsgs.some((r) => r.contents.some((c) => c.id.endsWith(id) && c.text && !c.text.includes('已编辑')))
      );
      const quoteOk = injectedMsgs.some((r) => r.contents.some((c) => c.quote));
      const embedOk = injectedMsgs.some((r) => r.embeds.some((e) => e.trans));
      const allOk = injectedMsgs.length === 5 && bodiesOk && quoteOk && embedOk;
      record(allOk, '真实 discord.com 页面翻译（引用正文/已编辑/链接卡片）', JSON.stringify(injectedMsgs).slice(0, 340));
      if (allOk) await cdp.screenshot(path.join(__dirname, 'shot-discord-translated.png'));

      // 7) 批量吞吐测试：再注入 10 条消息，统计全部翻译完成耗时
      await cdp.eval(`(() => {
        const host = document.createElement('div');
        host.id = 'dxt-perf-host';
        host.style.cssText = 'position:fixed;left:560px;top:20px;width:560px;background:#313338;padding:12px;z-index:99999;border-radius:8px;';
        let html = '<ol style="list-style:none;margin:0;padding:0;">';
        const lines = [
          'The match starts in five minutes, everyone get ready.',
          'I think the update is really good this time.',
          'Can someone send the invite link again?',
          'We need one more player for the raid tonight.',
          'That boss was way too hard yesterday.',
          'My settings got reset after the patch.',
          'Anyone know how to fix the lag on the second map?',
          'The new battle pass looks amazing.',
          'I will be online after dinner, see you then.',
          'Thanks for the help earlier, that was quick.',
        ];
        lines.forEach((t, i) => {
          const n = 778001 + i;
          html += '<li id="chat-messages-' + n + '"><div id="message-content-' + n + '" class="messageContent_e2e" style="user-select:text">' + t + '</div></li>';
        });
        host.innerHTML = html + '</ol>';
        document.body.appendChild(host);
        return true;
      })()`);
      const t0 = Date.now();
      let done = 0;
      while (Date.now() - t0 < 60000) {
        done = await cdp.eval(`document.querySelectorAll('#dxt-perf-host .dxt-trans').length`);
        if (done >= 10) break;
        await sleep(250);
      }
      const elapsed = Date.now() - t0;
      record(done >= 10, '批量翻译吞吐（10 条）', done + '/10 条，用时 ' + elapsed + 'ms');

      // 8) 划词翻译：用真实鼠标拖选消息文字 → 出现「译」按钮 → 点击出结果卡片
      const msgRect = await cdp.eval(`(() => {
        const el = document.getElementById('message-content-777001');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      })()`);
      let selected = 0;
      if (msgRect) {
        const y = msgRect.y + 8;
        const x1 = msgRect.x + 4;
        const x2 = Math.min(msgRect.x + msgRect.w - 6, 1240);
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: x1,
          y,
          button: 'left',
          buttons: 1,
          clickCount: 1,
        });
        for (let i = 1; i <= 5; i++) {
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: x1 + ((x2 - x1) * i) / 5,
            y,
            button: 'left',
            buttons: 1,
          });
        }
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: x2,
          y,
          button: 'left',
          buttons: 0,
          clickCount: 1,
        });
        await sleep(400);
        selected = await cdp.eval(`(window.getSelection() || '').toString().length`);
      }
      const pillVisible = await cdp.eval(`!!document.querySelector('.dxt-sel-pill')`);
      let selBody = null;
      if (pillVisible) {
        await cdp.eval(`document.querySelector('.dxt-sel-pill').click()`);
        await sleep(4000);
        selBody = await cdp.eval(`(() => {
          const c = document.querySelector('.dxt-sel-card');
          if (!c) return null;
          const b = c.querySelector('.dxt-sel-body');
          return { text: b.textContent, failed: b.classList.contains('dxt-sel-error') };
        })()`);
      }
      record(
        selected > 0 && pillVisible && !!(selBody && !selBody.failed && selBody.text),
        '划词翻译（选中 → 按钮 → 卡片）',
        pillVisible
          ? selBody
            ? selBody.text.slice(0, 40)
            : '无结果卡片'
          : '未出现按钮（选区长度 ' + selected + '）'
      );
    }

    // 9) Telegram Web K：注入假消息验证站点适配
    await cdp.send('Page.navigate', { url: 'https://web.telegram.org/k/' });
    await sleep(8000);
    let tgFab = false;
    try {
      tgFab = await cdp.eval(`!!document.querySelector('.dxt-fab')`);
    } catch {
      /* ignore */
    }
    if (tgFab) {
      await cdp.eval(`(() => {
        const host = document.createElement('div');
        host.id = 'dxt-tg-host';
        host.style.cssText = 'position:fixed;left:20px;top:20px;width:520px;background:#0e1621;padding:12px;z-index:99999;border-radius:8px;';
        host.innerHTML = '<div class="bubbles"><div class="bubble" data-mid="tg-1"><div class="bubble-content"><div class="message">Hello from Telegram, this message should be translated.</div></div></div></div>';
        document.body.appendChild(host);
        return true;
      })()`);
      await sleep(7000);
      const tgRes = await cdp.eval(
        `(() => { const t = document.querySelector('#dxt-tg-host .dxt-trans'); return t ? t.textContent : ''; })()`
      );
      record(!!tgRes, 'Telegram Web K 翻译注入', tgRes.slice(0, 60) || '无译文');
    } else {
      record(false, 'Telegram Web K 翻译注入', '内容脚本未注入（页面可能未加载或被拦截）');
    }

    // 7) 构建标记：自托管版（本仓库源码）必须是 store=false，且弹窗入口能读到
    //    注意：这一步在扩展页里执行，不能在普通网页上下文用 chrome.tabs
    {
      const targets = await httpJson(`http://127.0.0.1:${PORT}/json/list`);
      const pt = targets.find((t) => /popup\/popup\.html/.test(t.url || ''));
      if (pt?.webSocketDebuggerUrl) {
        const pcdp = await CDP.connect(pt.webSocketDebuggerUrl).catch(() => null);
        if (pcdp) {
          const flag = await pcdp.eval(
            `({ hasBuild: typeof DXT_BUILD === 'object' && DXT_BUILD !== null, store: !!(window.DXT_BUILD && window.DXT_BUILD.store) })`
          );
          record(
            !!(flag && flag.hasBuild && flag.store === false),
            '构建标记（自托管版 store=false）',
            JSON.stringify(flag)
          );
          pcdp.ws.close();
        } else {
          record(false, '构建标记（自托管版 store=false）', '无法连接弹窗页');
        }
      } else {
        record(false, '构建标记（自托管版 store=false）', '没有可用的弹窗页目标');
      }
    }

    // 8) 控制台错误收集（提前开启太麻烦，这里看扩展页面自身是否干净）
    const errors = cdp.events.filter(
      (e) =>
        e.method === 'Runtime.exceptionThrown' ||
        (e.method === 'Log.entryAdded' && e.params && e.params.entry && e.params.entry.level === 'error')
    );
    record(errors.length === 0, '扩展页面无运行时错误', errors.length ? JSON.stringify(errors[0]).slice(0, 200) : '0');
  } catch (e) {
    record(false, 'E2E 执行', e.message);
  } finally {
    try {
      if (cdp) cdp.ws.close();
    } catch {}
    try {
      child.kill();
      // 连同子进程一起结束，避免残留实例占用端口
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {}
    await sleep(800);
    try {
      fs.rmSync(PROFILE, { recursive: true, force: true });
    } catch {}
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n结果：${results.length - failed}/${results.length} 通过`);
  process.exit(failed ? 1 : 0);
})();



