'use strict';

// 只加载内容脚本中与队列及术语有关的函数，用可控队列模拟相邻消息。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const X = require('../shared/extras.js');
const source = fs.readFileSync(path.join(__dirname, '../content/content.js'), 'utf8');
const queue = [];
const ctx = vm.createContext({
  X, settings: { target: 'zh-CN' }, cache: new Map(), inflight: new Map(),
  QUEUE_HI: queue, QUEUE_LO: queue, pump() {},
  currentTerms: () => X.parseTerms('Zelda=塞尔达\nLink=林克'),
  translateAnywhere: async text => ({ ok: true, text: text.replace('Meet', '见到') }),
});
for (const name of ['cacheKey', 'protectByTerms', 'restoreGuard', 'requestTranslation', 'translateSelection', 'splitForBuiltin']) {
  const start = source.indexOf('  function ' + name + '(');
  assert(start >= 0, name);
  vm.runInContext(source.slice(start, source.indexOf('\n  }', start) + 4), ctx);
}

(async () => {
  const first = ctx.requestTranslation('Hi Zelda');
  const second = ctx.requestTranslation('Hi Link');
  assert.equal(queue.length, 1);
  const job = queue.shift();
  job.resolve({ ok: true, text: job.text.replace('Hi', '你好') });
  assert.equal((await first).text, '你好 塞尔达');
  assert.equal((await second).text, '你好 林克');
  assert.equal((await ctx.requestTranslation('Hi Zelda')).text, '你好 塞尔达');
  assert.equal(queue.length, 0);
  console.log('✓ 并发请求和缓存命中均按各自术语还原');
  assert.equal((await ctx.translateSelection('Meet Zelda and Link')).text, '见到 塞尔达 and 林克');
  console.log('✓ 划词翻译同样保护并还原术语');
  const parts = ctx.splitForBuiltin('abc😊def', 4);
  assert.deepEqual(Array.from(parts), ['abc', '😊de', 'f']);
  console.log('✓ 内置翻译按完整字符分片');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
