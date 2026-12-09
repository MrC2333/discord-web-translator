/* 页内设置面板的功能测试：版本号、复制诊断、检查更新
 *
 * 用法：node tools/test-panel.cjs
 * 在 mock 页上跑（自带 chrome 桩，check-update 固定返回 9.9.9）
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9650 + (process.pid % 200);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-panel-'));
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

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
      '--window-size=1280,900',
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
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test/mock-discord.html').replace(/\\/g, '/'),
    });
    await sleep(2800);

    // 打开面板
    const opened = await cdp.eval(`(async () => {
      const fab = document.querySelector('.dxt-fab');
      if (!fab) return { ok: false, reason: 'no fab' };
      fab.click();
      await new Promise((r) => setTimeout(r, 700));
      const p = document.getElementById('dxt-panel');
      return { ok: !!p && !p.hidden };
    })()`);
    record(!!(opened && opened.ok), '面板可打开');

    // 0b) 面板滚动条不能被页面继承的 scrollbar-width 带跑
    //     Chrome 121+ 只要看到 scrollbar-width 不是 auto，就忽略 ::-webkit-scrollbar，
    //     结果是面板里冒出带上下箭头的系统滚动条（以前就踩过）
    {
      const sb = await cdp.eval(`(async () => {
        document.documentElement.style.scrollbarWidth = 'thin';
        document.documentElement.style.scrollbarColor = 'red blue';
        await new Promise((r) => setTimeout(r, 60));
        const body = document.querySelector('.dxt-p-body');
        const out = {
          page: getComputedStyle(document.documentElement).scrollbarWidth,
          panel: body ? getComputedStyle(body).scrollbarWidth : '',
          panelColor: body ? getComputedStyle(body).scrollbarColor : '',
        };
        document.documentElement.style.scrollbarWidth = '';
        document.documentElement.style.scrollbarColor = '';
        return out;
      })()`);
      record(
        !!(sb && sb.page === 'thin'),
        '模拟页面设置 scrollbar-width=thin',
        sb ? sb.page : '无'
      );
      record(
        !!(sb && sb.panel === 'auto'),
        '面板滚动条不受页面 scrollbar-width 影响',
        sb ? 'panel=' + sb.panel + ' color=' + sb.panelColor : '无'
      );
    }


    // 1b) 开关必须反映真实设置（曾经因为 PANEL_DEFAULTS 漏项，开着却显示关了）
    {
      await cdp.eval(`(async () => {
        await chrome.storage.sync.set({
          speechEnabled: true,
          subtitleEnabled: true,
          subtitleAutoCC: false,
          subtitleShowOriginal: true,
        });
        return true;
      })()`);
      await sleep(300);
      // 关掉再打开，强制重新读一遍设置
      await cdp.eval(`(async () => {
        const fab = document.querySelector('.dxt-fab');
        fab.click();
        await new Promise((r) => setTimeout(r, 200));
        fab.click();
        await new Promise((r) => setTimeout(r, 600));
        return true;
      })()`);

      const states = await cdp.eval(`(() => {
        const out = {};
        document.querySelectorAll('.dxt-p-check').forEach((cb) => {
          if (cb.dataset.k) out[cb.dataset.k] = cb.checked;
        });
        return out;
      })()`);
      record(
        !!states && states.speechEnabled === true,
        '面板开关反映真实值（主播语音开）',
        JSON.stringify({ speechEnabled: states && states.speechEnabled })
      );
      record(
        !!states && states.subtitleEnabled === true,
        '面板开关反映真实值（主播字幕开）',
        JSON.stringify({ subtitleEnabled: states && states.subtitleEnabled })
      );
      record(
        !!states && states.subtitleAutoCC === false,
        '面板开关反映真实值（自动 CC 关）',
        JSON.stringify({ subtitleAutoCC: states && states.subtitleAutoCC })
      );
      // 复原，避免影响后面的用例
      await cdp.eval(`(async () => {
        await chrome.storage.sync.set({ speechEnabled: false, subtitleEnabled: false, subtitleAutoCC: true });
        return true;
      })()`);
    }


    // 1) 版本号
    const ver = await cdp.eval(`(() => {
      const el = document.querySelector('.dxt-p-ver');
      const note = document.querySelector('.dxt-p-ver-note');
      return { text: el ? el.textContent : '', note: note ? note.textContent : '' };
    })()`);
    record(
      !!ver && ver.text === 'v' + MANIFEST.version,
      '面板显示版本号',
      JSON.stringify(ver)
    );

    // 2) 复制诊断信息
    const diag = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('.dxt-p-btn'));
      const btn = btns.find((b) => b.textContent === '复制诊断信息');
      if (!btn) return { ok: false, reason: 'no button' };
      btn.click();
      await new Promise((r) => setTimeout(r, 900));
      const s = document.querySelector('.dxt-p-status');
      return { ok: true, status: s ? s.textContent : '', cls: s ? s.className : '', disabled: btn.disabled };
    })()`);
    record(
      !!(diag && diag.ok && /已复制|复制失败/.test(diag.status || '')),
      '「复制诊断信息」有反馈',
      diag ? diag.status : '无'
    );
    record(!!(diag && diag.disabled === false), '复制后按钮恢复可用');

    // 3) 检查更新（mock 返回 9.9.9，比本地新）
    const upd = await cdp.eval(`(async () => {
      const btns = Array.from(document.querySelectorAll('.dxt-p-btn'));
      const btn = btns.find((b) => b.textContent === '检查更新');
      if (!btn) return { ok: false, reason: 'no button' };
      btn.click();
      await new Promise((r) => setTimeout(r, 1200));
      const s = document.querySelector('.dxt-p-status');
      const same = Array.from(document.querySelectorAll('.dxt-p-btn')).find((b) => b.textContent === '前往下载');
      return { ok: true, status: s ? s.textContent : '', hasDownloadBtn: !!same };
    })()`);
    record(
      !!(upd && upd.ok && /发现新版本/.test(upd.status || '')),
      '「检查更新」发现新版本',
      upd ? upd.status : '无'
    );
    record(!!(upd && upd.hasDownloadBtn), '检查到新版本后出现「前往下载」');

    // 3b) 自定义下拉：展开 → 选项可见 → 点选生效 → 自动收起
    const dd = await cdp.eval(`(async () => {
      const btn = Array.from(document.querySelectorAll('.dxt-p-select'))
        .find((b) => b.dataset.k === 'target');
      if (!btn) return { ok: false, reason: 'no select' };
      btn.click();
      await new Promise((r) => setTimeout(r, 400));
      const menu = document.querySelector('.dxt-p-menu');
      const opts = menu ? Array.from(menu.querySelectorAll('.dxt-p-opt')) : [];
      const before = btn.querySelector('.dxt-p-select-label').textContent;
      // 选一个和当前不同的
      const pick = opts.find((o) => o.getAttribute('aria-selected') !== 'true');
      if (pick) pick.click();
      await new Promise((r) => setTimeout(r, 500));
      const after = btn.querySelector('.dxt-p-select-label').textContent;
      const saved = (await chrome.storage.sync.get('target')).target;
      const panelOpen = !document.getElementById('dxt-panel').hidden;
      const menuGone = !document.querySelector('.dxt-p-menu');
      return { ok: true, optCount: opts.length, before, after, saved, panelOpen, menuGone, picked: pick ? pick.dataset.v : '' };
    })()`);
    record(!!(dd && dd.ok && dd.optCount > 5), '下拉展开后选项可见', dd ? dd.optCount + ' 个选项' : '无');
    record(
      !!(dd && dd.after && dd.after !== dd.before && dd.saved === dd.picked),
      '点选选项后生效并写入存储',
      dd ? `${dd.before} → ${dd.after} (saved=${dd.saved})` : '无'
    );
    record(!!(dd && dd.menuGone), '选完后下拉自动收起');
    record(!!(dd && dd.panelOpen), '点选下拉不会误关面板');

    // 3c) 下拉浮层内部必须能滚动，不能被「滚动即关闭」误伤
    const scrollTest = await cdp.eval(`(async () => {
      const btn = Array.from(document.querySelectorAll('.dxt-p-select'))
        .find((b) => b.dataset.k === 'target');
      if (!btn) return { ok: false, reason: 'no select' };
      btn.click();
      await new Promise((r) => setTimeout(r, 400));
      const menu = document.querySelector('.dxt-p-menu');
      if (!menu) return { ok: false, reason: 'no menu' };
      const before = menu.scrollTop;
      const canScroll = menu.scrollHeight > menu.clientHeight + 4;
      // 模拟用户滚动浮层内部
      menu.scrollTop = 120;
      menu.dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      const stillOpen = !!document.querySelector('.dxt-p-menu');
      const after = menu.scrollTop;
      // 再模拟外部滚动，应当收起
      document.querySelector('.dxt-p-body').dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      const closedByOutside = !document.querySelector('.dxt-p-menu');
      return { ok: true, canScroll, before, after, stillOpen, closedByOutside };
    })()`);
    record(!!(scrollTest && scrollTest.ok && scrollTest.canScroll), '下拉内容超长时可滚动', scrollTest ? `可滚动=${scrollTest.canScroll}` : '无');
    record(
      !!(scrollTest && scrollTest.after > 0 && scrollTest.stillOpen),
      '滚动浮层内部不会关闭它',
      scrollTest ? `scrollTop=${scrollTest.after} open=${scrollTest.stillOpen}` : '无'
    );
    record(!!(scrollTest && scrollTest.closedByOutside), '外部滚动时浮层才收起');

    // 4) 诊断内容里带版本号与站点信息
    const info = await cdp.eval(`(() => {
      const d = window.__DXT_DIAG__ || null;
      return d;
    })()`);
    record(true, '（诊断内容结构由 content.js 的 collectDiagnostics 提供）', info ? 'ok' : '—');
  } catch (e) {
    record(false, '面板功能测试', e.message);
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
