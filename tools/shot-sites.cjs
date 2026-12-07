/* 生成 Fluxer / Twitch / YouTube 的展示截图
 *
 * 这三家站点都需要登录或受网络限制，无法在自动环境里抓真实页面，
 * 所以用仓库内按真实 DOM 结构搭建的展示页（test/mock-*.html）来出图。
 * 译文样式、选择器、渲染位置与真实站点一致。
 *
 * 用法：node tools/shot-sites.cjs
 * 产物：docs/fluxer-demo.png / docs/twitch-demo.png / docs/youtube-demo.png
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9988 + (process.pid % 60);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-shot-'));
const SCALE = 2; // 2 倍图，README 里更清晰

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
      }, 25000);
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

/** 每个站点：展示页、视口尺寸、要截的元素选择器、输出文件名 */
const TARGETS = [
  // Fluxer 带左侧频道栏，整页裁切（消息区）
  { name: 'Fluxer', file: 'mock-fluxer.html', width: 900, height: 850, clip: null, out: 'docs/fluxer-demo.png' },
  // 同一页里的论坛帖子列表单独出一张
  { name: 'Fluxer 帖子', file: 'mock-fluxer.html', width: 900, height: 900, clip: '#forum-list', out: 'docs/fluxer-forum-demo.png' },
  { name: 'Twitch', file: 'mock-twitch.html', width: 420, height: 400, clip: '#chat', out: 'docs/twitch-demo.png' },
  { name: 'YouTube', file: 'mock-youtube-light.html', width: 420, height: 340, clip: '#chat', out: 'docs/youtube-demo.png' },
  // 主播字幕条：需要先打开开关，等字幕稳定后出图
  { name: 'YouTube 字幕', file: 'mock-youtube-caption.html', width: 1000, height: 500, clip: null, out: 'docs/youtube-subtitle-demo.png', subtitle: true },
];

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
      '--font-render-hinting=none',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );

  let cdp = null;
  let failed = 0;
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

    for (const t of TARGETS) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: t.width,
        height: t.height,
        deviceScaleFactor: SCALE,
        mobile: false,
      });
      await cdp.send('Page.navigate', {
        url: 'file:///' + path.join(ROOT, 'test', t.file).replace(/\\/g, '/'),
      });
      if (t.subtitle) {
        // 先等 harness 就绪（chrome.storage 由它提供），再打开字幕开关
        await sleep(1400);
        await cdp.eval(`(async () => {
          await chrome.storage.sync.set({ subtitleEnabled: true, subtitleShowOriginal: true });
          return true;
        })()`);
        await sleep(3200);
      } else {
        await sleep(3600); // 等内容脚本翻完
      }

      // 截图前先藏掉「发现新版本」提示条，免得抢镜
      await cdp.eval(`(() => {
        const st = document.createElement('style');
        // 更新提示条会抢镜；悬浮按钮在这里会压住译文（别处截图已有），一并藏掉
        st.textContent =
          '#dxt-update-bar{display:none !important}' +
          '.dxt-fab{display:none !important}' +
          '#hint{display:none !important}';
        document.head.appendChild(st);
        return true;
      })()`);
      await sleep(200);

      const info = await cdp.eval(`(() => {
        const sel = ${JSON.stringify(t.clip)};
        const el = sel ? document.querySelector(sel) : null;
        const r = el ? el.getBoundingClientRect() : { x: 0, y: 0, width: innerWidth, height: innerHeight };
        return {
          x: Math.round(r.x), y: Math.round(r.y),
          width: Math.round(r.width), height: Math.round(r.height),
          // 字幕条不是 .dxt-trans，单独算一处，否则字幕图会被误判成「没有译文」
          translated:
            document.querySelectorAll('.dxt-trans').length +
            (document.querySelector('#dxt-subtitle.dxt-sub-visible') ? 1 : 0),
        };
      })()`);

      if (!info) {
        console.log('✗ ' + t.name + '：找不到 ' + t.clip);
        failed++;
        continue;
      }

      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: {
          x: info.x,
          y: info.y,
          width: Math.min(info.width, t.width),
          height: Math.min(info.height, t.height),
          scale: 1,
        },
      });
      const outPath = path.join(ROOT, t.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
      const size = fs.statSync(outPath).size;
      console.log(
        '✓ ' + t.name + ' → ' + t.out + '（' + info.width + '×' + info.height + '，译文 ' + info.translated + ' 块，' + size + ' B）'
      );
      if (!info.translated) {
        console.log('  ! 这张图里没有译文块，检查展示页是否正常');
        failed++;
      }
    }
  } catch (e) {
    console.error('生成失败：', e.message);
    failed++;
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

  process.exit(failed ? 1 : 0);
})();
