/* 量化 MutationObserver 回调里的 DOM 扫描开销
 *
 * 做法：把 Element.prototype.querySelectorAll / Element.prototype.matches /
 * Element.prototype.closest 包一层计数，打开模拟页跑固定时长，看调用次数。
 * 用来对比优化前后「每个变更批次白跑多少次选择器」。
 *
 * 用法：node tools/bench-mutation.cjs [mock 文件名]
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9901 + (process.pid % 40);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-bm-'));
const MOCK = process.argv[2] || 'mock-youtube.html';
const RUN_MS = 6000;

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

    // 先装计数器，再导航（content script 在 document_idle 注入，计数要在它之前生效）
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        (() => {
          const c = { qsa: 0, matches: 0, closest: 0, batches: 0 };
          window.__dxtCount = c;
          const EP = Element.prototype;
          const qsa = EP.querySelectorAll;
          const mt = EP.matches;
          const cl = EP.closest;
          EP.querySelectorAll = function (sel) { c.qsa++; return qsa.call(this, sel); };
          EP.matches = function (sel) { c.matches++; return mt.call(this, sel); };
          EP.closest = function (sel) { c.closest++; return cl.call(this, sel); };
          const MO = window.MutationObserver;
          const origObserve = MO.prototype.observe;
          MO.prototype.observe = function (...a) {
            if (this.__dxtWrapped) return origObserve.apply(this, a);
            this.__dxtWrapped = true;
            const self = this;
            const cb = this._dxtCb;
            return origObserve.apply(this, a);
          };
          // 统计批次：包装构造函数
          window.MutationObserver = function (fn) {
            const wrapped = function (muts, obs) {
              c.batches++;
              return fn(muts, obs);
            };
            return new MO(wrapped);
          };
          window.MutationObserver.prototype = MO.prototype;
        })();
      `,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', MOCK).replace(/\\/g, '/'),
    });
    await sleep(2500); // 等 content script 起来、首屏翻译跑完

    // 从零开始计
    await cdp.eval(`(() => { const c = window.__dxtCount; c.qsa = 0; c.matches = 0; c.closest = 0; c.batches = 0; return true; })()`);

    // 制造持续的 DOM 变更（模拟聊天/字幕不断刷新）
    await cdp.eval(`(() => {
      const host = document.querySelector('#chat-pane') || document.body;
      window.__dxtChurn = setInterval(() => {
        const d = document.createElement('div');
        d.textContent = 'churn ' + Math.random().toString(36).slice(2, 8);
        d.className = 'churn';
        host.appendChild(d);
        if (host.children.length > 60) host.firstElementChild && host.firstElementChild.remove();
      }, 120);
      return true;
    })()`);

    await sleep(RUN_MS);

    const r = await cdp.eval(`(() => {
      clearInterval(window.__dxtChurn);
      const c = window.__dxtCount;
      return { ...c, secs: ${RUN_MS / 1000} };
    })()`);

    const per = (n) => (n / r.secs).toFixed(1);
    console.log(`模拟页：${MOCK}  统计时长：${r.secs}s`);
    console.log(`  MutationObserver 批次：${r.batches}  (${per(r.batches)}/s)`);
    console.log(`  querySelectorAll   ：${r.qsa}  (${per(r.qsa)}/s)`);
    console.log(`  matches            ：${r.matches}  (${per(r.matches)}/s)`);
    console.log(`  closest            ：${r.closest}  (${per(r.closest)}/s)`);
    console.log(`  合计选择器调用      ：${r.qsa + r.matches + r.closest}  (${per(r.qsa + r.matches + r.closest)}/s)`);
  } catch (e) {
    console.error('ERR', e.message);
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
})();
