'use strict';

// 无浏览器环境下只模拟面板构建、搜索、切换所需的 DOM 操作。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

class Element {
  children = [];
  className = '';
  dataset = {};
  attrs = {};
  handlers = {};
  style = { setProperty() {} };
  label = '';
  value = '';
  set textContent(v) { this.label = v; }
  get textContent() { return this.label + this.children.map((n) => n.textContent).join(''); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  appendChild(node) {
    if (node.parent) node.parent.children = node.parent.children.filter((child) => child !== node);
    node.parent = this;
    this.children.push(node);
  }
  append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }
  prepend(node) { this.appendChild(node); this.children.unshift(this.children.pop()); }
  matches(selector) {
    return selector.split(', ').some((sel) => sel === '[data-k]'
      ? Boolean(this.dataset.k) : this.className.split(' ').includes(sel.slice(1)));
  }
  querySelector(sel) {
    for (const child of this.children) {
      const found = child.matches(sel) ? child : child.querySelector(sel);
      if (found) return found;
    }
    return null;
  }
  get visible() { return !this.hidden && (!this.parent || this.parent.visible); }
}

const ctx = vm.createContext({
  clearTimeout() {}, setTimeout() { return 1; },
  document: { createElement: () => new Element(), body: new Element() },
  SITE: 'discord', consecutiveFailures: 3, chrome: { runtime: { getManifest: () => ({ version: 'test' }) } },
});
vm.runInContext('var window = globalThis;', ctx);
for (const file of ['settings', 'langs', 'extras']) vm.runInContext(read('shared/' + file + '.js'), ctx);
const content = read('content/content.js');
const code = content.slice(content.indexOf('  const PANEL_ID ='), content.indexOf('  function syncPanel()'));
const root = vm.runInContext(`
  const DEFAULTS = DXT_DEFAULTS, X = DXT_EXTRAS, T = (key) => X.translate('zh', key);
  ${code}
  buildPanel();
`, ctx);
root.hidden = false;
const find = (cls) => root.querySelector('.dxt-p-' + cls);
const tabs = find('nav').children;
const body = find('body');
const search = find('search-input');
const sections = () => body.children.filter((n) => n.visible && n.matches('.dxt-p-section'));
assert.equal(tabs.length, 6);
assert.equal(sections().length, 2);
assert.equal(body.children[0], find('warn'));
for (const [i, tab] of tabs.entries()) {
  tab.handlers.click();
  assert.equal(tab.attrs['aria-pressed'], 'true');
  assert.deepEqual(sections().length, [2, 1, 2, 2, 3, 0][i]);
  assert.equal(find('actions').visible, i === 5);
  assert(find('dock').querySelector('.primary').visible);
}
function filter(q) {
  search.value = q;
  search.handlers.input();
}
filter('asrLang');
assert.equal(sections().length, 1);
assert.equal(sections()[0].children.filter((n) => n.visible && n.matches('.dxt-p-field')).length, 1);
filter('跳过');
assert.equal(sections().length, 2); // 同时命中常用和规则
filter('跳过已是');
assert.equal(sections().length, 1);
assert(!find('actions').visible);
filter('no-results-1234');
assert(find('empty').visible);
filter('');
assert(!find('empty').visible);
assert(find('actions').visible);
console.log('✓ 面板分组、失败提示、搜索过滤及固定操作区');

(async () => {
  const button = find('actions').children.find((n) => n.textContent === '测试翻译源');
  assert(button);
  const sent = [];
  ctx.chrome.runtime.sendMessage = async (msg) => { sent.push(msg); return { ok: true, text: 'ok' }; };
  vm.runInContext("panelVals.provider = 'google'; panelVals.target = 'en';", ctx);
  await button.handlers.click({ currentTarget: button });
  assert.equal(sent[0].bypassCache, true);
  assert.equal(sent[0].provider, 'google');
  assert.match(sent[0].text, /你好/);
  let builtin;
  ctx.builtinTranslate = async (text, target) => { builtin = target; return { ok: true, text: 'ok' }; };
  vm.runInContext("panelVals.provider = 'builtin'; panelVals.target = 'zh-TW';", ctx);
  await button.handlers.click({ currentTarget: button });
  assert.equal(builtin, 'zh-TW');
  assert.equal(sent.length, 1);
  assert.equal(button.disabled, false);
  console.log('✓ 面板测试绕过缓存，固定内置翻译不请求网络');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
