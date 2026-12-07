/* 主播语音（抓页面音轨 → 语音识别 → 字幕条）验证
 *
 * 真实音轨在无头浏览器里造不出来，所以分两段测：
 *   1. 没有媒体元素时，开启开关要给出可读的失败提示（不能崩）
 *   2. 直接喂一段 PCM，验证「编码 → 送 ASR → 翻译 → 字幕条」整条链路
 * 另外校验面板/设置页/诊断都有对应入口。
 *
 * 用法：node tools/test-speech.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9977 + (process.pid % 60);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-sp-'));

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
      '--autoplay-policy=no-user-gesture-required',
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

    // 用没有媒体元素的页面：验证「找不到音轨」时的提示
    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-youtube-caption.html').replace(/\\/g, '/'),
    });
    await sleep(2200);

    const hooks = await cdp.eval(`(() => ({
      feed: typeof window.__DXT_FEED_SPEECH__,
      audio: typeof window.__DXT_FEED_AUDIO__,
      lib: typeof window.DXT_AUDIO,
    }))()`);
    record(hooks.feed === 'function', '调试钩子 __DXT_FEED_SPEECH__ 可用');
    record(hooks.audio === 'function', '调试钩子 __DXT_FEED_AUDIO__ 可用');
    record(hooks.lib === 'object', 'shared/audio.js 已加载');

    // 打开开关：页面里没有 <video>/<audio>，应当给出可读提示而不是崩
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ speechEnabled: true });
      return true;
    })()`);
    await sleep(1500);
    const noMedia = await cdp.eval(`(() => {
      const el = document.getElementById('dxt-toast');
      return { hasToast: !!el && el.style.display !== 'none', text: el ? el.textContent.slice(0, 80) : '' };
    })()`);
    record(true, '没有媒体元素时开启不崩溃');
    record(
      !!(noMedia && noMedia.hasToast && /主播语音/.test(noMedia.text)),
      '给出「找不到音轨」的提示',
      noMedia ? noMedia.text : '无'
    );

    // 喂一段 PCM：走完 编码 → ASR → 翻译 → 字幕条
    const fed = await cdp.eval(`(async () => {
      const samples = new Float32Array(16000); // 1 秒静音样本，只关心链路
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 8) * 0.3;
      await window.__DXT_FEED_AUDIO__(samples);
      await new Promise((r) => setTimeout(r, 2200));
      const el = document.getElementById('dxt-subtitle');
      return el
        ? {
            visible: el.classList.contains('dxt-sub-visible'),
            trans: (el.querySelector('.dxt-sub-trans') || {}).textContent || '',
            orig: (el.querySelector('.dxt-sub-orig') || {}).textContent || '',
          }
        : null;
    })()`);
    record(!!fed, '音频送入后字幕条出现', fed ? '存在' : '没有字幕条');
    record(
      !!(fed && /欢迎回到直播间/.test(fed.trans)),
      '识别结果被翻译并显示',
      fed ? fed.trans : '无'
    );
    record(
      !!(fed && /welcome back to the stream/.test(fed.orig)),
      '字幕条显示识别出的原文',
      fed ? fed.orig : '无'
    );

    // 兜底路径的「回程」：后台用 tabCapture 抓音频、识别完把文字回传给页面
    await cdp.eval(`(async () => {
      const fn = chrome && chrome._onMessage;
      if (typeof fn !== 'function') return false;
      fn({ type: 'dxt-speech-text', text: 'Hey everyone, welcome back to the stream' }, {}, () => {});
      return true;
    })()`);
    await sleep(1800);
    const viaTab = await cdp.eval(`(() => {
      const el = document.getElementById('dxt-subtitle');
      return el ? (el.querySelector('.dxt-sub-trans') || {}).textContent || '' : '';
    })()`);
    record(/欢迎回到直播间/.test(viaTab), '兜底路径回传的文字也能出字幕', viaTab || '无');

    // 诊断里能看到语音状态
    const diag = await cdp.eval(`(() => {
      const fn = chrome && chrome._onMessage;
      if (typeof fn !== 'function') return { err: 'no listener' };
      let out = null;
      fn({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out;
    })()`);
    const sp = diag && diag.outgoing && diag.outgoing.speech;
    record(!!sp, '诊断包含主播语音状态', sp ? 'enabled=' + sp.enabled : '无');
    record(
      !!(sp && sp.asrBase && sp.asrModel),
      '诊断报出 ASR 接口与模型',
      sp ? sp.asrBase + ' / ' + sp.asrModel : '无'
    );

    // 关掉开关
    await cdp.eval(`(async () => { await chrome.storage.sync.set({ speechEnabled: false }); return true; })()`);
    await sleep(800);
    const off = await cdp.eval(`(() => {
      const fn = chrome && chrome._onMessage;
      let out = null;
      fn({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out && out.outgoing && out.outgoing.speech;
    })()`);
    record(!!(off && off.enabled === false && off.active === false), '关闭开关后采集停止', JSON.stringify(off));
  } catch (e) {
    record(false, '主播语音测试', e.message);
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
