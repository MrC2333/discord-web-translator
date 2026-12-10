/* YouTube「没字幕时自动打开 CC」必须可重试
 *
 * 场景：播放器还没就绪时点 CC 是无效的（按钮状态不变）。
 * 扩展如果只点一次就永久放弃，用户看到的就是「字幕一直不出来」。
 *
 * 用法：node tools/test-youtube-cc-retry.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9941 + (process.pid % 50);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-cc-'));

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
      '--window-size=1200,800',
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
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-youtube-cc.html').replace(/\\/g, '/'),
    });
    await sleep(1200);

    // 先确认前置条件：CC 是关的，且还没人点过
    const pre = await cdp.eval(`(() => {
      const cc = document.getElementById('cc');
      return {
        pressed: cc.getAttribute('aria-pressed'),
        clicks: window.__ccClicks ? window.__ccClicks() : -1,
        seg: (document.getElementById('seg').textContent || '').trim(),
      };
    })()`);
    record(!!(pre && pre.pressed === 'false' && pre.clicks === 0), '初始状态：CC 关闭、未点击', JSON.stringify(pre));

    // 打开「翻译主播说话的字幕」（autoCC 默认开）
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ subtitleEnabled: true, subtitleAutoCC: true, enabled: true, target: 'zh-CN' });
      return true;
    })()`);

    // 第 1 次点击在 ~4 秒后发生且无效；第 2 次在 ~8 秒后，应该能打开 CC
    await sleep(11000);

    const after = await cdp.eval(`(() => {
      const cc = document.getElementById('cc');
      const el = document.getElementById('dxt-subtitle');
      return {
        pressed: cc.getAttribute('aria-pressed'),
        clicks: window.__ccClicks ? window.__ccClicks() : -1,
        seg: (document.getElementById('seg').textContent || '').trim().slice(0, 40),
        bar: !!el && el.classList.contains('dxt-sub-visible'),
        trans: el ? (el.querySelector('.dxt-sub-trans') || {}).textContent || '' : '',
      };
    })()`);

    record(
      !!(after && after.clicks >= 2),
      '第一次点击无效后会重试',
      after ? '点击 ' + after.clicks + ' 次' : '无'
    );
    record(
      !!(after && after.pressed === 'true'),
      '重试后 CC 被成功打开',
      after ? 'aria-pressed=' + after.pressed : '无'
    );
    record(
      !!(after && after.seg.length > 0),
      '打开后能读到字幕文本',
      after ? after.seg : '无'
    );
    record(!!(after && after.bar), '字幕条最终显示出来', after ? String(after.bar) : '无');
    // 字幕会在这两句之间轮换，所以只断言「译出来了」且是中文
    record(
      !!(after && /[\u4e00-\u9fff]/.test(after.trans)),
      '字幕条显示的是译文',
      after ? after.trans.slice(0, 40) : '无'
    );

    // 诊断里要能看出 CC 状态（下次排查不用猜）
    const diag = await cdp.eval(`(() => {
      let out = null;
      chrome._onMessage({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out && out.outgoing ? out.outgoing.subtitle : null;
    })()`);
    record(
      !!(diag && diag.cc && diag.cc.found === true && diag.cc.pressed === 'true'),
      '诊断包含 CC 按钮状态',
      diag && diag.cc ? JSON.stringify(diag.cc) : '无'
    );
    record(
      !!(diag && typeof diag.windows === 'number' && typeof diag.segments === 'number'),
      '诊断包含字幕窗口/片段数量',
      diag ? 'windows=' + diag.windows + ' segments=' + diag.segments : '无'
    );
    record(
      !!(diag && diag.everSeen === true && diag.ccAttempts >= 1),
      '诊断包含重试次数与是否见过字幕',
      diag ? 'attempts=' + diag.ccAttempts + ' everSeen=' + diag.everSeen : '无'
    );
  } catch (e) {
    record(false, 'CC 重试测试', e.message);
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
