/* 页内设置面板的视觉检查：打开 mock 页 → 点悬浮按钮 → 截图
 *
 * 用法：node tools/shot-panel.cjs [页面] [输出文件]
 *   默认：test/mock-discord.html → store/shot-panel.png
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9500 + (process.pid % 200);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-panel-'));
const PAGE = process.argv[2] || 'test/mock-discord.html';
const OUT = path.resolve(ROOT, process.argv[3] || 'store/shot-panel.png');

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
      }, 30000);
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
  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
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

    await cdp.send('Page.navigate', { url: 'file:///' + path.join(ROOT, PAGE).replace(/\\/g, '/') });
    await sleep(2800);

    // 点悬浮按钮打开面板
    const opened = await cdp.eval(`(async () => {
      const fab = document.querySelector('.dxt-fab');
      if (!fab) return { ok: false, reason: 'no fab' };
      fab.click();
      await new Promise((r) => setTimeout(r, 600));
      const p = document.getElementById('dxt-panel');
      return { ok: !!p && !p.hidden, sections: p ? p.querySelectorAll('.dxt-p-row').length : 0 };
    })()`);
    console.log('面板打开:', JSON.stringify(opened));

    // 展开「更多设置」再截一张
    await cdp.eval(`(() => {
      const d = document.querySelector('.dxt-p-details');
      if (d) d.open = true;
      document.getElementById('dxt-panel')?.scrollIntoView();
      return true;
    })()`);
    await sleep(400);

    await cdp.shot(OUT);
    console.log('已保存', path.relative(ROOT, OUT));

    await cdp.eval(`(() => { const d = document.querySelector('.dxt-p-details'); if (d) d.open = false; return true; })()`);
    await sleep(300);
    await cdp.shot(OUT.replace(/\.png$/, '-basic.png'));
    console.log('已保存', path.relative(ROOT, OUT.replace(/\.png$/, '-basic.png')));

    // 滚到面板底部，展示「复制诊断 / 检查更新 / 版本号」
    await cdp.eval(`(() => {
      const b = document.querySelector('.dxt-p-body');
      if (b) b.scrollTop = b.scrollHeight;
      return true;
    })()`);
    await sleep(400);
    await cdp.shot(OUT.replace(/\.png$/, '-bottom.png'));
    console.log('已保存', path.relative(ROOT, OUT.replace(/\.png$/, '-bottom.png')));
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
