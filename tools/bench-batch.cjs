/* 批量翻译性能对比：逐条 vs 攒批
 *
 * 做法：在 mock 页上注入 20 条外语消息，用 harness 桩把后台调用换成
 * 「固定 200ms 延迟 + 计数」，然后分别用两种模式跑一遍：
 *   - 逐条：storage.local 里设 dxt_no_batch=true
 *   - 攒批：默认
 * 统计「后台调用次数」与「从开始到全部出现译文」的耗时。
 *
 * 用法：node tools/bench-batch.cjs
 * 说明：延迟是模拟的（真实网络 RTT 会波动），但「调用次数」是确定值，
 *      耗时用于说明数量级差异，不作为绝对性能承诺。
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9866 + (process.pid % 120);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-bench-'));
const MSGS = 20;
const FAKE_LATENCY = 200;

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
      }, 40000);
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

/** 在页面里替换 harness 的 sendMessage：加延迟并统计调用次数 */
const PATCH = `
(() => {
  const real = chrome.runtime.sendMessage;
  window.__bench = { single: 0, batch: 0, texts: 0 };
  chrome.runtime.sendMessage = (msg, cb) => {
    if (msg && msg.type === 'translate') {
      window.__bench.single++;
      window.__bench.texts++;
      return setTimeout(() => cb({ ok: true, text: '译:' + msg.text, lang: 'en', provider: 'mock' }), ${FAKE_LATENCY});
    }
    if (msg && msg.type === 'translate-batch') {
      window.__bench.batch++;
      window.__bench.texts += (msg.texts || []).length;
      return setTimeout(
        () => cb({ ok: true, results: (msg.texts || []).map((t) => ({ ok: true, text: '译:' + t, lang: 'en' })) }),
        ${FAKE_LATENCY}
      );
    }
    return real(msg, cb);
  };
  return true;
})()
`;

const INJECT = `
(() => {
  document.querySelectorAll('#bench-host').forEach((n) => n.remove());
  document.querySelectorAll('.dxt-trans').forEach((n) => n.remove());
  const host = document.createElement('div');
  host.id = 'bench-host';
  host.style.cssText = 'position:fixed;left:10px;top:10px;width:640px;background:#313338;padding:10px;z-index:99999';
  let html = '<ol style="list-style:none;margin:0;padding:0">';
  for (let i = 0; i < ${MSGS}; i++) {
    html += '<li id="chat-messages-9' + i + '"><div id="message-content-9' + i + '">Bench message number ' + i + ' about the new season update.</div></li>';
  }
  html += '</ol>';
  host.innerHTML = html;
  document.body.appendChild(host);
  return true;
})()
`;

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
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );

  let cdp = null;
  const results = {};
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
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const url = 'file:///' + path.join(ROOT, 'test/mock-discord.html').replace(/\\/g, '/');

    async function run(mode) {
      // 用 addScriptToEvaluateOnNewDocument 在内容脚本之前设好模式开关
      // （mock 页的 storage 桩是页面内存，navigate 后会重置，所以不能用 storage）
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `window.__DXT_NO_BATCH__ = ${mode === 'single' ? 'true' : 'false'};`,
      });
      await cdp.send('Page.navigate', { url });
      await sleep(2600);
      // 等自动翻译把自带消息处理完，再换干净的统计
      await sleep(2500);
      await cdp.eval(PATCH);
      await cdp.eval(`(() => { window.__bench.single = 0; window.__bench.batch = 0; window.__bench.texts = 0; return true; })()`);
      await cdp.eval(INJECT);

      const t0 = Date.now();
      // 等 20 条全部出现译文
      let done = 0;
      const end = Date.now() + 30000;
      while (Date.now() < end) {
        done = await cdp.eval(`document.querySelectorAll('#bench-host .dxt-trans').length`);
        if (done >= MSGS) break;
        await sleep(100);
      }
      const elapsed = Date.now() - t0;
      const bench = await cdp.eval(`window.__bench`);
      results[mode] = { done, elapsed, ...bench };
      return results[mode];
    }

    const single = await run('single');
    const batched = await run('batch');

    console.log('');
    console.log('  模式        后台调用      文本数    译文数    耗时');
    console.log('  ----------  ------------  --------  --------  --------');
    for (const [name, label] of [
      ['single', '逐条'],
      ['batch', '攒批'],
    ]) {
      const r = results[name];
      const calls = r.single + r.batch;
      console.log(
        `  ${label}        ${String(calls).padEnd(12)}  ${String(r.texts).padEnd(8)}  ${String(r.done).padEnd(8)}  ${r.elapsed}ms`
      );
    }
    console.log('');

    const callsSingle = single.single + single.batch;
    const callsBatch = batched.single + batched.batch;
    const okAll = batched.done >= MSGS;
    console.log(`后台调用次数：${callsSingle} → ${callsBatch}（${(callsSingle / Math.max(1, callsBatch)).toFixed(1)}x 更少）`);
    console.log(`耗时：${single.elapsed}ms → ${batched.elapsed}ms`);
    console.log(okAll ? '✓ 攒批模式下 20 条全部翻译完成' : '✗ 攒批模式下有消息未翻译');

    process.exit(okAll && callsBatch < callsSingle ? 0 : 1);
  } catch (e) {
    console.error('基准测试失败：', e.message);
    process.exit(1);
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
