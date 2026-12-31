/* 音频工具：把 Float32 PCM 编成 WAV、算音量、按静音切句。
 *
 * 放在 shared/ 里是为了能直接在 Node 里单测——语音识别那条链路
 * 依赖真实音轨，浏览器里不好造，但这段纯计算可以测透。
 */
(function (root) {
  'use strict';

  /** 一段 Float32 PCM 的均方根音量（0~1） */
  function rmsOf(float32) {
    if (!float32 || !float32.length) return 0;
    let sum = 0;
    for (let i = 0; i < float32.length; i++) {
      const v = float32[i];
      sum += v * v;
    }
    return Math.sqrt(sum / float32.length);
  }

  /** Float32 PCM（-1~1）→ 16bit 单声道 WAV */
  function encodeWav(float32, sampleRate) {
    const rate = sampleRate || 16000;
    const len = float32.length;
    const buf = new ArrayBuffer(44 + len * 2);
    const view = new DataView(buf);
    const str = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    str(0, 'RIFF');
    view.setUint32(4, 36 + len * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    view.setUint32(16, 16, true); // fmt 块长度
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // 单声道
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true); // 字节率
    view.setUint16(32, 2, true); // 块对齐
    view.setUint16(34, 16, true); // 位深
    str(36, 'data');
    view.setUint32(40, len * 2, true);
    let off = 44;
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
    return new Uint8Array(buf);
  }

  /** Uint8Array → base64（分块拼，避免大数组一次展开爆栈） */
  function toBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
  }

  /** 把若干段 Float32 拼成一段 */
  function concatFloat32(list) {
    let total = 0;
    for (const a of list) total += a.length;
    const out = new Float32Array(total);
    let off = 0;
    for (const a of list) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }

  /**
   * 按静音切句：喂进来的是一帧一帧的 PCM，攒够一句就吐出来。
   * 返回一个函数，调用时传入 { samples, rms }，需要出句时返回该句的 Float32。
   */
  function createSegmenter(opts) {
    const o = opts || {};
    const silenceRms = o.silenceRms == null ? 0.012 : o.silenceRms;
    const silenceMs = o.silenceMs == null ? 700 : o.silenceMs;
    const maxMs = o.maxMs == null ? 9000 : o.maxMs;
    const minMs = o.minMs == null ? 1200 : o.minMs;
    const frameMs = o.frameMs || 0; // 由调用方给，用于换算时长

    let frames = [];
    let elapsed = 0; // 包括句中短停顿，不能只算最后一次连续静音
    let voiced = 0; // 已攒的有声音长度（ms）
    let silence = 0; // 连续静音长度（ms）
    let hasSpeech = false;

    function reset() {
      frames = [];
      elapsed = 0;
      voiced = 0;
      silence = 0;
      hasSpeech = false;
    }

    return {
      /** 推一帧；返回非空表示这一句结束了 */
      push(samples, rms, ms) {
        const dur = ms || frameMs || 0;
        const loud = rms >= silenceRms;
        if (loud) {
          hasSpeech = true;
          silence = 0;
          frames.push(samples);
          voiced += dur;
        } else if (hasSpeech) {
          frames.push(samples);
          silence += dur;
        }
        if (hasSpeech) elapsed += dur;
        // 说完一句：静音够长
        if (hasSpeech && silence >= silenceMs) {
          const out = voiced >= minMs ? concatFloat32(frames) : null;
          reset();
          return out;
        }
        // 一直说不停：到上限强制切
        if (hasSpeech && elapsed >= maxMs) {
          const out = voiced >= minMs ? concatFloat32(frames) : null;
          reset();
          return out;
        }
        return null;
      },
      /** 中途停掉时把剩下的吐出来 */
      flush() {
        const out = hasSpeech && voiced >= minMs ? concatFloat32(frames) : null;
        reset();
        return out;
      },
      get pending() {
        return hasSpeech;
      },
      reset,
    };
  }

  const api = { rmsOf, encodeWav, toBase64, concatFloat32, createSegmenter };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DXT_AUDIO = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
