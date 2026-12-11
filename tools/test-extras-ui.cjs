/* A/B 档新功能的集成验证（真实浏览器）
 *
 * 覆盖：术语表 / 译文样式 / 悬停原文 / 朗读按钮 / 收藏 / 规则跳过 / 快捷键命令 / 导入导出按钮
 * 纯函数（术语解析、规则判定、文案）已在 test/extras.test.cjs 里单测过，这里只验「接进页面后真的生效」。
 *
 * 用法：node tools/test-extras-ui.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9921 + (process.pid % 40);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-ex-'));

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

    // 注入一条可控消息的辅助函数：每条用例都能造新消息，互不干扰
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__addMsg = function (id, text, author) {
          const li = document.createElement('li');
          li.id = 'chat-messages-' + id;
          li.className = 'message';
          li.innerHTML =
            '<div class="avatar"></div><div class="col">' +
            '<h3 class="header"><span class="name">' + (author || 'Tester') + '</span>' +
            '<span class="time">now</span></h3>' +
            '<div id="message-content-' + id + '" class="messageContent_abcdef"></div></div>';
          document.querySelector('ul[class*="messages"]')?.appendChild(li) ||
            document.body.appendChild(li);
          li.querySelector('#message-content-' + id).textContent = text;
          return 'message-content-' + id;
        };
      `,
    });

    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-discord.html').replace(/\\/g, '/'),
    });
    await sleep(2600);

    /* ---------- 1. 术语表 ---------- */
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({
        enabled: true, termEnabled: true, termTable: 'Zelda=塞尔达',
        target: 'zh-CN', skipSameLang: false,
      });
      await new Promise((r) => setTimeout(r, 400)); // 等 storage.onChanged 派发到内容脚本
      window.__addMsg('9001', 'I finally beat Zelda last night');
      return true;
    })()`);
    await sleep(2000);
    const term = await cdp.eval(`(() => {
      const el = document.getElementById('message-content-9001');
      const tr = el && el.querySelector('.dxt-trans .dxt-text');
      return tr ? tr.textContent : '';
    })()`);
    record(
      !!(term && term.includes('塞尔达')),
      '术语表强制译名生效',
      term || '没有译文'
    );

    /* ---------- 2. 译文样式 ---------- */
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ transStyle: 'marker' });
      window.__addMsg('9002', 'This is a style test message');
      return true;
    })()`);
    await sleep(1800);
    const style = await cdp.eval(`(() => {
      const el = document.getElementById('message-content-9002');
      const tr = el && el.querySelector('.dxt-trans');
      return tr ? tr.className : '';
    })()`);
    record(!!(style && /dxt-ts-marker/.test(style)), '译文样式 class 已应用', style || '没有译文块');

    /* ---------- 3. 悬停显示原文 ---------- */
    const hover = await cdp.eval(`(async () => {
      const el = document.getElementById('message-content-9002');
      const tr = el.querySelector('.dxt-trans');
      const txt = tr.querySelector('.dxt-text');
      const before = txt.textContent;
      tr.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
      await new Promise((r) => setTimeout(r, 60));
      const during = txt.textContent;
      tr.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
      await new Promise((r) => setTimeout(r, 60));
      const after = txt.textContent;
      return { before, during, after };
    })()`);
    record(
      !!(hover && hover.during !== hover.before && hover.after === hover.before),
      '悬停显示原文、移开恢复译文',
      hover ? (hover.during || '').slice(0, 30) : '无'
    );

    /* ---------- 4. 朗读 + 收藏按钮 ---------- */
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ ttsEnabled: true, favEnabled: true });
      window.__addMsg('9003', 'Please favourite this sentence');
      return true;
    })()`);
    await sleep(1800);
    const tools = await cdp.eval(`(() => {
      const el = document.getElementById('message-content-9003');
      const tr = el && el.querySelector('.dxt-trans');
      return {
        tts: !!(tr && tr.querySelector('.dxt-tts')),
        fav: !!(tr && tr.querySelector('.dxt-fav')),
      };
    })()`);
    record(!!(tools && tools.tts && tools.fav), '译文旁有朗读与收藏按钮', JSON.stringify(tools));

    const fav = await cdp.eval(`(async () => {
      const el = document.getElementById('message-content-9003');
      const btn = el.querySelector('.dxt-fav');
      btn.click();
      await new Promise((r) => setTimeout(r, 400));
      const r = await chrome.storage.local.get('dxt_fav_words');
      const list = r.dxt_fav_words || [];
      return { n: list.length, first: list[0] && list[0].src, star: btn.textContent };
    })()`);
    record(
      !!(fav && fav.n === 1 && fav.star === '★'),
      '点收藏后写入生词本并点亮星标',
      fav ? fav.n + ' 条 / ' + fav.star : '无'
    );

    /* ---------- 5. 规则跳过 ---------- */
    await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ rulesEnabled: true, rulesList: '-刷屏' });
      await new Promise((r) => setTimeout(r, 400));
      window.__addMsg('9004', '这是刷屏内容不要翻译');
      window.__addMsg('9005', 'This one should still be translated');
      return true;
    })()`);
    await sleep(2200);
    const rules = await cdp.eval(`(() => {
      const a = document.getElementById('message-content-9004');
      const b = document.getElementById('message-content-9005');
      return {
        denied: !a.querySelector('.dxt-trans'),
        deniedState: a.dataset.dxtState || '',
        allowed: !!b.querySelector('.dxt-trans'),
      };
    })()`);
    record(
      !!(rules && rules.denied && rules.deniedState === 'skip'),
      '规则 -关键词 命中后跳过翻译',
      rules ? 'state=' + rules.deniedState : '无'
    );
    record(!!(rules && rules.allowed), '未命中的消息照常翻译');

    /* ---------- 6. 快捷键命令 ---------- */
    const cmd = await cdp.eval(`(async () => {
      const before = (await chrome.storage.sync.get('enabled')).enabled;
      chrome._onMessage({ type: 'dxt-command', command: 'toggle-translate' }, {}, () => {});
      await new Promise((r) => setTimeout(r, 500));
      const after = (await chrome.storage.sync.get('enabled')).enabled;
      return { before, after };
    })()`);
    record(
      !!(cmd && cmd.before !== cmd.after),
      '快捷键 Alt+Q 能切换自动翻译',
      cmd ? cmd.before + ' → ' + cmd.after : '无'
    );

    /* ---------- 7. 面板里的新分区与按钮 ---------- */
    const panel = await cdp.eval(`(async () => {
      const fab = document.querySelector('.dxt-fab');
      if (fab) fab.click();
      await new Promise((r) => setTimeout(r, 600));
      const p = document.getElementById('dxt-panel');
      if (!p) return { open: false };
      const txt = p.textContent;
      const btns = Array.from(p.querySelectorAll('.dxt-p-btn')).map((b) => b.textContent.trim());
      return {
        open: true,
        sections: p.querySelectorAll('.dxt-p-section').length,
        hasSearch: !!p.querySelector('.dxt-p-search-input'),
        hasTermArea: !!p.querySelector('[data-k="termTable"]'),
        hasRulesArea: !!p.querySelector('[data-k="rulesList"]'),
        hasStyleSelect: !!p.querySelector('[data-k="transStyle"]'),
        hasExport: btns.some((t) => /导出设置/.test(t)),
        hasImport: btns.some((t) => /导入设置/.test(t)),
        btnList: btns.join('|'),
        text: txt.slice(0, 0),
      };
    })()`);
    record(!!(panel && panel.open), '面板可打开');
    record(!!(panel && panel.hasSearch), '面板有设置项搜索框');
    record(!!(panel && panel.hasTermArea && panel.hasRulesArea), '面板有术语表与规则输入框');
    record(!!(panel && panel.hasStyleSelect), '面板有译文样式选择');
    record(
      !!(panel && panel.hasExport && panel.hasImport),
      '面板有导入 / 导出设置按钮',
      panel ? String(panel.btnList).slice(0, 90) : '无'
    );

    /* ---------- 8. 界面语言 ---------- */
    const lang = await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ uiLang: 'en' });
      await new Promise((r) => setTimeout(r, 700));
      const fab = document.querySelector('.dxt-fab');
      // 面板已开，切语言后重建；再开一次确保读到新值
      const p = document.getElementById('dxt-panel');
      const txt = p ? p.textContent : '';
      return { en: /Settings|Appearance|Glossary/.test(txt), sample: txt.slice(0, 40) };
    })()`);
    record(!!(lang && lang.en), '界面语言切英文后面板文案变化', lang ? lang.sample : '无');

    // 恢复中文，避免影响后续用例
    await cdp.eval(`(async () => { await chrome.storage.sync.set({ uiLang: 'zh' }); return true; })()`);
  } catch (e) {
    record(false, '新功能集成测试', e.message);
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
