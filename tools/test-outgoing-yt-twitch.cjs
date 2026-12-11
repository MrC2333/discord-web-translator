/* YouTube / Twitch 的「发送前翻译」验证
 *
 * 流程：打开设置 → 输入一段外语 → 按回车 → 应发出译文而不是原文
 *
 * 用法：node tools/test-outgoing-yt-twitch.cjs
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9955 + (process.pid % 80);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-out-'));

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

    async function run(site, file) {
      await cdp.send('Page.navigate', {
        url: 'file:///' + path.join(ROOT, 'test', file).replace(/\\/g, '/'),
      });
      await sleep(2600);

      // 打开「发送前翻译」，目标语言中文。
      // 注意：mock 的 storage 是页面内存，navigate 会重置，所以不能"设置后再刷新"，
      // 而是直接写 storage 让内容脚本的 onChanged 把设置同步进去。
      await cdp.eval(`(async () => {
        await chrome.storage.sync.set({ outgoingEnabled: true, outgoingTarget: 'zh-CN', enabled: true });
        return true;
      })()`);
      await sleep(600);

      const r = await cdp.eval(`(async () => {
        const input = document.getElementById('input');
        if (!input) return { ok: false, reason: 'no input' };
        window.__sent = [];
        input.focus();
        input.innerText = 'Hello everyone, are you ready for the update?';
        await new Promise((res) => setTimeout(res, 120));
        // 模拟用户按回车（keydown 冒泡到 window，内容脚本在捕获阶段处理）
        input.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
          bubbles: true, cancelable: true,
        }));
        // 等翻译 + 写回 + 派发 Enter
        await new Promise((res) => setTimeout(res, 2500));
        return { ok: true, sent: window.__sent.slice(), left: input.innerText };
      })()`);
      record(!!(r && r.ok), site + '：输入框可识别', r && r.reason ? r.reason : '');
      const sentText = (r && r.sent && r.sent[0]) || '';
      // 判定标准：发出的不是原文，且含有中文（目标语言）
      const isTranslated = !!sentText && !/^Hello everyone/i.test(sentText) && /[\u4e00-\u9fff]/.test(sentText);
      record(isTranslated, site + '：发出的是译文而不是原文', sentText.slice(0, 60) || '没有发出任何内容');
    }

    await run('YouTube', 'mock-youtube-send.html');
    await run('Twitch', 'mock-twitch-send.html');

    // 反向验证：只做「模拟粘贴」的旧写法，模型不会同步，发出去就是原文。
    // 这条用例保证上面那两条通过不是因为 mock 太宽松。
    {
      await cdp.send('Page.navigate', {
        url: 'file:///' + path.join(ROOT, 'test', 'mock-youtube-send.html').replace(/\\/g, '/'),
      });
      await sleep(2400);
      const legacy = await cdp.eval(`(async () => {
        const input = document.getElementById('input');
        window.__sent = [];
        input.focus();
        input.innerText = 'Hello everyone';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 60));
        document.execCommand('selectAll');
        const dt = new DataTransfer();
        dt.setData('text/plain', '大家好');
        input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
        await new Promise((r) => setTimeout(r, 120));
        const domText = (input.innerText || '').trim();
        const modelText = window.__model();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 120));
        return { domText, modelText, sent: window.__sent.slice() };
      })()`);
      record(
        !!(legacy && legacy.domText === '大家好' && legacy.modelText === 'Hello everyone' && legacy.sent[0] === 'Hello everyone'),
        '反向验证：只粘贴不改模型 → 发出去是原文',
        legacy ? 'DOM=' + legacy.domText + ' | 模型=' + legacy.modelText + ' | 发出=' + legacy.sent[0] : '无'
      );
    }

    // 诊断里要能看到发送框信息
    {
      await cdp.send('Page.navigate', {
        url: 'file:///' + path.join(ROOT, 'test', 'mock-youtube-send.html').replace(/\\/g, '/'),
      });
      await sleep(2400);
      const diag = await cdp.eval(`(() => {
        const fn = chrome && chrome._onMessage;
        if (typeof fn !== 'function') return { err: 'no listener' };
        let out = null;
        fn({ type: 'diagnose' }, {}, (r) => { out = r; });
        return out;
      })()`);
      const og = diag && diag.outgoing;
      record(!!og, '诊断包含发送框信息', og ? 'enabled=' + og.enabled : '无');
      record(
        !!(og && og.composer && /input/i.test(og.composer.id || '')),
        '诊断能报出输入框',
        og && og.composer ? og.composer.tag + '#' + og.composer.id : '未找到'
      );
      record(
        !!(og && Array.isArray(og.strategy) && og.strategy[0] === 'insertText'),
        '诊断报出写回策略顺序',
        og && og.strategy ? og.strategy.join(' → ') : '无'
      );
    }

    // 聊天在 iframe 里时，顶层诊断要能拿到子框架回传的输入框信息
    {
      await cdp.send('Page.navigate', {
        url: 'file:///' + path.join(ROOT, 'test', 'mock-youtube-frame.html').replace(/\\/g, '/'),
      });
      await sleep(4200); // 等子框架上报（1.2 秒后首报）
      const diag = await cdp.eval(`(() => {
        const fn = chrome && chrome._onMessage;
        if (typeof fn !== 'function') return { err: 'no listener' };
        let out = null;
        fn({ type: 'diagnose' }, {}, (r) => { out = r; });
        return out;
      })()`);
      record(!!(diag && diag.inFrame === false), '顶层诊断标记 inFrame=false', diag ? String(diag.inFrame) : '无');
      const frames = (diag && diag.frames) || [];
      record(frames.length > 0, '顶层诊断收到子框架回传', frames.length + ' 份');
      const fOg = frames[0] && frames[0].outgoing;
      record(
        !!(fOg && fOg.inFrame === true && fOg.composer),
        '子框架回传里带着输入框信息',
        fOg && fOg.composer ? fOg.composer.tag + '#' + fOg.composer.id : '无'
      );
    }

    // 悬浮按钮不应在子框架里重复出现：这里检查主页面只有 1 个
    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-youtube.html').replace(/\\/g, '/'),
    });
    await sleep(2600);
    const fabCount = await cdp.eval(`document.querySelectorAll('.dxt-fab').length`);
    record(fabCount === 1, '主页面只有一个悬浮按钮', '数量=' + fabCount);

    /* ---------- textarea 输入框 + 搜索栏（Fluxer 的情况） ---------- */
    await cdp.send('Page.navigate', {
      url: 'file:///' + path.join(ROOT, 'test', 'mock-textarea-send.html').replace(/\\/g, '/'),
    });
    await sleep(2400);

    // textarea 里回车：应当被拦下并翻成英文
    const ta = await cdp.eval(`(async () => {
      await chrome.storage.sync.set({ enabled: true, outgoingEnabled: true, outgoingTarget: 'en' });
      await new Promise((r) => setTimeout(r, 400));
      const c = document.getElementById('composer');
      c.focus();
      c.value = '你好，今天天气不错';
      c.dispatchEvent(new Event('input', { bubbles: true }));
      c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 1800));
      return { value: c.value, enters: window.__enters.composer };
    })()`);
    // 输入框里的内容必须被改写过（翻完再发）
    record(
      !!(ta && ta.value && ta.value !== '你好，今天天气不错'),
      'textarea 输入框回车后内容被翻译替换',
      ta ? String(ta.value).slice(0, 40) : '无'
    );
    // 页面只应收到 1 次 Enter —— 那是翻译完成后扩展自己派发的「发送」，
    // 说明原来那次回车被拦下了、没有提前把原文发出去
    record(
      !!(ta && ta.enters === 1),
      'textarea 的原始 Enter 被拦下，只在翻译后派发一次',
      ta ? '页面收到 ' + ta.enters + ' 次' : '无'
    );

    // 搜索栏里回车：不该被当成消息输入框翻译
    const sb = await cdp.eval(`(async () => {
      const s = document.querySelector('.LexicalSearchInput-editable');
      s.focus();
      s.textContent = '你好';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 900));
      return { text: s.textContent, enters: window.__enters.search };
    })()`);
    record(
      !!(sb && sb.enters === 1 && sb.text === '你好'),
      '搜索栏回车不会被当成消息翻译',
      sb ? '页面收到 ' + sb.enters + ' 次 / 内容=' + sb.text : '无'
    );

    // 诊断要能分辨「消息框」与「搜索框」
    const diag2 = await cdp.eval(`(() => {
      let out = null;
      chrome._onMessage({ type: 'diagnose' }, {}, (r) => { out = r; });
      return out && out.outgoing ? out.outgoing : null;
    })()`);
    record(
      !!(diag2 && diag2.composerCount >= 1 && diag2.searchCount >= 1),
      '诊断区分消息输入框与搜索框',
      diag2 ? 'composer=' + diag2.composerCount + ' search=' + diag2.searchCount : '无'
    );
    record(
      !!(diag2 && diag2.composer && diag2.composer.tag === 'textarea'),
      '诊断识别出 textarea 输入框',
      diag2 && diag2.composer ? diag2.composer.tag : '无'
    );
  } catch (e) {
    record(false, '发送前翻译测试', e.message);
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
