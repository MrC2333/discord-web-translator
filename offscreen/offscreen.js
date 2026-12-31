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
let session = null; // 每轮采集独立计数，旧的识别回包不能占用或释放新一轮的名额

function log() {
  // offscreen 的 console 在扩展的 Service Worker 检查器里能看到，排查时有用
  try {
    console.log.apply(console, ['[dxt-offscreen]'].concat([].slice.call(arguments)));
  } catch {
    /* ignore */
  }
}

async function stop() {
  session = null;
  try {
    if (node) {
      node.onaudioprocess = null;
      node.disconnect();
    }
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
  const oldCtx = ctx;
  ctx = null;
  stream = null;
  source = null;
  node = null;
  seg = null;
  tabId = 0;
  try {
    if (oldCtx && oldCtx.state !== 'closed') await oldCtx.close();
  } catch {
    /* ignore */
  }
}

async function sendChunk(samples) {
  if (!samples || !samples.length) return;
  const current = session;
  if (!current || current.inflight >= MAX_INFLIGHT) return;
  current.inflight++;
  const seq = ++current.seq;
  const target = tabId;
  try {
    const wav = lib.encodeWav(samples, SAMPLE_RATE);
    const b64 = lib.toBase64(wav);
    const res = await chrome.runtime.sendMessage({ type: 'asr', b64 });
    if (!res || !res.ok || !res.text) return;
    if (current !== session || seq <= current.delivered || !target) return;
    current.delivered = seq;
    // 离屏文档只能使用 runtime。交给后台转发到目标页，避免字幕重复出现在 iframe。
    await chrome.runtime.sendMessage({ type: 'dxt-speech-text', tabId: target, text: res.text });
  } catch (e) {
    log('sendChunk failed', String((e && e.message) || e));
  } finally {
    current.inflight--;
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

    const current = session = { inflight: 0, seq: 0, delivered: 0 };
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (current === session) void stop();
      }, { once: true });
      if (track.readyState === 'ended') throw new Error('标签页音频已结束');
    }
    node.onaudioprocess = (ev) => {
      if (current !== session) return;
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
    if (msg.tabId && tabId && msg.tabId !== tabId) {
      respond({ ok: true, skipped: true });
      return;
    }
    stop().then(() => respond({ ok: true }));
    return true;
  }
  if (msg.type === 'offscreen-tab-audio-state') {
    respond({ ok: true, active: !!session, tabId });
    return true;
  }
});
