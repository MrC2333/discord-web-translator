'use strict';

// 隔离运行真实 offscreen 和 Service Worker，只给前者 chrome.runtime。
// 用 PCM 驱动音频回调，识别响应由测试控制，不需要设备、权限或外网。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const sent = [], pending = [], tracks = [];
  let worker, documentListener, processor, exists = false;
  const getURL = (file) => 'chrome-extension://test/' + file;
  const doc = { url: getURL('offscreen/offscreen.html') };
  function call(listener, msg, sender) {
    return new Promise((resolve) => {
      if (listener(msg, sender, resolve) !== true) resolve(null);
    });
  }
  const request = (msg, sender = {}) => call(worker, msg, sender);
  const runtime = {
    getURL,
    onMessage: { addListener(fn) { worker = fn; } },
    sendMessage: (msg) => call(documentListener, msg, {}),
  };
  const chrome = {
    runtime, storage: {},
    tabs: { async sendMessage(id, msg, opts) { sent.push({ id, msg, opts }); return { ok: true }; } },
    tabCapture: { async getMediaStreamId({ targetTabId }) { return 'stream-' + targetTabId; } },
    offscreen: {
      async hasDocument() { return exists; },
      async createDocument() { exists = true; },
      async closeDocument() { exists = false; },
    },
  };
  vm.runInNewContext(read('background/service-worker.js'), { chrome, setTimeout, clearTimeout, TextEncoder });
  const audioNode = () => ({ connect() {}, disconnect() {} });
  const sandbox = {
    console: { log() {} }, btoa,
    chrome: { runtime: {
      onMessage: { addListener(fn) { documentListener = fn; } },
      sendMessage(msg, cb) {
        if (msg.type !== 'asr') return request(msg, doc);
        assert.equal(Buffer.from(msg.b64, 'base64').subarray(0, 4).toString(), 'RIFF');
        const result = new Promise((resolve) => pending.push((text) => resolve({ ok: true, text })));
        return cb ? result.then(cb) : result;
      },
    } },
    navigator: { mediaDevices: { async getUserMedia() {
      const track = { stop() { this.stopped = true; }, addEventListener(event, fn) { this[event] = fn; } };
      tracks.push(track);
      return { getTracks: () => [track] };
    } } },
    AudioContext: class {
      state = 'running';
      createMediaStreamSource() { return audioNode(); }
      createScriptProcessor() { return processor = audioNode(); }
      async close() { this.state = 'closed'; }
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['shared/audio.js', 'offscreen/offscreen.js']) vm.runInContext(read(file), sandbox);
  return {
    sent, pending, tracks, request,
    start: (tabId) => request({ type: 'tab-audio-start', tabId }),
    state: (id) => request({ type: 'tab-audio-state' }, { tab: { id } }),
    stop: (id) => request({ type: 'tab-audio-stop' }, { tab: { id } }),
    speak() {
      for (let i = 0; i < 8; i++) {
        const samples = new Float32Array(4096).fill(i < 5 ? 0.15 : 0);
        processor.onaudioprocess({ inputBuffer: { getChannelData: () => samples } });
      }
    },
  };
}

test('离屏页只有 runtime，识别结果由后台交给采集标签的顶层页面一次', async () => {
  const h = setup();
  assert.equal((await h.start(42)).ok, true);
  h.speak();
  h.pending[0]('Hello there');
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].id, 42);
  assert.equal(h.sent[0].opts.frameId, 0);
  assert.equal(h.sent[0].msg.type, 'dxt-speech-text');
  assert.equal(h.sent[0].msg.text, 'Hello there');
});

test('旧片段晚于新片段识别完成时不倒播', async () => {
  const h = setup();
  await h.start(11);
  h.speak(); h.speak();
  h.pending[1]('newer');
  await tick();
  h.pending[0]('older');
  await tick();
  assert.deepEqual(h.sent.map((s) => s.msg.text), ['newer']);
});

test('重启后旧回包不得串台或释放新一轮正在使用的并发名额', async () => {
  const h = setup();
  await h.start(11);
  h.speak();
  await h.start(12);
  assert.equal(h.tracks[0].stopped, true);
  h.speak(); h.speak();
  h.pending[0]('late');
  await tick();
  h.speak();
  assert.equal(h.pending.length, 3);
  assert.equal(h.sent.length, 0);
  h.pending[2]('current');
  await tick();
  assert.equal(h.sent[0].id, 12);
});

