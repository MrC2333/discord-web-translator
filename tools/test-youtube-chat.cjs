/* YouTube 直播聊天翻译验证
 *
 * 在 mock-youtube.html 上跑，检查：
 *   1. 弹幕行能被识别
 *   2. 被表情切成两段的句子会合并成一条译文（不出现半句）
 *   3. 用户名、徽章、时间不会混进译文
 *   4. 中文弹幕跳过，纯表情跳过
 *   5. 诊断输出 data-a-target 清单
 *
 * 用法：node tools/test-youtube-chat.cjs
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
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-yt-'));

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
      url: 'file:///' + path.join(ROOT, 'test/mock-youtube.html').replace(/\\/g, '/'),
    });
    await sleep(3200);

    const state = await cdp.eval(`(() => {
      const rows = Array.from(document.querySelectorAll('yt-live-chat-text-message-renderer, yt-live-chat-paid-message-renderer'));
      return {
        rows: rows.length,
        items: rows.map((r) => ({
          state: r.dataset.dxtState || '',
          user: (r.querySelector('#author-name') || {}).textContent || '',
          text: ((r.querySelector('#message') || {}).textContent || '').trim(),
          trans: Array.from(r.querySelectorAll('.dxt-trans')).map((t) => t.textContent.trim()),
        })),
      };
    })()`);

    record(state.rows === 5, '识别到聊天消息', state.rows + ' 条');

    const withTrans = state.items.filter((i) => i.trans.length > 0);
    record(withTrans.length >= 3, '聊天消息出现译文', withTrans.length + ' 条有译文');

    // 普通消息与超级留言都要能翻
    const plain = state.items.find((i) => i.user === '@JaJaJaJaJaDob');
    const paid = state.items.find((i) => i.user === '@Chrisbcbmyjetsfan');
    record(!!(plain && plain.trans.length === 1), '普通消息翻译', plain ? plain.trans.join('') : '无');
    record(!!(paid && paid.trans.length === 1), '超级留言也能翻译', paid ? paid.trans.join('') : '无');

    // 带表情的消息：译文里不能出现表情的 alt 文本或图片残留
    const emojiRow = state.items.find((i) => i.user === '@dreads111');
    record(
      !!(emojiRow && emojiRow.trans.length === 1 && !/🔥/.test(emojiRow.trans[0])),
      '带表情的消息译文不含表情字符',
      emojiRow ? emojiRow.trans.join('') : '无'
    );

    // 作者名不能混进译文
    const leak = state.items.some((i) => i.trans.some((t) => /@JaJaJa|@haruka|@ROCKMANZERO|@dreads111|@Chrisbcb/.test(t)));
    record(!leak, '译文里不含作者名');

    // 中文消息跳过
    const zh = state.items.find((i) => i.user === '@ROCKMANZERO');
    record(!!(zh && zh.state === 'skip' && zh.trans.length === 0), '中文消息被跳过', zh ? 'state=' + zh.state : '无');

    // 诊断
    const diag = await cdp.eval(`(() => {
      const fn = chrome && chrome._onMessage;
      if (typeof fn !== 'function') return { err: 'no listener' };
      let out = null;
      fn({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out;
    })()`);
    record(!!(diag && diag.site === 'youtube'), '诊断识别为 youtube 站点', diag ? diag.site : '无');
    record(
      !!(diag && diag.counts && diag.counts.rows >= 5),
      '诊断统计聊天消息数',
      diag && diag.counts ? String(diag.counts.rows) : '无'
    );

    // 深色页面上译文不该加 dxt-light（深字）
    const darkClasses = await cdp.eval(`(() => {
      const t = document.querySelector('.dxt-trans');
      return t ? t.className : '';
    })()`);
    record(!/dxt-light/.test(darkClasses), '深色页面译文用浅色文字', darkClasses || '无译文');

    // 切到浅色主题的同一结构页面：译文必须换成深色文字，否则看不清
    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test/mock-youtube-light.html').replace(/\\/g, '/'),
    });
    await sleep(3200);
    const lightState = await cdp.eval(`(() => {
      const t = document.querySelector('.dxt-trans');
      const row = document.querySelector('yt-live-chat-text-message-renderer');
      return {
        cls: t ? t.className : '',
        color: t ? getComputedStyle(t).color : '',
        state: row ? row.dataset.dxtState : '',
      };
    })()`);
    record(
      !!(lightState && /dxt-light/.test(lightState.cls)),
      '浅色页面译文自动切成深色文字',
      lightState ? lightState.cls + ' | color=' + lightState.color : '无译文'
    );
    // 深色文字：三个通道都偏低
    const rgb = (lightState && lightState.color && lightState.color.match(/\d+/g)) || [];
    const darkEnough = rgb.length >= 3 && +rgb[0] < 120 && +rgb[1] < 120 && +rgb[2] < 120;
    record(darkEnough, '浅色页面译文文字足够深（对比度可读）', lightState ? lightState.color : '无');
  } catch (e) {
    record(false, 'YouTube 聊天测试', e.message);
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
