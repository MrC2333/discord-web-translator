/* 主播语音采集（offscreen document）
 *
 * 为什么需要这一层：MV3 的 Service Worker 里没有 DOM，拿不到 AudioContext 和 MediaStream。
 * tabCapture 拿到的 streamId 必须在一个有 DOM 的扩展页面里换成真正的音频流，
 * 所以用 offscreen document 承载：取流 → 切句 → WAV → 交给后台识别 → 把文字回传给内容脚本。
 */
'use strict';

const SAMPLE_RATE = 16000;
const FRAME = 4096;
const SILENCE_RMS = 0.012;
const SILENCE_MS = 700;
const MAX_MS = 9000;
const MIN_MS = 1200;
const MAX_INFLIGHT = 2;

const lib = window.DXT_AUDIO;

let ctx = null;
let stream = null;
let source = null;
let node = null;
let seg = null;
let tabId = 0;
let inflight = 0;

function log() {
  // offscreen 的 console 在扩展的 Service Worker 检查器里能看到，排查时有用
  try {
    console.log.apply(console, ['[dxt-offscreen]'].concat([].slice.call(arguments)));
  } catch {
    /* ignore */
  }
}

async function stop() {
  try {
    if (node) node.disconnect();
  } catch {
    /* ignore */
  }
  try {
    if (source) source.disconnect();
  } catch {
    /* ignore */
  }
  try {
    if (stream) stream.getTracks().forEach((t) => t.stop());
  } catch {
    /* ignore */
  }
  try {
    if (ctx && ctx.state !== 'closed') await ctx.close();
  } catch {
    /* ignore */
  }
  ctx = null;
  stream = null;
  source = null;
  node = null;
  seg = null;
  tabId = 0;
  inflight = 0;
}

async function sendChunk(samples) {
  if (!samples || !samples.length) return;
  if (inflight >= MAX_INFLIGHT) return; // 后台还没消化完，丢掉这段
  inflight++;
  const target = tabId;
  try {
    const wav = lib.encodeWav(samples, SAMPLE_RATE);
    const b64 = lib.toBase64(wav);
    const res = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'asr', b64 }, (r) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(r || { ok: false, error: '后台无响应' });
      });
    });
    if (!res || !res.ok || !res.text) return;
    // 把识别出的文字回传给发起采集的那个标签页
    if (target) {
      try {
        chrome.tabs.sendMessage(target, { type: 'dxt-speech-text', text: res.text }, () => {
          // 标签页可能已经关了，吞掉错误即可
          void chrome.runtime.lastError;
        });
      } catch {
        /* ignore */
      }
    }
  } catch (e) {
    log('sendChunk failed', String((e && e.message) || e));
  } finally {
    inflight--;
  }
}

async function start({ streamId, tabId: tid }) {
  await stop();
  if (!lib) return { ok: false, error: '音频模块未加载' };
  if (!streamId) return { ok: false, error: '没有拿到 streamId' };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    });
  } catch (e) {
    return { ok: false, error: '获取标签页音频失败：' + String((e && e.message) || e) };
  }

  try {
    ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    if (ctx.state === 'suspended') await ctx.resume();
    source = ctx.createMediaStreamSource(stream);
    node = ctx.createScriptProcessor(FRAME, 1, 1);
    seg = lib.createSegmenter({
      silenceRms: SILENCE_RMS,
      silenceMs: SILENCE_MS,
      maxMs: MAX_MS,
      minMs: MIN_MS,
    });
    const frameMs = (FRAME / SAMPLE_RATE) * 1000;

    // 关键：抓走音频后标签页自己就听不到了，必须接回扬声器
    source.connect(ctx.destination);
    source.connect(node);
    node.connect(ctx.destination);

    node.onaudioprocess = (ev) => {
      const buf = ev.inputBuffer.getChannelData(0);
      const done = seg.push(new Float32Array(buf), lib.rmsOf(buf), frameMs);
      if (done) sendChunk(done);
    };

    tabId = tid || 0;
    log('capturing tab', tabId);
    return { ok: true };
  } catch (e) {
    await stop();
    return { ok: false, error: '初始化音频图失败：' + String((e && e.message) || e) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'offscreen-tab-audio-start') {
    start(msg).then(respond);
    return true;
  }
  if (msg.type === 'offscreen-tab-audio-stop') {
    stop().then(() => respond({ ok: true }));
    return true;
  }
  if (msg.type === 'offscreen-tab-audio-state') {
    respond({ ok: true, active: !!ctx, tabId });
    return true;
  }
});
