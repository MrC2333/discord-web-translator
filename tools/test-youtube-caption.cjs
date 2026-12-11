/* YouTube 主播字幕翻译验证
 *
 * 链路：读播放器的 CC 字幕 → 翻译 → 底部字幕条
 * 不抓音频、不调用语音识别，所以这个测试也只依赖 DOM。
 *
 * 用法：node tools/test-youtube-caption.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9991 + (process.pid % 70);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-cap-'));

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
      '--window-size=1280,760',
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
      height: 760,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const url = 'file:///' + path.join(ROOT, 'test', 'mock-youtube-caption.html').replace(/\\/g, '/');
    await cdp.send('Page.navigate', { url });
    await sleep(1500);

    // 打开字幕翻译（写 storage 让内容脚本的 onChanged 生效，不用刷新）
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ subtitleEnabled: true, subtitleShowOriginal: true, enabled: true });
      return true;
    })()`);

    // 等字幕出现 + 稳定 + 翻译
    await sleep(3500);

    const shown = await cdp.eval(`(() => {
      const el = document.getElementById('dxt-subtitle');
      if (!el) return null;
      const orig = el.querySelector('.dxt-sub-orig');
      const trans = el.querySelector('.dxt-sub-trans');
      return {
        visible: el.classList.contains('dxt-sub-visible'),
        orig: orig ? orig.textContent : '',
        trans: trans ? trans.textContent : '',
        bottom: el.style.bottom,
        left: el.style.left,
      };
    })()`);

    record(!!shown, '字幕条已创建', shown ? '存在' : '没有 #dxt-subtitle');
    record(!!(shown && shown.visible), '字幕条可见');
    record(
      !!(shown && /新基地/.test(shown.trans) && !/【译文】/.test(shown.trans)),
      '译文命中完整句子',
      shown ? shown.trans : '无'
    );
    record(
      !!(shown && /Today we are going to build a new base/.test(shown.orig)),
      '字幕条同时显示原文',
      shown ? shown.orig.slice(0, 48) : '无'
    );
    record(
      !!(shown && shown.bottom && shown.left),
      '字幕条贴在视频底部',
      shown ? 'left=' + shown.left + ' bottom=' + shown.bottom : '无'
    );

    // 关掉开关：字幕条应被移除
    await cdp.eval(`(async () => { await chrome.storage.sync.set({ subtitleEnabled: false }); return true; })()`);
    await sleep(1200);
    const afterOff = await cdp.eval(`!!document.getElementById('dxt-subtitle')`);
    record(!afterOff, '关闭开关后字幕条被移除', afterOff ? '仍在' : '已移除');

    // 重新打开，然后验证「没有新字幕时自动收起」（隐藏阈值 8 秒）
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ subtitleEnabled: true });
      const seg = document.getElementById('seg');
      seg.textContent = 'Today we are going to build a new base';
      return true;
    })()`);
    await sleep(2500);
    const reShown = await cdp.eval(`(() => {
      const el = document.getElementById('dxt-subtitle');
      return el ? el.classList.contains('dxt-sub-visible') : false;
    })()`);
    record(reShown, '重新打开后字幕条恢复');

    // 字幕文字没变化、但还显示在屏幕上：字幕条必须保持可见。
    // 以前的实现里 showSubtitle 的自动收起计时器没人续期，8 秒后字幕条会自己消失，
    // 而播放器 CC 还挂着 —— 这就是线上「翻译好了却不显示」的原因。
    await sleep(9000);
    const stillThere = await cdp.eval(`(() => {
      const el = document.getElementById('dxt-subtitle');
      if (!el) return 'gone';
      return el.classList.contains('dxt-sub-visible') ? 'visible' : 'hidden';
    })()`);
    record(stillThere === 'visible', '字幕文字没变时字幕条保持显示', String(stillThere));

    // 字幕真的消失之后才收起
    await cdp.eval(`(() => {
      const seg = document.getElementById('seg');
      if (seg) seg.textContent = '';
      return true;
    })()`);
    await sleep(9000);
    const hidden = await cdp.eval(`(() => {
      const el = document.getElementById('dxt-subtitle');
      if (!el) return 'gone';
      return el.classList.contains('dxt-sub-visible') ? 'visible' : 'hidden';
    })()`);
    record(hidden === 'hidden', '字幕消失后自动收起', String(hidden));

    // 同一句字幕再出现时，字幕条要能重新显示。
    // 注意：这里只断言「能恢复显示」，不声称「没多发请求」——
    // requestTranslation 本身有缓存，重译同一句本来就不会真的发网络请求，
    // 拿请求数做断言分不出走的是哪条分支。
    const reuse = await cdp.eval(`(async () => {
      const seg = document.getElementById('seg');
      seg.textContent = 'Today we are going to build a new base';
      await new Promise((r) => setTimeout(r, 2000));
      const el = document.getElementById('dxt-subtitle');
      return {
        ok: !!el && el.classList.contains('dxt-sub-visible'),
        trans: el ? (el.querySelector('.dxt-sub-trans') || {}).textContent || '' : '',
      };
    })()`);
    record(!!(reuse && reuse.ok), '同一句字幕再次出现时恢复显示', reuse ? String(reuse.ok) : '无');
    record(
      !!(reuse && reuse.trans.trim().length > 0),
      '恢复显示时译文非空',
      reuse ? reuse.trans.slice(0, 40) : '无'
    );

    // 滚动字幕：同一句逐词增长时不能每变一次就发一次请求
    const grow = await cdp.eval(`(async () => {
      const seg = document.getElementById('seg');
      window.__DXT_MOCK__.resetCalls();
      const steps = [
        'Hey',
        'Hey everyone',
        'Hey everyone welcome',
        'Hey everyone welcome back',
        'Hey everyone welcome back to',
        'Hey everyone welcome back to the',
        'Hey everyone welcome back to the stream',
        'Hey everyone welcome back to the stream today',
      ];
      for (const t of steps) {
        seg.textContent = t;
        await new Promise((r) => setTimeout(r, 260));
      }
      // 等最后一句落定并被翻译
      await new Promise((r) => setTimeout(r, 2500));
      return {
        steps: steps.length,
        calls: window.__DXT_MOCK__.translateCalls(),
      };
    })()`);
    record(
      !!(grow && grow.calls < grow.steps),
      '滚动字幕不会每变一次就翻译一次',
      grow ? grow.calls + ' 次请求 / ' + grow.steps + ' 个中间态' : '无'
    );
    record(
      !!(grow && grow.calls >= 1),
      '滚动字幕最终仍然会被翻译',
      grow ? grow.calls + ' 次' : '无'
    );

    // 诊断里能看到这块状态
    const diag = await cdp.eval(`(() => {
      const fn = chrome && chrome._onMessage;
      if (typeof fn !== 'function') return { err: 'no listener' };
      let out = null;
      fn({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out;
    })()`);
    record(
      !!(diag && diag.outgoing && diag.outgoing.subtitle !== undefined),
      '诊断包含字幕状态',
      diag && diag.outgoing ? JSON.stringify(diag.outgoing.subtitle) : '无'
    );
  } catch (e) {
    record(false, '字幕翻译测试', e.message);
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
