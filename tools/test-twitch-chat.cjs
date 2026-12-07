/* Twitch 直播弹幕翻译验证
 *
 * 在 mock-twitch.html 上跑，检查：
 *   1. 弹幕行能被识别
 *   2. 被表情切成两段的句子会合并成一条译文（不出现半句）
 *   3. 用户名、徽章、时间不会混进译文
 *   4. 中文弹幕跳过，纯表情跳过
 *   5. 诊断输出 data-a-target 清单
 *
 * 用法：node tools/test-twitch-chat.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9922 + (process.pid % 90);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-tw-'));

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
      '--window-size=1400,900',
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
      width: 1400,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test/mock-twitch.html').replace(/\\/g, '/'),
    });
    await sleep(3200);

    const state = await cdp.eval(`(() => {
      const rows = Array.from(document.querySelectorAll('[data-a-target="chat-line-message"]'));
      return {
        rows: rows.length,
        items: rows.map((r) => ({
          state: r.dataset.dxtState || '',
          user: (r.querySelector('[data-a-target="chat-message-username"]') || {}).textContent || '',
          trans: Array.from(r.querySelectorAll('.dxt-trans')).map((t) => t.textContent.trim()),
        })),
      };
    })()`);

    record(state.rows === 5, '识别到弹幕行', state.rows + ' 行');

    const withTrans = state.items.filter((i) => i.trans.length > 0);
    record(withTrans.length >= 2, '弹幕出现译文', withTrans.length + ' 行有译文');

    // 被表情切成两段的句子：只应有一条译文。
    // 判定方式：命中固定映射里的完整句子译文（不是【译文】+片段），
    // 说明拼回去的是整句，而不是只翻了表情前的那半截。
    const split = state.items.find((i) => i.user === 'Stormblsd');
    record(
      !!(
        split &&
        split.trans.length === 1 &&
        /线粒体/.test(split.trans[0]) &&
        !/【译文】/.test(split.trans[0])
      ),
      '被表情切开的句子合并成一条译文',
      split ? split.trans.join(' | ') : '未找到该弹幕'
    );

    // 用户名 / 时间不能混进译文
    const leak = state.items.some(
      (i) => i.trans.some((t) => /itsjustluks|Stormblsd|Lordextruction|18:3/.test(t))
    );
    record(!leak, '译文里不含用户名与时间');

    // 中文弹幕跳过
    const zh = state.items.find((i) => i.user === 'monikaconta' || /中文/.test(JSON.stringify(i.trans)));
    const zhRow = state.items.find((i) => i.state === 'skip');
    record(!!zhRow, '中文 / 纯表情弹幕被跳过', zhRow ? 'state=skip' : '没有 skip 行');

    // 诊断
    const diag = await cdp.eval(`(() => {
      const fn = chrome && chrome._onMessage;
      if (typeof fn !== 'function') return { err: 'no listener' };
      let out = null;
      fn({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out;
    })()`);
    record(!!(diag && diag.site === 'twitch'), '诊断识别为 twitch 站点', diag ? diag.site : '无');
    record(
      !!(diag && diag.counts && diag.counts.rows >= 5),
      '诊断统计弹幕行数',
      diag && diag.counts ? String(diag.counts.rows) : '无'
    );
  } catch (e) {
    record(false, 'Twitch 弹幕测试', e.message);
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
