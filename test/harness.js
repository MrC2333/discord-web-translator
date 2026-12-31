/* Mock chrome.* API for content-script testing on a plain page.
 * 用一组固定映射模拟翻译结果，避免测试依赖外网。
 */
(() => {
  'use strict';

  const MAP = [
    // —— 展示页截图用的真实译文 ——
    ['yeah same here', '我这边也一样', 'en'],
    ['same', '一样', 'en'],
    // 频道名（应该被翻译）
    ['General Voice', '语音一般', 'en'],
    ['general', '综合', 'en'],
    ['community-help', '社区帮助', 'en'],
    // 语音频道参与者（绝对不该被翻译；一旦泄漏就能在断言里发现）
    ['Aqi', '阿奇', 'en'],
    ['2080_Ti_11700K_32GB_DDR4', '二零八零钛', 'en'],
    ['Hey everyone, welcome back to the stream', '大家好，欢迎回到直播间', 'en'],
    ['Hey everyone, welcome back to the stream. Today we are going to build a new base',
     '大家好，欢迎回到直播间。今天我们打算建一个新基地', 'en'],
    ['nah , fluxer has it in the settings', '不，Fluxer 在设置里有这个选项', 'en'],
    ['The fps in this channel may be 20', '这个频道的帧率可能只有 20', 'en'],
    ['Some Guy Named Bob', '某个叫鲍勃的人', 'en'],
    ['Ultimate Edition Unlocker and Patcher', '终极版解锁与补丁工具', 'en'],
    ['Works with release builds. Working on making it build-agnostic but the compiler is giving me a hard time about entitlement checks',
     '可以在正式版上运行。正在想办法做成不挑构建的，但编译器一直卡在权限校验这块', 'en'],
    ['Custom car mods (work in progress)', '自制车辆模组（开发中）', 'en'],
    ['Trying to port cars from the previous game through RPF conversion. It is looking good but still a work in progress',
     '正在尝试通过 RPF 转换把上一代的车辆搬过来。效果不错，但还在做', 'en'],
    ['PS5 game save to PC port', 'PS5 存档移植到 PC', 'en'],
    ['Follow the instructions and export location is the game save folder. Transferred the save to PC in about fifteen minutes',
     '照着说明做，导出位置就是游戏的存档文件夹。大约十五分钟就把存档转到 PC 上了', 'en'],
    ['DLSS booster and mod menu', 'DLSS 增强与模组菜单', 'en'],
    ['Been working on a larp booster that also provides frame generation and a complete mod menu under the hood',
     '一直在做一个 larp 增强工具，顺带提供帧生成和完整的模组菜单', 'en'],
    ['mitoosis', '线粒体', 'es'],
    ['Se reproducen por mitoosis', '它们靠线粒体繁殖', 'es'],
    ['Lo que tendrian que hacer es darle alguna utilidad real a los caballos', '他们该做的是给马一些真正的用途', 'es'],
    ['No way', '不会吧', 'en'],
    ['this is crazy', '这也太离谱了', 'en'],
    ['Which city is it? Is it Shanghai?', '这是哪个城市？是上海吗？', 'en'],
    ['so cool hearing you speak mandarin', '听你说普通话好酷', 'en'],

    [
      'Hey everyone, the new season starts next week. Are you ready for the update?',
      '大家好，新赛季下周就开始了。你们准备好迎接更新了吗？',
      'en',
    ],
    [
      'こんにちは！新しいシーズンをとても楽しみにしています。',
      '你好！我非常期待新赛季。',
      'ja',
    ],
    [
      'Привет всем! Я из России, рад познакомиться с вами.',
      '大家好！我来自俄罗斯，很高兴认识你们。',
      'ru',
    ],
    [
      'Good morning! Can anyone help me with the quest on the second island?',
      '早上好！有人能帮我做第二个岛上的任务吗？',
      'en',
    ],
    [
      'EDIT: the season was delayed to next month, sorry everyone.',
      '编辑：赛季推迟到下个月了，抱歉各位。',
      'en',
    ],
    [
      '<@123456789> the /join command is broken for me, can someone check the logs?',
      '@123456789 对我来说 /join 命令坏了，有人能看一下日志吗？',
      'en',
    ],
    [
      'Also, the patch notes are here: https://example.com/patch — check them out!',
      '另外，补丁说明在这里：https://example.com/patch —— 看看吧！',
      'en',
    ],
    ['ok', '好的', 'en'],
    ['Good', '好', 'en'],
    ['Hello everyone, are you ready for the update?', '大家好，准备好迎接更新了吗？', 'en'],
    ['こんにちは！今日はいい天気ですね。', '你好！今天天气真好。', 'ja'],
    ['Photo caption: the new map looks great', '图片说明：新地图看起来很棒', 'en'],
    ['Keep in mind this guy is a scam', '记住这家伙是个骗子', 'en'],
    ['This message has reactions and must still be translated.', '这条消息有反应，但仍然应该被翻译。', 'en'],
    ['你好，世界', 'Hello, world', 'zh'],
    ['linux user??', 'Linux 用户？？', 'en'],
    ['Stream will be automated by Claude until one of us wakes up', '直播将由 Claude 自动进行，直到我们中有人醒来', 'en'],
    ['Stream is back up', '直播已恢复', 'en'],
    [
      'New patch notes are live The update brings a new map and balance changes. Read more on the website.',
      '新补丁说明已上线。本次更新带来一张新地图和平衡性调整，更多内容请见官网。',
      'en',
    ],
    ['Спасибо всем за игру!', '谢谢大家陪我玩！', 'ru'],
    ['Привет! Как дела?', '你好！最近怎么样？', 'ru'],
    [
      'Yes! I already bought the pass, see you there.',
      '是的！我已经买了通行证，到时候见。',
      'en',
    ],
    [
      'the new season starts next week',
      '新赛季下周开始',
      'en',
    ],
    [
      '```\nconst answer = 42; // 这段代码不应该被翻译破坏\n```\nPlease review this snippet when you have time.',
      '```\nconst answer = 42; // 这段代码不应该被翻译破坏\n```\n有时间的话请帮忙看看这段代码。',
      'en',
    ],
    [
      '```\nconst answer = 42; // 这段代码不应该被翻译破坏\n```',
      '```\nconst answer = 42; // 这段代码不应该被翻译破坏\n```',
      'en',
    ],
    ['nah , fluxer has it in the settings', '不，Fluxer 在设置里有这个选项', 'en'],
    [
      'The fps in this channel may be 20',
      '这个频道的帧率可能只有 20',
      'en',
    ],
  ];

  function fakeTranslate(text) {
    const hay = String(text || '').replace(/\s+/g, ' ').trim();
    // 长 key 优先，避免短句抢先匹配
    const sorted = [...MAP].sort((a, b) => b[0].length - a[0].length);
    for (const [src, dst, lang] of sorted) {
      if (hay.indexOf(src) !== -1) return { text: dst, lang };
    }
    return { text: '【译文】' + text, lang: 'auto' };
  }

  const store = {};
  const localStore = {};
  const listeners = [];

  const chromeShim = {
    storage: {
      local: {
        get: (key) => {
          if (!key) return Promise.resolve({ ...localStore });
          if (typeof key === 'string') return Promise.resolve({ [key]: localStore[key] });
          return Promise.resolve({ ...key, ...localStore });
        },
        set: (obj) => {
          Object.assign(localStore, obj);
          return Promise.resolve();
        },
      },
      sync: {
        get: (defaults) => Promise.resolve({ ...defaults, ...store }),
        set: (obj) => {
          const changes = {};
          for (const [k, v] of Object.entries(obj)) {
            changes[k] = { oldValue: store[k], newValue: v };
            store[k] = v;
          }
          listeners.forEach((fn) => fn(changes, 'sync'));
          return Promise.resolve();
        },
      },
      onChanged: {
        addListener: (fn) => listeners.push(fn),
      },
    },
    runtime: {
      lastError: null,
      // 模拟 chrome.runtime.getURL：把扩展内路径映射到仓库里的真实文件，
      // 这样悬浮按钮的角色图在 mock 页里也能显示（用于截图与视觉检查）
      getURL: (p) => new URL('../' + p, document.baseURI).href,
      // 模拟 chrome.runtime.getManifest。版本号由 tools/sync-harness-version.cjs
      // 与 manifest.json 保持同步（validate.cjs 会校验两者一致）
      getManifest: () => ({ version: '1.8.5', manifest_version: 3, name: 'mock' }),
      onMessage: {
        addListener: (fn) => {
          chromeShim._onMessage = fn;
        },
      },
      sendMessage: (msg, cb) => {
        if (!cb) return new Promise((resolve) => chromeShim.runtime.sendMessage(msg, resolve));
        setTimeout(() => {
          if (msg && msg.type === 'check-update') {
            cb({
              ok: true,
              latest: '9.9.9',
              current: '1.0.0',
              hasUpdate: true,
              name: 'v9.9.9 — 测试版本',
              notes: '### 新增\n- 支持新的聊天站点\n- 修复若干翻译问题',
              url: 'https://github.com/x/y/releases/tag/v9.9.9',
              download: 'https://example.com/a.zip',
            });
            return;
          }
          // 语音识别：固定返回一句，方便验证「音频 → 识别 → 翻译 → 字幕条」这条链路
          if (msg && msg.type === 'asr') {
            if (!msg.b64) {
              cb({ ok: false, error: 'no audio' });
              return;
            }
            cb({ ok: true, text: 'Hey everyone, welcome back to the stream' });
            return;
          }
          if (msg?.type === 'translate-batch') {
            translateCalls++;
            cb({ ok: true, results: msg.texts.map((text) => text.includes('TRIGGER_FAIL')
              ? { ok: false, error: 'mock failure' }
              : { ok: true, ...fakeTranslate(text), provider: 'mock' }) });
            return;
          }
          if (!msg || msg.type !== 'translate') {
            cb({ ok: false, error: 'unsupported' });
            return;
          }
          translateCalls++;
          if (msg.text.includes('TRIGGER_FAIL')) {
            cb({ ok: false, error: 'mock failure' });
            return;
          }
          const r = fakeTranslate(msg.text);
          cb({ ok: true, text: r.text, lang: r.lang, provider: 'mock' });
        }, 40);
      },
    },
    tabs: {
      sendMessage: () => Promise.resolve({ ok: false }),
    },
  };

  // 覆盖页面自带的 window.chrome（普通页面里 chrome 对象是可配置的）
  try {
    Object.defineProperty(window, 'chrome', { value: chromeShim, configurable: true, writable: true });
  } catch {
    window.chrome = chromeShim;
  }

  // 统计真正发出去的翻译请求数：用来验证「滚动字幕不会每变一个字就翻一次」
  let translateCalls = 0;

  window.__DXT_MOCK__ = {
    fakeTranslate,
    store,
    translateCalls: () => translateCalls,
    resetCalls: () => {
      translateCalls = 0;
    },
  };
})();
