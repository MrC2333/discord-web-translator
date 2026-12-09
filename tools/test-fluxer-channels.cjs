/* Fluxer 左侧频道名翻译：必须只翻频道名，不能碰语音频道里的参与者名字
 *
 * 背景：语音频道的结构是
 *   voice-group
 *     ├─ voice-group-head → channel-item-label（频道名，要翻）
 *     └─ voice-group-body → voice-participant-item（用户名，绝对不翻）
 * 以前的兜底扫描会把 body 里的叶子节点当成频道名，于是用户名被翻掉。
 *
 * 用法：node tools/test-fluxer-channels.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9961 + (process.pid % 60);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-fch-'));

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
      '--window-size=1200,900',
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
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-fluxer.html').replace(/\\/g, '/'),
    });
    await sleep(2500);

    // 打开「翻译左侧频道列表」
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ channelTranslate: true, enabled: true, target: 'zh-CN' });
      return true;
    })()`);
    await sleep(3000);

    const state = await cdp.eval(`(() => {
      const items = Array.from(document.querySelectorAll('.sidebar [data-flx*="channel-item-core"]'));
      const pick = (name) => {
        const el = Array.from(document.querySelectorAll('[data-flx$="channel-item-label"]'))
          .find((n) => n.textContent.trim() === name);
        if (!el) return null;
        // 注意用前缀精确匹配：label 自身的 data-flx 里也含 channel-item-core，
        // 用 *="channel-item-core" 会命中 label 自己，取不到兄弟节点里的译文
        const item =
          el.closest('[data-flx^="app.channel-item.channel-item-core.channel-item-core"]') ||
          el.parentElement;
        return {
          trans: Array.from(item.querySelectorAll('.dxt-channel-trans')).map((n) => n.textContent.trim()),
        };
      };
      const body = document.querySelector('[data-flx*="voice-group-body"]');
      return {
        general: pick('general'),
        voice: pick('General Voice'),
        participants: Array.from(
          document.querySelectorAll('[data-flx*="voice-participant-item"]')
        ).map((row) => ({
          name: (row.querySelector('[data-flx*="participant-name"]') || {}).textContent || '',
          trans: Array.from(row.querySelectorAll('.dxt-channel-trans')).map((n) => n.textContent.trim()),
        })),
        bodyTrans: body ? Array.from(body.querySelectorAll('.dxt-channel-trans')).map((n) => n.textContent.trim()) : [],
        // 整页所有频道译文，用来检查有没有混进用户名
        allTrans: Array.from(document.querySelectorAll('.dxt-channel-trans')).map((n) => n.textContent.trim()),
        totalItems: items.length,
      };
    })()`);

    record(!!(state && state.totalItems >= 4), '侧边栏识别到频道条目', state ? state.totalItems + ' 个' : '无');

    record(
      !!(state && state.general && state.general.trans.length === 1),
      '文字频道名被翻译',
      state && state.general ? state.general.trans.join(' | ') : '未找到 general'
    );

    record(
      !!(state && state.voice && state.voice.trans.length === 1),
      '语音频道名被翻译',
      state && state.voice ? state.voice.trans.join(' | ') : '未找到 General Voice'
    );

    record(
      !!(state && state.participants.length >= 2),
      '语音频道里有参与者',
      state ? state.participants.length + ' 人' : '无'
    );

    const leaked = (state?.participants || []).filter((p) => p.trans.length > 0);
    record(
      leaked.length === 0,
      '参与者名字没有被翻译',
      leaked.length ? leaked.map((p) => p.name + '→' + p.trans.join('')).join(', ') : '0 处'
    );

    record(
      !!(state && state.bodyTrans.length === 0),
      '参与者列表里没有插入任何译文',
      state ? state.bodyTrans.length + ' 处' : '无'
    );

    // 译文文本里不能出现用户名的译文（阿奇 / 二零八零钛）
    const bad = (state?.allTrans || []).filter((t) => /阿奇|二零八零|2080|Aqi/i.test(t));
    record(
      bad.length === 0,
      '频道译文里没有混入用户名',
      bad.length ? bad.join(' | ') : (state?.allTrans || []).length + ' 条译文都干净'
    );

    // 换目标语言：旧频道译文必须被清掉重建。
    // 用「节点身份」判断 —— 文本内容相同，只有重建过才不带标记。
    await cdp.eval(`(() => {
      document.querySelectorAll('.dxt-channel-trans').forEach((n) => { n.dataset.dxtOld = '1'; });
      return true;
    })()`);
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ target: 'ja' });
      return true;
    })()`);
    await sleep(3000);
    const after = await cdp.eval(`(() => {
      const all = Array.from(document.querySelectorAll('.dxt-channel-trans'));
      return { total: all.length, stale: all.filter((n) => n.dataset.dxtOld === '1').length };
    })()`);
    record(
      !!(after && after.total > 0),
      '换目标语言后频道名重新翻译',
      after ? after.total + ' 条' : '无'
    );
    record(
      !!(after && after.stale === 0),
      '换目标语言后旧频道译文被清掉（不残留旧语言）',
      after ? '残留 ' + after.stale + ' 条' : '无'
    );
  } catch (e) {
    record(false, 'Fluxer 频道名测试', e.message);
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
