/* 用真实 Edge 渲染商店截图（1280x800，商店要求的两种尺寸之一）
 *
 * 截图对象是仓库里的 mock 页面：它们加载真实的 content.css / content.js，
 * 用 harness.js 把翻译接口换成固定结果，因此画面和真实站点上的译文块一致，
 * 但不含任何真实用户数据。
 *
 * 用法：
 *   node tools/gen-store-shots.cjs            # 无头渲染
 *   E2E_HEADFUL=1 node tools/gen-store-shots.cjs  # 想看着它跑
 *
 * 产物：store/shot-1-discord.png … shot-N.png
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'store');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9400 + (process.pid % 300);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-shot-'));
const W = 1280;
const H = 800;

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
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }
}

const PAGES = [
  {
    file: 'test/mock-discord.html',
    out: 'shot-1-discord.png',
    zoom: 1,
    // 截图里不该出现测试台按钮、更新提示条和「故意失败」的用例消息
    hideText: ['TRIGGER_FAIL'],
  },
  { file: 'test/mock-telegram-k.html', out: 'shot-2-telegram.png', zoom: 1.34 },
  { file: 'test/mock-fluxer.html', out: 'shot-3-fluxer.png', zoom: 1.22 },
  { file: 'test/options-preview.html', out: 'shot-4-options.png', zoom: 1, isOptions: true },
  {
    file: 'test/mock-discord.html',
    out: 'shot-5-panel.png',
    zoom: 1,
    hideText: ['TRIGGER_FAIL'],
    // 点悬浮按钮打开页内设置面板后再截图
    openPanel: true,
  },
];

(async () => {
  if (!fs.existsSync(EDGE)) {
    console.error('找不到 Edge：' + EDGE);
    process.exit(1);
  }
  fs.mkdirSync(OUT, { recursive: true });

  const child = spawn(
    EDGE,
    [
      '--user-data-dir=' + PROFILE,
      '--remote-debugging-port=' + PORT,
      ...(process.env.E2E_HEADFUL ? [] : ['--headless=new']),
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      '--allow-file-access-from-files',
      `--window-size=${W},${H}`,
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );
  child.on('error', (e) => console.error('Edge 启动失败:', e.message));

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
      width: W,
      height: H,
      deviceScaleFactor: 1,
      mobile: false,
    });

    for (const p of PAGES) {
      const url = 'file:///' + path.join(ROOT, p.file).replace(/\\/g, '/');
      await cdp.send('Page.navigate', { url });
      await sleep(2600); // 等 harness 的翻译结果渲染出来

      // 隐藏测试台按钮条 + 去掉滚动条痕迹
      await cdp.eval(`(() => {
        const css = document.createElement('style');
        css.textContent = ${JSON.stringify(
          'html,body{overflow:hidden!important}::-webkit-scrollbar{display:none!important}' +
            // 自更新提示条是自托管版才有的东西，商店截图里不该出现；
            // 用 CSS 常驻隐藏，避免它在脚本移除之后又被异步插入
            '#dxt-update-bar{display:none!important}'
        )};
        document.head.appendChild(css);
        document.querySelectorAll('.toolbar').forEach((t) => t.remove());
        document.getElementById('dxt-update-bar')?.remove();
        document.getElementById('dxt-toast')?.remove();
        // 去掉「故意失败」之类的测试用例消息
        for (const s of ${JSON.stringify(p.hideText || [])}) {
          for (const el of document.querySelectorAll('li, div[data-flx-message-id]')) {
            if (el.textContent.includes(s)) el.remove();
          }
        }
        window.scrollTo(0, 0);
        return true;
      })()`);
      await sleep(600);

      // 商店截图要能看清译文：小屏 mock 放大一点，但仍按 1280x800 输出
      if (p.zoom && p.zoom !== 1) {
        await cdp.eval(`(() => {
          document.documentElement.style.zoom = ${JSON.stringify(String(p.zoom))};
          return true;
        })()`);
        await sleep(300);
      }

      // 需要展示页内设置面板的截图：点悬浮按钮打开它
      if (p.openPanel) {
        await cdp.eval(`(async () => {
          const fab = document.querySelector('.dxt-fab');
          if (fab) fab.click();
          await new Promise((r) => setTimeout(r, 700));
          const det = document.querySelector('.dxt-p-details');
          if (det) det.open = true;
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
        await sleep(500);
      }

      const n = await cdp.eval(
        `document.querySelectorAll('.dxt-trans').length`
      );
      await cdp.shot(path.join(OUT, p.out));
      console.log(`✓ ${p.out}  (译文块 ${n} 个)`);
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
      /* Windows 上偶发占用，忽略 */
    }
  }
})().catch((e) => {
  console.error('截图失败：', e.message);
  process.exit(1);
});
