/* 输入框、引用与消息节点复用的回归测试
 *
 * 1) 面板里的设置输入框不能被当成消息输入框 ——
 *    否则在「Claude 模型」这类字段里按回车会触发发送前翻译、把内容改写掉。
 * 2) 引用区取原文时不能把我们的译文当成原文 ——
 *    否则 diagnostics 的 quotes[].text 会混进「译 …」，严重时会二次翻译。
 *
 * 用法：node tools/test-composer-safety.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9881 + (process.pid % 40);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-cs-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(d));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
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
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => resolve(new CDP(ws)));
      ws.addEventListener('error', () => reject(new Error('WebSocket 连接失败')));
    });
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
      }, 20000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || '求值异常');
    return r.result.value;
  }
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
      '--remote-debugging-port=' + PORT,
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      '--window-size=1200,900',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );

  let cdp = null;
  try {
    const deadline = Date.now() + 25000;
    let page = null;
    while (Date.now() < deadline) {
      try {
        const list = await httpJson(`http://127.0.0.1:${PORT}/json/list`);
        page = list.find((t) => t.type === 'page');
        if (page) break;
      } catch {
        /* 还没起来 */
      }
      await sleep(300);
    }
    if (!page) throw new Error('浏览器没有就绪');

    cdp = await CDP.connect(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1200,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    /* ---------------- 1. 面板输入框按回车 ---------------- */
    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-discord.html').replace(/\\/g, '/'),
    });
    await sleep(2400);

    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ enabled: true, outgoingEnabled: true, outgoingTarget: 'en' });
      return true;
    })()`);
    await sleep(500);

    const panelEnter = await cdp.eval(`(async () => {
      document.querySelector('.dxt-fab').click();
      await new Promise((r) => setTimeout(r, 700));
      const input = document.querySelector('#dxt-panel [data-k="llmModel"]');
      if (!input) return { ok: false, reason: 'no input' };
      input.focus();
      input.value = 'claude-3-5-haiku-latest';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      // 用「翻译请求数有没有增加」判断是否误触发：
      // 只看输入框的值不可靠 —— 面板会因为 storage 变化而重建，值看起来像没变
      const before = window.__DXT_MOCK__.translateCalls();
      // defaultPrevented 是最直接的判据：发送前翻译会 preventDefault 吞掉这次回车。
      // 只看输入框的值不可靠 —— 面板会因 storage 变化而重建，值看起来像没变。
      const ev = new KeyboardEvent('keydown', {
        key: 'Enter', keyCode: 13, bubbles: true, cancelable: true,
      });
      input.dispatchEvent(ev);
      await new Promise((r) => setTimeout(r, 1500));
      const after = window.__DXT_MOCK__.translateCalls();
      const node = document.querySelector('#dxt-panel [data-k="llmModel"]');
      return {
        ok: true,
        value: node ? node.value : '(gone)',
        before,
        after,
        prevented: ev.defaultPrevented,
      };
    })()`);

    record(!!(panelEnter && panelEnter.ok), '面板能打开并找到设置输入框', panelEnter ? panelEnter.reason || 'ok' : '无');
    record(
      !!(panelEnter && panelEnter.prevented === false),
      '面板输入框里的回车不被拦截',
      panelEnter ? 'defaultPrevented=' + panelEnter.prevented : '无'
    );
    record(
      !!(panelEnter && panelEnter.after === panelEnter.before),
      '面板输入框里按回车不会触发翻译',
      panelEnter ? '请求数 ' + panelEnter.before + ' → ' + panelEnter.after : '无'
    );
    record(
      !!(panelEnter && panelEnter.value === 'claude-3-5-haiku-latest'),
      '面板输入框内容没被改写',
      panelEnter ? '内容=' + panelEnter.value : '无'
    );

    // 诊断里的 composer 也不能指向面板自己的输入框
    const diagDiscord = await cdp.eval(`(() => {
      let out = null;
      chrome._onMessage({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out && out.outgoing ? out.outgoing : null;
    })()`);
    // 没有真实消息输入框时 composer 为 null 也算正确；只要不是面板输入框即可
    record(
      !!(diagDiscord && (!diagDiscord.composer || !/dxt-p-/.test(diagDiscord.composer.cls || ''))),
      '诊断的 composer 不会指向面板输入框',
      diagDiscord && diagDiscord.composer ? diagDiscord.composer.cls || '(无 class)' : '未识别输入框（正确）'
    );

    /* ---------------- 2. 引用区取原文不含自家译文 ---------------- */
    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-fluxer.html').replace(/\\/g, '/'),
    });
    await sleep(2600);

    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ enabled: true, channelTranslate: false, target: 'zh-CN' });
      return true;
    })()`);
    await sleep(2600);

    const quote = await cdp.eval(`(() => {
      let out = null;
      chrome._onMessage({ type: 'diagnose' }, {}, (r) => { out = r; });
      const d = out || {};
      const quotes = (d.quotes || []).map((q) => ({ text: q.text || '', trans: q.trans || '' }));
      return {
        total: quotes.length,
        translated: quotes.filter((q) => q.trans).length,
        // 取原文里不应该出现我们注入的「译」标记或译文块
        polluted: quotes.filter((q) => /译\\s/.test(q.text)).map((q) => q.text.slice(0, 60)),
        sample: quotes[0] ? quotes[0].text.slice(0, 60) : '',
      };
    })()`);

    record(!!(quote && quote.total > 0), 'Fluxer 引用区被识别', quote ? quote.total + ' 条' : '无');
    record(!!(quote && quote.translated > 0), '引用区被翻译', quote ? quote.translated + ' 条' : '无');
    record(
      !!(quote && quote.polluted.length === 0),
      '引用区取原文时不包含自家译文',
      quote ? (quote.polluted.length ? quote.polluted.join(' | ') : '干净') : '无'
    );

    // 在真实 DOM 上验证两套 Telegram 选择器、作者名和整行复用。
    for (const site of ['a', 'k']) {
      const url = require('node:url').pathToFileURL(path.join(ROOT, 'test', 'mock-telegram-' + site + '.html'));
      await cdp.send('Page.navigate', { url: url.href });
      const waitFor = async (expr) => {
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          try { if (await cdp.eval(expr)) return true; } catch { /* 正在切换页面 */ }
          await sleep(80);
        }
        return false;
      };
      const label = 'Telegram ' + site.toUpperCase();
      const selector = site === 'a' ? '#message-2001 .message-content' : '[data-mid="1001"] .message';
      const row = 'document.querySelector(' + JSON.stringify(selector) + ')';
      record(await waitFor(row + '?.querySelector(".dxt-trans")'), label + ' 首屏显示译文');
      await cdp.eval(`(() => {
        const root = ${row};
        root.innerHTML = '<span class="sender-name">Ann</span><span class="test-body">Announcement for all readers</span>';
      })()`);
      const translated = row + '?.querySelector(".dxt-trans")?.textContent || ""';
      record(await waitFor('/Announcement for all readers/.test(' + translated + ') && !/AnnAnn/.test(' + translated + ')'),
        label + ' 不把作者名当成正文前缀删除');
      await cdp.eval(`(() => {
        const root = ${row};
        const item = root.closest('[data-mid], [data-message-id]');
        const parent = item.parentElement;
        item.remove();
        root.querySelector('.test-body').textContent = 'Edited while detached';
        parent.appendChild(item);
      })()`);
      record(await waitFor('/Edited while detached/.test(' + translated + ') && ' +
        row + '.querySelectorAll(".dxt-trans").length === 1'), label + ' 虚拟列表重挂后只保留新译文');
      await cdp.eval(`(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        ${row}.querySelector('.test-body').textContent = 'Updated after page restore';
      })()`);
      record(await waitFor('/Updated after page restore/.test(' + translated + ')'), label + ' 返回缓存页面后仍能翻译');
    }
  } catch (e) {
    record(false, '自家 UI 污染测试', e.message);
  } finally {
    try {
      cdp?.ws.close();
    } catch {
      /* ignore */
    }
    child.kill();
    await sleep(400);
    try {
      fs.rmSync(PROFILE, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n结果：${results.length - failed}/${results.length} 通过`);
  process.exit(failed ? 1 : 0);
})();
