/* 对生产代码做 DOM 单测，不需要真实聊天记录、网络和扩展权限。 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '../content/content.js'), 'utf8');
const part = (start, end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + 1);
  assert(a >= 0 && b > a, start);
  return source.slice(a, b);
};

class Node {
  nodeType = 1;
  dataset = {};
  attrs = {};
  children = [];
  handlers = {};
  className = '';
  bg = 'transparent';
  classList = {
    contains: (k) => this.className.split(' ').includes(k),
    add: (k) => { if (!this.classList.contains(k)) this.className += ' ' + k; },
    toggle: (k, enabled = !this.classList.contains(k)) => {
      if (enabled) this.classList.add(k);
      else this.className = this.className.split(' ').filter((c) => c !== k).join(' ');
      return enabled;
    },
  };
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(type, cb) { this.handlers[type] = cb; }
  removeEventListener(type) { delete this.handlers[type]; }
  append(...els) { this.children.push(...els); }
  insertBefore(el, before) { this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, el); }
  querySelector(q) {
    if (q.startsWith(':scope')) return this.meta || null;
    return this.children.find((el) => el.classList.contains(q.slice(1))) || null;
  }
}

const code = [
  part('  let pageIsLight =', '  /* ---------------- 频道列表翻译'),
  part('  const TRANS_STYLES =', '  const TTS_LANG ='),
  part('  function refreshTransBlocks()', '  function renderQuote('),
].join('\n');

for (const site of ['discord', 'telegram-a', 'telegram-k', 'fluxer', 'twitch', 'youtube']) {
  const html = new Node(), body = new Node(), host = new Node(), panelRoot = new Node();
  const media = new Node();
  const document = Object.assign(new Node(), {
    documentElement: html, body, createElement: () => new Node(),
    querySelector: () => host, querySelectorAll: (selector) => selector === '.dxt-trans' ? [block] : [host],
  });
  let update, nextFrame, disconnected = false;
  const ctx = vm.createContext({
    SITE: site, TRANS_CLS: 'dxt-trans', document, panelRoot,
    settings: { favEnabled: false, hoverOriginal: false, panelGlass: true },
    T: (key) => key, sources: new WeakMap(),
    getComputedStyle: (el) => ({ backgroundColor: el.bg, color: 'rgb(30, 30, 30)' }),
    isTelegram: () => site.startsWith('telegram'), isYouTube: () => site === 'youtube',
    isFluxer: () => site === 'fluxer', isTwitch: () => site === 'twitch',
    window: { matchMedia: () => media },
    MutationObserver: class {
      constructor(fn) { update = fn; }
      observe() {}
      disconnect() { disconnected = true; }
    },
    requestAnimationFrame(fn) { nextFrame = fn; return 1; }, cancelAnimationFrame() {},
  });
  vm.runInContext(code, ctx);
  if (site === 'discord') html.className = 'theme-dark';
  if (site === 'telegram-a') body.className = 'night';
  if (site === 'telegram-k') html.className = 'night-mode';
  if (site === 'fluxer') host.dataset.theme = 'dark';
  if (site === 'youtube') html.setAttribute('dark', '');
  if (site === 'twitch') host.className = 'tw-root--theme-dark';
  const stop = ctx.watchSiteTheme();
  assert.equal(html.dataset.dxtTheme, 'dark', site);
  assert(panelRoot.classList.contains('dxt-dark'));
  assert.equal(panelRoot.dataset.glass, 'true');
  assert.equal(html.dataset.dxtSite, site.startsWith('telegram') ? 'telegram' : site);
  const message = new Node();
  if (site.startsWith('telegram')) {
    message.meta = new Node();
    message.append(message.meta);
  }
  ctx.render(message, 'Ready?', '准备好了吗？', 'en');
  let block = message.children[0];
  assert.equal(block.dataset.layout, 'inline');
  assert.equal(ctx.translationLayout('a\nb', '换行', 'auto', site), 'below');
  assert.equal(ctx.translationLayout('x'.repeat(70), '长', 'auto', site), 'below');
  assert.equal(ctx.translationLayout('x'.repeat(70), '长', 'inline', site), 'inline');
  assert.equal(ctx.translationLayout('x'.repeat(30), '准备好', 'auto', site),
    ['twitch', 'youtube'].includes(site) ? 'below' : 'inline');

  html.className = body.className = host.className = '';
  html.attrs = {};
  host.dataset = {};
  host.bg = 'rgb(246, 250, 255)';
  ctx.settings.panelGlass = false;
  update();
  nextFrame();
  assert.equal(html.dataset.dxtTheme, 'light');
  assert(panelRoot.classList.contains('dxt-light') && !panelRoot.classList.contains('dxt-dark'));
  assert.equal(panelRoot.dataset.glass, 'false');

  const cls = { youtube: 'dxt-yt-trans', twitch: 'dxt-twitch-trans', fluxer: 'dxt-post-trans' }[site];
  if (cls) block.classList.add(cls);
  block.querySelector('.dxt-badge').handlers.click({ stopPropagation() {}, preventDefault() {} });
  ctx.settings.transLayout = 'below';
  const original = block;
  ctx.refreshLayouts();
  assert.equal(block, original);
  assert.equal(block.dataset.layout, 'below');
  assert(block.classList.contains('dxt-collapsed'));
  block.replaceWith = (next) => { block = next; };
  ctx.refreshTransBlocks();
  assert.equal(block.dataset.layout, 'below');
  assert.equal(block.querySelector('.dxt-badge').attrs['aria-expanded'], 'false');
  assert(block.classList.contains('dxt-collapsed'));
  if (cls) assert(block.classList.contains(cls));
  stop();
  assert(disconnected);
  console.log('✓', site, '主题切换、行内布局与重绘');
}
