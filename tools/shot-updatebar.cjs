/* 渲染「有新版本」提示条并截图（用于视觉检查）
 *
 * 用法：node tools/shot-updatebar.cjs
 * 产物：store/shot-updatebar.png
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9800 + (process.pid % 150);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-ub-'));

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
  async shot(file, clip) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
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
      '--window-size=1280,800',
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
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test/mock-discord.html').replace(/\\/g, '/'),
    });
    await sleep(2600);

    // mock 页的 check-update 固定返回 9.9.9 且 hasUpdate=true，
    // 内容脚本会在 3 秒后自动弹提示条，这里等它出现
    const info = await cdp.eval(`(async () => {
      const waitFor = async (ms) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          const b = document.getElementById('dxt-update-bar');
          if (b) return b;
          await new Promise((r) => setTimeout(r, 200));
        }
        return null;
      };
      const bar = await waitFor(12000);
      if (!bar) return { ok: false, reason: 'bar did not appear' };
      const r = bar.getBoundingClientRect();
      return { ok: true, rect: { x: r.left, y: r.top, w: r.width, h: r.height },
               bg: getComputedStyle(bar).backgroundColor,
               color: getComputedStyle(bar).color,
               title: bar.querySelector('strong') ? bar.querySelector('strong').textContent : '' };
    })()`);
    console.log('update bar:', JSON.stringify(info));

    if (info && info.ok) {
      const pad = 24;
      await cdp.shot(path.join(ROOT, 'store', 'shot-updatebar.png'), {
        x: Math.max(0, info.rect.x - pad),
        y: Math.max(0, info.rect.y - pad),
        width: info.rect.w + pad * 2,
        height: info.rect.h + pad * 2,
        scale: 2,
      });
      console.log('已保存 store/shot-updatebar.png');
    }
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
})().catch((e) => {
  console.error('失败：', e.message);
  process.exit(1);
});
