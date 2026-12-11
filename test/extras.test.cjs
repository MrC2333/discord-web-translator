/* shared/extras.js 的单测：术语表 / 规则 / 界面语言
 *
 * 这三块都是「会悄悄出错」的纯逻辑，先在这里钉住行为，再接到页面里。
 *
 * 用法：node test/extras.test.cjs
 */
'use strict';

const assert = require('node:assert');
const path = require('node:path');

const X = require(path.join(__dirname, '..', 'shared', 'extras.js'));

let passed = 0;
const ok = (name) => {
  passed++;
  console.log('✓ ' + name);
};

/* ---------------- 术语表 ---------------- */

// 解析
{
  const terms = X.parseTerms(
    ['# 注释行', 'Zelda = 塞尔达', 'AI\t人工智能', '', '坏行没有分隔符', 'Link=林克'].join('\n')
  );
  assert.deepStrictEqual(
    terms.map((t) => t.from),
    ['Zelda', 'Link', 'AI'],
    '应忽略注释与坏行，并按长度降序'
  );
  assert.strictEqual(terms[0].to, '塞尔达');
  ok('解析术语表（忽略注释/坏行，长词优先）');
}

// 保护 + 还原
{
  const terms = X.parseTerms('Zelda=塞尔达\nAI=人工智能');
  const p = X.protectTerms('I played Zelda with AI today', terms);
  assert.ok(p.text.includes('⟦T1⟧') || p.text.includes('⟦T2⟧'), '应产生占位符');
  assert.ok(!/Zelda/.test(p.text), 'Zelda 应被替换');
  assert.strictEqual(p.tokens.length, 2);

  // 还原：正常形态
  const r = X.restoreTerms('我今天用⟦T1⟧玩了⟦T2⟧', p.tokens);
  assert.ok(r.includes('塞尔达'), '应还原成指定译名：' + r);

  // 还原：被翻译服务改成别的括号
  const messy = X.restoreTerms('我今天用 [T1] 玩了 【T2】', p.tokens);
  assert.ok(messy.includes('塞尔达') && messy.includes('人工智能'), '宽容还原失败：' + messy);

  // 还原：数字丢了 T
  const noT = X.restoreTerms('用 (1) 和 (2)', p.tokens);
  assert.ok(noT.includes('塞尔达') && noT.includes('人工智能'), '无 T 前缀还原失败：' + noT);
  ok('术语占位符保护与宽容还原');
}

// 词边界：短词不该误伤
{
  const terms = X.parseTerms('AI=人工智能');
  const p1 = X.protectTerms('train the model', terms);
  assert.strictEqual(p1.tokens.length, 0, 'train 里的 ai 不该被当成术语');

  const p2 = X.protectTerms('AI is here', terms);
  assert.strictEqual(p2.tokens.length, 1, '独立的 AI 应该命中');

  const p3 = X.protectTerms('AI-powered tools', terms);
  assert.strictEqual(p3.tokens.length, 1, '连字符结尾仍应命中');
  ok('拉丁术语有词边界（不误伤 train）');
}

// 中文术语不需要词边界
{
  const terms = X.parseTerms('原神=Genshin');
  const p = X.protectTerms('我在玩原神', terms);
  assert.strictEqual(p.tokens.length, 1);
  assert.strictEqual(X.restoreTerms(p.text, p.tokens).includes('Genshin'), true);
  ok('中文术语无词边界也能命中');
}

// 没配术语时原样返回
{
  const p = X.protectTerms('hello', []);
  assert.strictEqual(p.text, 'hello');
  assert.strictEqual(p.tokens.length, 0);
  assert.strictEqual(X.restoreTerms('hello', []), 'hello');
  ok('空术语表是安全的空操作');
}

// 正则元字符不会炸
{
  const terms = X.parseTerms('C++ = C加加\n(abc) = 括号');
  const p = X.protectTerms('I use C++ and (abc)', terms);
  assert.strictEqual(p.tokens.length, 2, '含正则元字符的术语应正常匹配');
  ok('术语含正则元字符不报错');
}

/* ---------------- 规则 ---------------- */

{
  const rules = X.parseRules(
    [
      '# 注释',
      '-刷屏',
      '+公告',
      '-user:SpamBot',
      '-channel:general',
      '+content:重要',
    ].join('\n')
  );
  assert.strictEqual(rules.deny.length, 3);
  assert.strictEqual(rules.allow.length, 2);
  ok('解析规则（符号 / 范围 / 注释）');
}

{
  const rules = X.parseRules('-刷屏\n-user:spambot\n-channel:general\n+公告');
  const D = (ctx) => X.ruleDecision(ctx, rules);

  assert.strictEqual(D({ text: '这里有刷屏内容' }), 'deny', '内容命中 -刷屏');
  assert.strictEqual(D({ text: '重要公告' }), 'allow', 'allow 优先于 deny');
  assert.strictEqual(D({ text: 'hi', author: 'SpamBot' }), 'deny', '用户名命中');
  assert.strictEqual(D({ text: 'hi', channel: 'General' }), 'deny', '频道命中（不区分大小写）');
  assert.strictEqual(D({ text: 'hello there', author: 'alice', channel: 'random' }), null, '没命中返回 null');
  ok('规则判定（allow 优先，大小写不敏感）');
}

{
  const empty = X.parseRules('');
  assert.strictEqual(X.ruleDecision({ text: 'x' }, empty), null, '空规则不干预');
  assert.strictEqual(X.ruleDecision({ text: 'x' }, null), null, 'null 规则不干预');
  ok('空规则是安全的空操作');
}

/* ---------------- 界面语言 ---------------- */

{
  assert.strictEqual(X.translate('zh', 'panel.title'), '翻译器设置');
  assert.strictEqual(X.translate('en', 'panel.title'), 'Translator settings');
  // 未知语言回退中文
  assert.strictEqual(X.translate('fr', 'panel.title'), '翻译器设置');
  // 未知 key 回退到 fallback / key
  assert.strictEqual(X.translate('en', 'nope.key', 'fallback'), 'fallback');
  assert.strictEqual(X.translate('en', 'nope.key'), 'nope.key');
  ok('界面文案取值与回退');
}

{
  const zh = Object.keys(X.I18N.zh).sort();
  const en = Object.keys(X.I18N.en).sort();
  const missing = zh.filter((k) => !en.includes(k));
  const extra = en.filter((k) => !zh.includes(k));
  assert.deepStrictEqual(missing, [], '英文缺这些 key：' + missing.join(', '));
  assert.deepStrictEqual(extra, [], '英文多了这些 key：' + extra.join(', '));
  ok(`中英文案 key 完全对齐（${zh.length} 条）`);
}

console.log(`\n全部通过：${passed} 项`);
