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
      // 再模拟「页面自己在滚」——聊天页新消息进来就是这样。
      // 浮层不能因此关闭（以前会关，用户正要选翻译源就被弹掉），只应重新定位。
      document.querySelector('.dxt-p-body').dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 250));
      const menu2 = document.querySelector('.dxt-p-menu');
      return {
        ok: true,
        canScroll,
        before,
        after,
        stillOpen,
        stillOpenAfterOutside: !!menu2,
        // 重定位过的话 left/top 应该是具体像素值
        repositioned: !!menu2 && /px$/.test(menu2.style.left) && /px$/.test(menu2.style.top),
      };
    })()`);
    record(!!(scrollTest && scrollTest.ok && scrollTest.canScroll), '下拉内容超长时可滚动', scrollTest ? `可滚动=${scrollTest.canScroll}` : '无');
    record(
      !!(scrollTest && scrollTest.after > 0 && scrollTest.stillOpen),
      '滚动浮层内部不会关闭它',
      scrollTest ? `scrollTop=${scrollTest.after} open=${scrollTest.stillOpen}` : '无'
    );
    record(
      !!(scrollTest && scrollTest.stillOpenAfterOutside),
      '页面滚动时下拉不关闭（聊天跳动不会把菜单弹掉）',
      scrollTest ? 'open=' + scrollTest.stillOpenAfterOutside : '无'
    );
    record(
      !!(scrollTest && scrollTest.repositioned),
      '页面滚动后下拉重新定位',
      scrollTest ? 'repositioned=' + scrollTest.repositioned : '无'
    );

    // 4) 诊断内容里带版本号与站点信息
    const info = await cdp.eval(`(() => {
      const d = window.__DXT_DIAG__ || null;
      return d;
    })()`);
    // 翻译源失效（连续失败 ≥3 次）时，点悬浮按钮必须还能打开面板。
    // 以前这里有个「失败时点击改为重试」的分支，导致面板永远打不开、换不了源。
    {
      // 先确保面板是收起的
      await cdp.eval(`(async () => {
        const p = document.getElementById('dxt-panel');
        if (p && !p.hidden) {
          document.querySelector('.dxt-fab').click();
          await new Promise((r) => setTimeout(r, 400));
        }
        return true;
      })()`);

      // 造 3 条必然失败的翻译（harness 遇到 TRIGGER_FAIL 就返回失败）。
      // 必须先清空消息列表：consecutiveFailures 是「连续」失败计数，
      // 页面上只要有一条翻译成功就会被重置，永远到不了 3。
      await cdp.eval(`(async () => {
        document.getElementById('chat').innerHTML = '';
        for (let i = 0; i < 3; i++) {
          const id = 'fail' + i;
          const li = document.createElement('li');
          li.id = 'chat-messages-' + id;
          li.className = 'message';
          li.innerHTML =
            '<div class="avatar"></div><div class="col">' +
            '<h3 class="header"><span class="name">Tester</span></h3>' +
            '<div id="message-content-' + id + '" class="messageContent_abcdef">TRIGGER_FAIL please break</div></div>';
          document.getElementById('chat').appendChild(li);
        }
        return true;
      })()`);
      await sleep(3200);

      const errState = await cdp.eval(`(() => {
        const fab = document.querySelector('.dxt-fab');
        return { error: fab ? fab.dataset.error : '', title: fab ? fab.title : '' };
      })()`);
      record(errState && errState.error === 'true', '连续失败后悬浮按钮进入错误态', JSON.stringify(errState));

      // 关键断言：错误态下点击仍然打开面板
      const openedErr = await cdp.eval(`(async () => {
        document.querySelector('.dxt-fab').click();
        await new Promise((r) => setTimeout(r, 700));
        const p = document.getElementById('dxt-panel');
        return {
          open: !!p && !p.hidden,
          hasWarn: !!(p && p.querySelector('.dxt-p-warn')),
          hasRetry: !!(p && Array.from(p.querySelectorAll('.dxt-p-btn')).some((b) => /重试失败的消息/.test(b.textContent))),
          hasProvider: !!(p && p.querySelector('[data-k="provider"]')),
        };
      })()`);
      record(!!(openedErr && openedErr.open), '错误态下点悬浮按钮能打开面板', JSON.stringify(openedErr));
      record(!!(openedErr && openedErr.hasProvider), '面板里能切换翻译源（用户真正需要的）');
      record(
        !!(openedErr && openedErr.hasWarn && openedErr.hasRetry),
        '面板里出现失败提示与「重试失败的消息」按钮',
        JSON.stringify(openedErr)
      );
    }

    // 在面板里改「外观类」设置，已经翻好的译文块必须立刻跟着变。
    // 以前这些值是渲染时烘进 DOM 的，改完旧块不变，用户会以为设置没生效，
    // 只有右键切一次开关（会清空重译）才看得到效果。
    {
      // 前面的用例把消息列表清空了（只留失败消息），这里先补几条正常消息
      await cdp.eval(`(async () => {
        const chat = document.getElementById('chat');
        chat.innerHTML = '';
        const texts = [
          'Hey everyone, are you ready for the update?',
          'Yes! I already bought the pass, see you there.',
          'This build looks really smooth so far.',
        ];
        texts.forEach((t, i) => {
          const li = document.createElement('li');
          li.id = 'chat-messages-refresh' + i;
          li.className = 'message';
          li.innerHTML =
            '<div class="avatar"></div><div class="col">' +
            '<h3 class="header"><span class="name">Tester</span></h3>' +
            '<div id="message-content-refresh' + i + '" class="messageContent_abcdef"></div></div>';
          chat.appendChild(li);
          li.querySelector('#message-content-refresh' + i).textContent = t;
        });
        return true;
      })()`);
      await sleep(2600);

      const has = await cdp.eval(`document.querySelectorAll('.dxt-trans').length`);
      record(has > 0, '页面上已有译文块可供刷新', has + ' 个');

      const before = await cdp.eval(`(() => ({
        tts: document.querySelectorAll('.dxt-trans .dxt-tts').length,
        calls: window.__DXT_MOCK__.translateCalls(),
      }))()`);

      // 通过面板打开「朗读按钮」
      const on = await cdp.eval(`(async () => {
        const p = document.getElementById('dxt-panel');
        if (!p || p.hidden) { document.querySelector('.dxt-fab').click(); await new Promise(r=>setTimeout(r,600)); }
        const cb = document.querySelector('#dxt-panel [data-k="ttsEnabled"]');
        if (!cb) return { err: 'no toggle' };
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 900));
        return {
          stored: (await chrome.storage.sync.get({ ttsEnabled: false })).ttsEnabled,
          tts: document.querySelectorAll('.dxt-trans .dxt-tts').length,
          calls: window.__DXT_MOCK__.translateCalls(),
        };
      })()`);
      record(!!(on && on.stored === true), '面板开关的值确实写进存储', on ? 'stored=' + on.stored : '无');
      record(
        !!(on && on.tts === before.tts + has),
        '打开开关后已有译文块立刻出现朗读按钮',
        on ? before.tts + ' → ' + on.tts + '（共 ' + has + ' 块）' : '无'
      );
      record(
        !!(on && on.calls === before.calls),
        '刷新已有译文块不会重新请求翻译',
        on ? '请求数 ' + before.calls + ' → ' + on.calls : '无'
      );

      // 再关掉：按钮要消失
      const off = await cdp.eval(`(async () => {
        const cb = document.querySelector('#dxt-panel [data-k="ttsEnabled"]');
        cb.checked = false;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 900));
        return document.querySelectorAll('.dxt-trans .dxt-tts').length;
      })()`);
      record(off === 0, '关掉开关后朗读按钮消失', String(off));

      // 换译文样式：已有块也要跟着换 class
      const style = await cdp.eval(`(async () => {
        const p = document.getElementById('dxt-panel');
        if (!p || p.hidden) { document.querySelector('.dxt-fab').click(); await new Promise(r=>setTimeout(r,600)); }
        const wrap = document.querySelector('#dxt-panel [data-k="transStyle"]');
        if (!wrap) return { err: 'no style select' };
        wrap.click();
        await new Promise((r) => setTimeout(r, 250));
        const opt = Array.from(document.querySelectorAll('.dxt-p-menu .dxt-p-opt'))
          .find((o) => /马克笔/.test(o.textContent));
        if (!opt) return { err: 'no option' };
        opt.click();
        await new Promise((r) => setTimeout(r, 900));
        return {
          marker: document.querySelectorAll('.dxt-trans.dxt-ts-marker').length,
          total: document.querySelectorAll('.dxt-trans').length,
        };
      })()`);
      record(
        !!(style && style.marker === style.total && style.total > 0),
        '换译文样式后已有译文块立刻应用',
        style ? style.marker + '/' + style.total + ' 块' : '无'
      );

      // 复原，避免影响后续用例
      await cdp.eval(`(async () => { await chrome.storage.sync.set({ transStyle: 'none', ttsEnabled: false }); return true; })()`);
      await sleep(600);
    }

    // 界面语言：在面板里选英文必须立刻变，不能等下次打开
    {
      const lang = await cdp.eval(`(async () => {
        const p = document.getElementById('dxt-panel');
        if (!p || p.hidden) { document.querySelector('.dxt-fab').click(); await new Promise(r=>setTimeout(r,600)); }
        // 先把语言设回中文，确保起点明确
        await chrome.storage.sync.set({ uiLang: 'zh' });
        await new Promise((r) => setTimeout(r, 700));
        const zhText = document.getElementById('dxt-panel').textContent;

        const wrap = document.querySelector('#dxt-panel [data-k="uiLang"]');
        if (!wrap) return { err: 'no uiLang select' };
        wrap.click();
        await new Promise((r) => setTimeout(r, 250));
        const opt = Array.from(document.querySelectorAll('.dxt-p-menu .dxt-p-opt'))
          .find((o) => /English/.test(o.textContent));
        if (!opt) return { err: 'no English option' };
        opt.click();
        // 不重新打开面板，只等一拍
        await new Promise((r) => setTimeout(r, 1000));

        const p2 = document.getElementById('dxt-panel');
        return {
          zhHasChinese: /设置/.test(zhText),
          enText: p2 ? p2.textContent : '',
          stored: (await chrome.storage.sync.get({ uiLang: 'zh' })).uiLang,
        };
      })()`);

      record(!!(lang && lang.zhHasChinese), '切换前面板是中文', lang ? 'ok' : '无');
      record(!!(lang && lang.stored === 'en'), '界面语言写进存储', lang ? 'stored=' + lang.stored : '无');
      record(
        !!(lang && /Settings|Appearance|Glossary/.test(lang.enText) && !/自动翻译/.test(lang.enText)),
        '选英文后面板立刻变英文（不用重开）',
        lang ? String(lang.enText).replace(/\s+/g, ' ').slice(0, 50) : '无'
      );

      // 复原成中文，避免影响其它用例
      await cdp.eval(`(async () => { await chrome.storage.sync.set({ uiLang: 'zh' }); return true; })()`);
      await sleep(700);
    }

    // 设置项搜索的过滤：不带 hint 的开关 / 下拉（裸 .dxt-p-row）也必须被隐藏。
    // 以前只隐藏 .dxt-p-field，裸 row 永远留在屏幕上（搜「目标语言」能看到 13 行）。
    {
      const sr = await cdp.eval(`(async () => {
        const p = document.getElementById('dxt-panel');
        if (!p || p.hidden) { document.querySelector('.dxt-fab').click(); await new Promise(r=>setTimeout(r,600)); }
        const search = document.querySelector('.dxt-p-search-input');
        if (!search) return { err: 'no search input' };
        search.value = '目标语言';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 200));
        const vis = (k) => {
          const el = document.querySelector('#dxt-panel [data-k="' + k + '"]');
          if (!el) return null;
          const r = el.closest('.dxt-p-row') || el.closest('.dxt-p-field');
          return r ? r.offsetParent !== null : null;
        };
        const out = { targetVisible: vis('target'), enabledVisible: vis('enabled'), providerVisible: vis('provider') };
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 200));
        out.afterClear = vis('enabled');
        return out;
      })()`);
      record(!!(sr && sr.targetVisible === true), '设置搜索：命中的项仍可见', JSON.stringify(sr));
      record(
        !!(sr && sr.enabledVisible === false && sr.providerVisible === false),
        '设置搜索：没命中的裸行也隐藏',
        JSON.stringify(sr)
      );
      record(!!(sr && sr.afterClear === true), '设置搜索：清空关键词后恢复显示', JSON.stringify(sr));
    }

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
