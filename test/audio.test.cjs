/* shared/audio.js 的单元测试：WAV 编码、音量、按静音切句
 *
 * 语音识别那条链路依赖真实音轨，浏览器里不好造；
 * 但「PCM → WAV」「按静音切句」是纯计算，可以在这里测透。
 */
'use strict';

const assert = require('node:assert');
const path = require('node:path');

const A = require(path.join(__dirname, '..', 'shared', 'audio.js'));

let passed = 0;
const ok = (name) => {
  passed++;
  console.log('✓ ' + name);
};

/* 1. WAV 头与长度 */
{
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const wav = A.encodeWav(samples, 16000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (off, n) => String.fromCharCode(...wav.slice(off, off + n));

  assert.strictEqual(tag(0, 4), 'RIFF', 'RIFF 头');
  assert.strictEqual(tag(8, 4), 'WAVE', 'WAVE 头');
  assert.strictEqual(tag(12, 4), 'fmt ', 'fmt 块');
  assert.strictEqual(tag(36, 4), 'data', 'data 块');
  assert.strictEqual(view.getUint32(24, true), 16000, '采样率');
  assert.strictEqual(view.getUint16(22, true), 1, '单声道');
  assert.strictEqual(view.getUint16(34, true), 16, '16bit');
  assert.strictEqual(view.getUint32(40, true), samples.length * 2, 'data 长度');
  assert.strictEqual(wav.length, 44 + samples.length * 2, '总长度');
  ok('WAV 头字段与长度');
}

/* 2. 采样值范围与符号 */
{
  const wav = A.encodeWav(new Float32Array([0, 0.5, -0.5, 1, -1]), 16000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.strictEqual(view.getInt16(44, true), 0, '0 → 0');
  assert.ok(view.getInt16(46, true) > 16000, '0.5 → 正数');
  assert.ok(view.getInt16(48, true) < -16000, '-0.5 → 负数');
  assert.strictEqual(view.getInt16(50, true), 32767, '1 → 32767（削顶）');
  assert.strictEqual(view.getInt16(52, true), -32768, '-1 → -32768（削顶）');
  ok('采样值量化与削顶');
}

/* 3. 越界输入不崩 */
{
  const wav = A.encodeWav(new Float32Array([5, -5, NaN]), 16000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.strictEqual(view.getInt16(44, true), 32767, '超范围被夹住');
  assert.strictEqual(view.getInt16(48, true), 0, 'NaN 变 0');
  ok('越界 / NaN 输入安全');
}

/* 4. RMS */
{
  assert.strictEqual(A.rmsOf(new Float32Array([0, 0, 0, 0])), 0, '全静音 RMS=0');
  assert.strictEqual(A.rmsOf(new Float32Array([1, -1, 1, -1])), 1, '满幅 RMS=1');
  assert.ok(Math.abs(A.rmsOf(new Float32Array([0.5, -0.5])) - 0.5) < 1e-6, '0.5 幅值 RMS=0.5');
  assert.strictEqual(A.rmsOf(new Float32Array(0)), 0, '空数组安全');
  ok('RMS 计算');
}

/* 5. base64 */
{
  const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
  const b64 = A.toBase64(bytes);
  assert.strictEqual(b64, Buffer.from(bytes).toString('base64'), 'base64 与 Node 一致');
  ok('base64 编码');
}

/* 6. 拼段 */
{
  const out = A.concatFloat32([new Float32Array([1, 2]), new Float32Array([3]), new Float32Array([4, 5])]);
  assert.deepStrictEqual(Array.from(out), [1, 2, 3, 4, 5], '按顺序拼接');
  ok('PCM 拼接');
}

/* 7. 按静音切句 */
{
  const seg = A.createSegmenter({ silenceRms: 0.01, silenceMs: 700, maxMs: 9000, minMs: 1200 });
  const frame = new Float32Array(1600); // 100ms @16k
  let out = null;
  let at = -1;
  for (let i = 0; i < 40; i++) {
    const loud = i < 15; // 1.5 秒有声
    out = seg.push(frame, loud ? 0.5 : 0.001, 100);
    if (out) {
      at = i;
      break;
    }
  }
  assert.ok(out, '应当切出一句');
  assert.strictEqual(at, 21, '静音满 700ms 时切（15 有声 + 7 静音）');
  assert.strictEqual(out.length, 22 * 1600, '包含静音尾巴，便于识别');
  ok('静音切句');
}

/* 8. 太短的不发 */
{
  const seg = A.createSegmenter({ silenceRms: 0.01, silenceMs: 700, maxMs: 9000, minMs: 1200 });
  const frame = new Float32Array(1600);
  let out = null;
  for (let i = 0; i < 20; i++) {
    out = seg.push(frame, i < 5 ? 0.5 : 0.001, 100); // 只有 500ms 有声
    if (out) break;
  }
  assert.strictEqual(out, null, '不足 minMs 不应出句');
  assert.strictEqual(seg.pending, false, '丢弃后状态复位');
  ok('过短片段丢弃');
}

/* 9. 一直说话时按上限强制切 */
{
  const seg = A.createSegmenter({ silenceRms: 0.01, silenceMs: 700, maxMs: 3000, minMs: 1200 });
  const frame = new Float32Array(1600);
  let out = null;
  let at = -1;
  for (let i = 0; i < 60; i++) {
    out = seg.push(frame, 0.5, 100);
    if (out) {
      at = i;
      break;
    }
  }
  assert.ok(out, '到上限应强制切出');
  assert.strictEqual(out.length, 30 * 1600, '切在 maxMs=3000');
  assert.strictEqual(at, 29, '第 30 帧切出');
  ok('超长强制切句');
}

/* 10. flush 吐出尾巴 */
{
  const seg = A.createSegmenter({ silenceRms: 0.01, silenceMs: 700, maxMs: 9000, minMs: 1200 });
  const frame = new Float32Array(1600);
  for (let i = 0; i < 15; i++) seg.push(frame, 0.5, 100); // 只说话，没等到静音
  const rest = seg.flush();
  assert.ok(rest, 'flush 应吐出剩余');
  assert.strictEqual(rest.length, 15 * 1600);
  assert.strictEqual(seg.pending, false, 'flush 后复位');
  ok('flush 吐出尾巴');
}

/* 11. 全程静音不出句 */
{
  const seg = A.createSegmenter({ silenceRms: 0.01, silenceMs: 700, maxMs: 9000, minMs: 1200 });
  const frame = new Float32Array(1600);
  let out = null;
  for (let i = 0; i < 100; i++) {
    out = seg.push(frame, 0.0001, 100);
    if (out) break;
  }
  assert.strictEqual(out, null, '静音不应出句');
  assert.strictEqual(seg.flush(), null, 'flush 也不应出句');
  ok('全程静音不出句');
}

// 每次停顿都短于 silenceMs，片段仍须在累计时长达到 maxMs 时切开。
{
  const seg = A.createSegmenter({ silenceMs: 700, maxMs: 3000, minMs: 1200 });
  const frame = new Float32Array(1600);
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 30; i++) {
      const out = seg.push(frame, i % 2 === 0 ? 0.5 : 0, 100);
      if (i < 29) assert.strictEqual(out, null);
      else assert.strictEqual(out?.length, 30 * frame.length);
    }
  }
  ok('短停顿计入片段总时长，切句后计时复位');
}

console.log(`\n全部通过：${passed} 项`);
