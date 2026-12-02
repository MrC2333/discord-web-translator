/* 拖动悬浮按钮的自动化验证：默认右上角 → 拖到左下 → 松手吸附 → 刷新后记住位置
 *
 * 用法：node tools/test-fab-drag.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9550 + (process.pid % 200);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-drag-'));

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
  async mouse(type, x, y) {
    await this.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    });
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
      '--window-size=1280,800',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );

  let cdp = null;
  const url = 'file:///' + path.join(ROOT, 'test/mock-discord.html').replace(/\\/g, '/');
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

    async function open() {
      await cdp.send('Page.navigate', { url });
      await sleep(2600);
      return cdp.eval(`(() => {
        const f = document.querySelector('.dxt-fab');
        if (!f) return null;
        const r = f.getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
                 custom: f.dataset.dxtPos === '1', vw: innerWidth, vh: innerHeight };
      })()`);
    }

    // 1) 默认位置：右上角
    const def = await open();
    if (!def) throw new Error('没有悬浮按钮');
    record(
      def.x + def.w > def.vw - 40 && def.y < 140 && !def.custom,
      '默认位于右上角',
      `left=${def.x} top=${def.y} vw=${def.vw}`
    );

    // 2) 拖动到左侧中部
    const fromX = def.x + def.w / 2;
    const fromY = def.y + def.h / 2;
    await cdp.mouse('mouseMoved', fromX, fromY);
    await cdp.mouse('mousePressed', fromX, fromY);
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      await cdp.mouse('mouseMoved', fromX + (200 - fromX) * t, fromY + (400 - fromY) * t);
      await sleep(24);
    }
    await cdp.mouse('mouseReleased', 200, 400);
    await sleep(500);

    const moved = await cdp.eval(`(() => {
      const f = document.querySelector('.dxt-fab');
      const r = f.getBoundingClientRect();
      const panel = document.getElementById('dxt-panel');
      return { x: Math.round(r.left), y: Math.round(r.top), custom: f.dataset.dxtPos === '1',
               panelClosed: !panel || panel.hidden };
    })()`);
    record(moved.custom && moved.x <= 16 && Math.abs(moved.y - 400) < 40, '鼠标拖动改变位置并吸附到左边缘', JSON.stringify(moved));
    record(moved.panelClosed, '拖动不会误触打开面板');

    // 3) 位置被记住（storage.local）
    const saved = await cdp.eval(`(async () => {
      const r = await chrome.storage.sync.get('dxt_fab_pos');
      return r.dxt_fab_pos || null;
    })()`);
    record(!!saved && typeof saved.x === 'number', '位置已写入 storage.sync', JSON.stringify(saved));

    // 4) 重新加载页面后位置保持
    const again = await open();
    record(
      again && again.custom && Math.abs(again.x - (saved.x || 0)) <= 1 && Math.abs(again.y - (saved.y || 0)) <= 1,
      '刷新后位置保持',
      JSON.stringify(again)
    );

    // 5) 单击仍是打开面板（不是拖动）
    const cx = again.x + again.w / 2;
    const cy = again.y + again.h / 2;
    await cdp.mouse('mouseMoved', cx, cy);
    await cdp.mouse('mousePressed', cx, cy);
    await cdp.mouse('mouseReleased', cx, cy);
    await sleep(800);
    const panelOpen = await cdp.eval(
      `(() => { const p = document.getElementById('dxt-panel'); return !!p && !p.hidden; })()`
    );
    record(panelOpen === true, '单击仍能打开设置面板');

    // 6) 关掉吸附后，松手停在中途而不是贴边
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.eval(`(async () => { await chrome.storage.sync.set({ fabSnap: false }); return true; })()`);
    const before = await open();
    await cdp.eval(`(async () => { await chrome.storage.sync.set({ fabSnap: false }); return true; })()`);
    await sleep(400);
    const f2 = await cdp.eval(`(() => {
      const f = document.querySelector('.dxt-fab');
      const r = f.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    })()`);
    const sx = f2.x + f2.w / 2;
    const sy = f2.y + f2.h / 2;
    await cdp.mouse('mouseMoved', sx, sy);
    await cdp.mouse('mousePressed', sx, sy);
    for (let i = 1; i <= 10; i++) {
      await cdp.mouse('mouseMoved', sx + (600 - sx) * (i / 10), sy + (380 - sy) * (i / 10));
      await sleep(24);
    }
    await cdp.mouse('mouseReleased', 600, 380);
    await sleep(500);
    const noSnap = await cdp.eval(`(() => {
      const f = document.querySelector('.dxt-fab');
      const r = f.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top) };
    })()`);
    record(
      Math.abs(noSnap.x - 600) < 60,
      '关闭吸附后停在松手位置（不贴边）',
      JSON.stringify(noSnap)
    );
    // 恢复默认
    await cdp.eval(`(async () => { await chrome.storage.sync.set({ fabSnap: true }); return true; })()`);

    // 7) 位置不会跑到视口外：把窗口缩到很小
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 420,
      height: 340,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(600);
    const shrunk = await cdp.eval(`(() => {
      const f = document.querySelector('.dxt-fab');
      const r = f.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight };
    })()`);
    record(
      shrunk.x >= 0 && shrunk.y >= 0 && shrunk.x + shrunk.w <= shrunk.vw && shrunk.y + shrunk.h <= shrunk.vh,
      '窗口变小时按钮仍在可视区内',
      JSON.stringify(shrunk)
    );
  } catch (e) {
    record(false, '拖动测试', e.message);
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
