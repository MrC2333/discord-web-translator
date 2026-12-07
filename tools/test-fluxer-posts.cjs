/* Fluxer 论坛帖子列表的翻译验证
 *
 * 在 mock-fluxer.html 上跑，检查：
 *   1. 帖子卡片能被识别出来
 *   2. 标题与摘要都出现译文块
 *   3. data-flx 命名不符合约定时，结构兜底也能生效
 *   4. 作者名不会被翻译
 *   5. 诊断里能拿到 data-flx 清单（线上定位真实选择器用）
 *
 * 用法：node tools/test-fluxer-posts.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9888 + (process.pid % 100);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-flx-'));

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
      '--window-size=1280,1000',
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
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test/mock-fluxer.html').replace(/\\/g, '/'),
    });
    await sleep(3000);
    // 等帖子列表翻译完
    await sleep(2500);

    const state = await cdp.eval(`(() => {
      const SEL = '#forum-list [data-flx*="post-card"], #forum-list [data-flx*="forum-post"]';
      const cards = Array.from(document.querySelectorAll(SEL)).filter(
        (el) => !(el.parentElement && el.parentElement.closest(SEL))
      );
      const inCards = cards.map((c) => ({
        flx: c.getAttribute('data-flx'),
        text: (c.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
        trans: Array.from(c.querySelectorAll('.dxt-trans')).map((t) => t.textContent.trim()),
      }));
      const authorTrans = Array.from(document.querySelectorAll('[data-flx*="author"] .dxt-trans')).length;
      const footerTrans = Array.from(document.querySelectorAll('[data-flx*="footer"] .dxt-trans')).length;
      return { cardCount: cards.length, inCards, authorTrans, footerTrans };
    })()`);

    record(!!(state && state.cardCount >= 4), '识别到帖子卡片', state ? state.cardCount + ' 张' : '无');

    const withTrans = (state?.inCards || []).filter((c) => c.trans.length > 0);
    record(
      withTrans.length >= (state?.cardCount || 0),
      '帖子卡片出现译文',
      withTrans.length + '/' + (state?.cardCount || 0)
    );

    const titled = (state?.inCards || []).find(
      (c) => c.text.includes('Ultimate Edition') && c.trans.length >= 2
    );
    record(!!titled, '标题与摘要分别翻译', titled ? titled.trans.length + ' 段译文' : '未找到');

    // 内层命名不规范的那张：标题/摘要选择器都命中不了，应走结构兜底
    const fallback = (state?.inCards || []).find((c) => c.text.includes('DLSS booster'));
    record(
      !!(fallback && fallback.trans.length > 0),
      '结构兜底生效（内层命名不规范的卡片）',
      fallback ? fallback.trans.length + ' 段译文' : '未找到该卡片'
    );

    // 作者名与页脚（消息数/时间）都不能被翻译
    record(
      state?.authorTrans === 0 && state?.footerTrans === 0,
      '作者名与页脚没有被翻译',
      `author=${state?.authorTrans ?? '?'} footer=${state?.footerTrans ?? '?'}`
    );

    // 只有 card-preview（作者名和正文同一行）的卡片：译文里不能混入作者名
    const mixed = (state?.inCards || []).find((c) => c.text.includes('PS5 game save'));
    const leaked = mixed ? mixed.trans.some((t) => /TheAveragePr/i.test(t)) : true;
    record(
      !!(mixed && mixed.trans.length > 0 && !leaked),
      'card-preview 兜底时译文不含作者名',
      mixed ? mixed.trans.map((t) => t.slice(0, 40)).join(' | ') : '未找到该卡片'
    );

    // mock 的 sendMessage 不实现 diagnose，直接调内容脚本注册的监听器
    const diag = await cdp.eval(`(() => {
      const fn = chrome && chrome._onMessage;
      if (typeof fn !== 'function') return { err: 'no listener' };
      let out = null;
      fn({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out;
    })()`);
    const tags = (diag && diag.flxTags) || [];
    record(tags.length > 0, '诊断输出 data-flx 清单', tags.length + ' 条');
    record(
      tags.some((t) => /post|thread/.test(t.tag)),
      '清单里能看到帖子相关的 data-flx',
      tags.filter((t) => /post|thread/.test(t.tag)).map((t) => t.tag).slice(0, 3).join(' | ') || '无'
    );
  } catch (e) {
    record(false, 'Fluxer 帖子列表测试', e.message);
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
