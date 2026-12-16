'use strict';

// 用虚拟时钟观察真实调度代码。无网络、无 sleep，回包顺序完全可控。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../content/content.js'), 'utf8');
const section = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start + 1);
  assert(start >= 0 && end > start, a);
  return source.slice(start, end);
};
const settle = () => new Promise(resolve => setImmediate(resolve));
function harness() {
  let now = 0, id = 0;
  const tasks = new Map(), calls = [], singles = [], results = new Map();
  const ctx = vm.createContext({
    settings: { target: 'zh', provider: 'llm' }, generation: 0, alive: true,
    cache: new Map(), inflight: new Map(), Date: { now: () => now },
    setTimeout(fn, delay) { tasks.set(++id, { fn, time: now + delay }); return id; },
    clearTimeout(key) { tasks.delete(key); },
    requestBatchViaBackground(texts) {
      return new Promise(resolve => calls.push({ now, texts, resolve }));
    },
    requestViaBackground(text) {
      return new Promise(resolve => singles.push({ text, resolve }));
    },
  });
  vm.runInContext(section('  const QUEUE_HI =', '  function requestBatchViaBackground(') +
    '\nthis.enqueue = job => { (job.priority ? QUEUE_HI : QUEUE_LO).push(job); pump(); };', ctx);
  const add = (n, length = 5, priority = true) => {
    for (let i = 0; i < n; ++i) {
      const text = String(++id).padEnd(length, 'x');
      ctx.enqueue({ text, priority, queuedAt: now, resolve: r => results.set(text, r) });
    }
  };
  const advance = async ms => {
    const end = now + ms;
    while (tasks.size) {
      const [k,t] = [...tasks].sort((a,b) => a[1].time - b[1].time)[0];
      if (t.time > end) break;
      now = t.time;
      tasks.delete(k);
      t.fn();
      await settle();
    }
    now = end;
  };
  const ack = async (i, retry = 0) => {
    const call = calls[i];
    call.resolve({ ok: true, results: call.texts.map((text, k) =>
      k < retry ? { ok: false, retrySingle: true } : { ok: true, text }) });
    await settle();
  };
  return { add, advance, ack, calls, singles, results, tasks, ctx };
}

test('满批立即发出，两个并发槽同时工作，积压时没有轮询', async () => {
  const h = harness();
  h.add(60);
  await h.advance(0);
  assert.deepEqual(h.calls.map(c => c.texts.length), [20,20]);
  await h.advance(250);
  assert.equal(h.tasks.size, 0);
  assert.equal(h.calls.length, 2);
  await h.ack(1);
  await h.advance(0);
  assert.equal(h.calls[2].now, 250);
  await h.ack(2); await h.ack(0);
  assert.equal(h.results.size, 60);
});

test('不足一批只等首条的窗口，可见消息优先', async () => {
  const h = harness();
  h.add(2, 5, false);
  await h.advance(80);
  h.add(1, 12);
  await h.advance(9);
  assert.equal(h.calls.length, 0);
  await h.advance(1);
  assert.equal(h.calls[0].texts[0].length, 12);
  await h.ack(0);
  assert.equal(h.results.size, 3);
});

test('长消息分批不超过后台两万字符限制', async () => {
  const h = harness();
  h.add(4, 8000);
  await h.advance(90);
  assert.deepEqual(h.calls.map(c => c.texts.join('').length), [16000,16000]);
});

test('失败项回退不会阻塞同批成功项，切换设置后不再补发旧任务', async () => {
  const h = harness();
  h.add(6);
  await h.advance(90);
  await h.ack(0, 4);
  assert.equal(h.results.size, 2);
  assert.equal(h.singles.length, 2);
  h.ctx.generation++;
  h.ctx.drainQueue('changed');
  for (const s of h.singles) s.resolve({ ok: true, text: 'old' });
  await settle();
  assert.equal(h.singles.length, 2);
  assert.equal(h.results.size, 6);
});

test('调试逐条模式严格限制四路并发', async () => {
  const h = harness();
  vm.runInContext('noBatch=true', h.ctx);
  h.add(20);
  await h.advance(100);
  assert.equal(h.singles.length, 4);
  h.singles[0].resolve({ ok: true, text: 'done' });
  await settle(); await h.advance(0);
  assert.equal(h.singles.length, 5);
});

test('短批补满后提前触发，原有计时器不重复发送', async () => {
  const h = harness();
  h.add(19); await h.advance(50);
  h.add(1); await h.advance(0);
  assert.equal(h.calls[0].now, 50);
  await h.ack(0); await h.advance(100);
  assert.equal(h.calls.length, 1);
  assert.equal(h.tasks.size, 0);
});

test('批量超时不自动放大为二十次重发', async () => {
  const h = harness();
  h.add(20); await h.advance(0);
  h.calls[0].resolve({ ok: false, retrySingle: false, error: '批量翻译超时' });
  await settle();
  assert.equal(h.results.size, 20);
  assert.equal(h.singles.length, 0);
});

test('100 条短消息，模拟每批 400ms，五次请求在 1200ms 完成', async () => {
  const h = harness();
  h.add(100); await h.advance(0);
  for (let i = 0; i < 5; i += 2) {
    await h.advance(400);
    await h.ack(i);
    if (i + 1 < 5) await h.ack(i + 1);
    await h.advance(0);
  }
  assert.equal(h.results.size, 100);
  assert.deepEqual(h.calls.map(c => c.now), [0,0,400,400,800]);
});

test('内置翻译无响应时释放并发槽，固定内置模式不发送到网络', async () => {
  const h = harness();
  h.ctx.settings.provider = 'builtin';
  let attempts = 0;
  h.ctx.tryBuiltinOnly = () => { attempts++; return new Promise(() => {}); };
  h.add(40); await h.advance(20000);
  assert.equal(attempts, 2);
  assert.equal(h.results.size, 40);
  assert.equal(h.calls.length + h.singles.length, 0);
  assert.equal(vm.runInContext('batchInflight', h.ctx), 0);
  h.ctx.tryBuiltinOnly = async () => ({ ok: true, text: '恢复' });
  h.add(1); await h.advance(90);
  assert.equal(h.results.size, 41);
  assert.equal(h.tasks.size, 0);
});