test('其他标签不会误认自己在采集，也不能停止当前采集', async () => {
  const h = setup();
  await h.start(42);
  assert.equal((await h.state(42)).active, true);
  assert.equal((await h.state(99)).active, false);
  await h.stop(99);
  assert.equal((await h.state(42)).active, true);
  await h.stop(42);
  assert.equal(h.tracks[0].stopped, true);
  assert.equal((await h.state(42)).active, false);
});

test('浏览器结束媒体轨道后释放采集状态', async () => {
  const h = setup();
  await h.start(42);
  h.tracks[0].ended?.();
  await tick();
  assert.equal((await h.state(42)).active, false);
});

test('普通页面消息不会被当成离屏页识别结果转发', async () => {
  const h = setup();
  await h.start(42);
  await h.request({ type: 'dxt-speech-text', text: 'test', tabId: 42 }, { tab: { id: 9 } });
  assert.equal(h.sent.length, 0);
});

// 单独驱动页面采集开关，检验等待后台/权限时发生的状态变化。
function pageCapture() {
  const source = read('content/content.js');
  const start = source.indexOf('  let speechMode ='), end = source.indexOf('  /* ---------------- Fluxer 论坛', start);
  assert(start > 0 && end > start);
  const requests = [];
  let mediaLookups = 0;
  const ctx = vm.createContext({
    alive: true, IN_FRAME: false, settings: { speechEnabled: true },
    subtitleSource: '', window: { DXT_AUDIO: {} }, originPermState: true,
    refreshOriginPerm: async () => {}, toast() {},
    setTimeout, clearTimeout,
    document: { querySelectorAll() { mediaLookups++; return []; } },
    chrome: { runtime: { sendMessage(msg, cb) {
      if (cb) { requests.push({ msg, resolve: cb }); return; }
      return new Promise((resolve) => requests.push({ msg, resolve }));
    } } },
  });
  vm.runInContext(source.slice(start, end), ctx);
  return { ctx, requests, mediaLookups: () => mediaLookups, mode: () => vm.runInContext('speechMode', ctx) };
}

test('其他标签采集期间及 YouTube 子框架都不会另启音轨', async () => {
  const h = pageCapture();
  const p = h.ctx.syncSpeechCapture();
  h.requests[0].resolve({ ok: true, active: false, elsewhere: true });
  await p;
  assert.equal(h.mediaLookups(), 0);
  h.ctx.IN_FRAME = true;
  await h.ctx.syncSpeechCapture();
  assert.equal(h.requests.length, 1);
  assert.equal(h.mode(), '');
});

test('等待后台状态时关闭开关，迟到的 active 不会重新开启采集', async () => {
  const h = pageCapture();
  const p = h.ctx.syncSpeechCapture();
  h.ctx.settings.speechEnabled = false;
  await h.ctx.stopSpeech();
  h.requests[0].resolve({ ok: true, active: true });
  await p;
  assert.equal(h.mode(), '');
  assert.equal(h.mediaLookups(), 0);
});

test('标签页采集尚未启动完就关掉开关，仍通知后台停止，且不接收迟到的成功', async () => {
  const h = pageCapture();
  const p = h.ctx.startTabSpeech();
  h.ctx.settings.speechEnabled = false;
  await h.ctx.stopSpeech();
  h.requests[0].resolve({ ok: true });
  assert.equal((await p).ok, false);
  assert.deepEqual(h.requests.map(({ msg }) => msg.type), ['tab-audio-start', 'tab-audio-stop']);
  assert.equal(h.mode(), '');
});

test('从页面音轨切到标签页音频只解绑采集节点，不破坏扬声器', () => {
  const h = pageCapture();
  const removed = [];
  h.ctx.node = { disconnect() {} };
  h.ctx.src = { disconnect(node) { removed.push(node); } };
  vm.runInContext("speechMode = 'element'; speechNode = node; speechSrc = src;", h.ctx);
  h.ctx.adoptTabSpeech();
  h.ctx.adoptTabSpeech();
  assert.deepEqual(removed, [h.ctx.node]);
  assert.equal(h.mode(), 'tab');
});
