/* 商店包冒烟测试：把 dist-store 里打好的包真正装进 Edge 跑一遍
 *
 * 验证的是「打包产物」而不是源码：
 *   1. 商店包能被浏览器加载（manifest 合法、Service Worker 能启动）
 *   2. 构建标记生效：DXT_BUILD.store === true
 *   3. checkUpdate 直接返回 store 标记，且不访问 GitHub
 *   4. 弹窗里不会出现自更新卡片
 *   5. manifest 里没有 downloads 权限
 *
 * 用法：node test/store-e2e.mjs
 *   先跑 node tools/pack-store.cjs --keep 生成 dist-store/discord-translator-store-<ver>/
 */
'use strict';

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9700 + (process.pid % 200);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-store-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpJson(url) {
  return new Promise((resolve, reject) => {
    import('node:http').then(({ default: http }) => {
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
}

(async () => {
  const results = [];
  const record = (ok, name, detail) => {
    results.push({ ok, name, detail });
    console.log((ok ? '✓ ' : '✗ ') + name + (detail ? ' — ' + detail : ''));
  };

  // 找到当前 manifest 版本对应的商店解包目录（不是「排序最后那个」，
  // 否则旧版本的 staging 目录会抢在前面，测到的就不是这次的包）
  const distDir = path.join(ROOT, 'dist-store');
  const curVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version;
  const wanted = 'discord-translator-store-' + curVer;
  const staged = fs.existsSync(distDir) && fs.existsSync(path.join(distDir, wanted)) ? wanted : null;
  if (!staged) {
    console.error(`找不到 ${wanted}。请先运行：node tools/pack-store.cjs --keep`);
    process.exit(1);
  }
  const EXT = path.join(distDir, staged);
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));

  record(!(manifest.permissions || []).includes('downloads'), '商店包不含 downloads 权限', (manifest.permissions || []).join(', '));

  const buildSrc = fs.readFileSync(path.join(EXT, 'shared/build.js'), 'utf8');
  record(/store:\s*true/.test(buildSrc), '商店包构建标记为 store=true');

  const child = spawn(
    EDGE,
    [
      '--user-data-dir=' + PROFILE,
      '--load-extension=' + EXT,
      '--disable-extensions-except=' + EXT,
      '--remote-debugging-port=' + PORT,
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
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

    // 等 Service Worker 注册，从中拿到真实扩展 ID
    // 注意：浏览器自带若干组件扩展，也会出现在目标列表里，
    // 必须只认我们自己的 background/service-worker.js
    let id = null;
    const swDeadline = Date.now() + 25000;
    while (Date.now() < swDeadline && !id) {
      const list = await httpJson(`http://127.0.0.1:${PORT}/json/list`);
      for (const t of list) {
        const m = /^chrome-extension:\/\/([a-p]{32})\/background\/service-worker\.js/.exec(t.url || '');
        if (m) {
          id = m[1];
          break;
        }
      }
      if (!id) await sleep(400);
    }
    if (!id) throw new Error('找不到本扩展的 Service Worker（商店包可能加载失败）');
    record(!!id, '商店包被浏览器加载', 'ID=' + id);

    // 打开弹窗页验证构建标记与自更新隔离
    await cdp.send('Page.navigate', { url: `chrome-extension://${id}/popup/popup.html` });
    await sleep(1800);

    const flag = await cdp.eval(
      `({ hasBuild: typeof DXT_BUILD === 'object' && DXT_BUILD !== null, store: !!(window.DXT_BUILD && window.DXT_BUILD.store), hasUpdateCard: !!document.getElementById('updateCard') })`
    );
    record(!!(flag && flag.hasBuild && flag.store === true), '弹窗读到 store=true', JSON.stringify(flag));

    const upd = await cdp.eval(
      `(async () => {
        try { return await chrome.runtime.sendMessage({ type: 'check-update', force: true }); }
        catch (e) { return { err: e.message }; }
      })()`
    );
    record(
      !!(upd && upd.ok === false && upd.store === true && upd.hasUpdate === false),
      '商店版 checkUpdate 直接返回（不查 GitHub）',
      JSON.stringify(upd)
    );

    const cardHidden = await cdp.eval(
      `(() => { const c = document.getElementById('updateCard'); return !c || c.hidden; })()`
    );
    record(cardHidden === true, '商店版弹窗不显示自更新卡片');

    const ping = await cdp.eval(
      `(async () => { try { return await chrome.runtime.sendMessage({ type: 'ping' }); } catch (e) { return 'ERR:' + e.message; } })()`
    );
    record(!!(ping && ping.version), '商店包 Service Worker 响应', JSON.stringify(ping));

    // 真正创建离屏文档并读回状态。只检查脚本和通信，不申请媒体流，也不上传音频。
    const audio = await cdp.eval(
      `(async () => {
        try {
          await chrome.offscreen.createDocument({
            url: 'offscreen/offscreen.html', reasons: ['USER_MEDIA'], justification: '测试离屏音频模块加载',
          });
          try {
            return await chrome.runtime.sendMessage({ type: 'offscreen-tab-audio-state' });
          } finally {
            await chrome.offscreen.closeDocument();
          }
        } catch (e) { return { err: e.message }; }
      })()`
    );
    record(audio?.ok && audio.active === false, '商店包离屏音频模块可加载且默认未采集', JSON.stringify(audio));

    const perms = await cdp.eval(
      `(async () => {
        try { return await chrome.permissions.getAll(); } catch (e) { return { err: e.message }; }
      })()`
    );
    const permList = (perms && perms.permissions) || [];
    record(
      !permList.includes('downloads'),
      '运行时未持有 downloads 权限',
      permList.join(', ') || '(无)'
    );
  } catch (e) {
    record(false, '商店包冒烟测试', e.message);
  } finally {
    try {
      cdp?.ws.close();
    } catch {
      /* ignore */
    }
    try {
      child.kill();
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      /* ignore */
    }
    await sleep(700);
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
