/* 设置项的默认值 —— 全项目唯一来源
 *
 * 为什么单独抽出来：内容脚本、设置页、弹窗、后台 Service Worker 四处都要读同一批默认值。
 * 以前各自抄一份，加设置项时必漏（曾经导致「明明开着，面板却显示关了」）。
 * 现在只有这一处定义，四处都引用 DXT_DEFAULTS。
 *
 * 新增设置项的步骤：
 *   1. 在这里加一行
 *   2. 需要界面的话，在对应页面加控件
 * 不需要再改别的地方。
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    // —— 基础 ——
    enabled: true,
    target: 'zh-CN',
    provider: 'auto',
    showFab: true,
    fabSnap: true,
    skipSameLang: true,
    channelTranslate: false,

    // —— 划词 ——
    selectionTranslate: true,
    selectionAuto: false,

    // —— 发送前翻译 ——
    outgoingEnabled: false,
    outgoingTarget: 'en',
    outgoingKeepOriginal: false,

    // —— 主播字幕（读 YouTube 的 CC）——
    subtitleEnabled: false,
    subtitleShowOriginal: true,
    subtitleAutoCC: true,

    // —— 主播语音（抓音轨送语音识别）——
    speechEnabled: false,
    asrBase: 'https://api.openai.com/v1',
    asrKey: '',
    asrModel: 'whisper-1',
    // 语音识别语言提示：留空 = 自动检测。service-worker 早就在读 settings.asrLang
    // 并发给 /audio/transcriptions 的 language 字段，但这里一直没定义过这个键，
    // 界面也没有入口 —— 这个功能等于不存在。
    asrLang: '',

    // —— 译文外观 ——
    transLayout: 'auto', // auto | inline | below
    panelGlass: true,
    transStyle: 'none', // none | underline | marker | quote | blur | highlight
    hoverOriginal: true, // 悬停译文显示原文
    ttsEnabled: false, // 译文旁显示朗读按钮
    favEnabled: true, // 译文旁显示收藏按钮

    // —— 术语表 ——
    termEnabled: false,
    termTable: '', // 每行一条：原文=译名

    // —— 翻译规则 ——
    rulesEnabled: false,
    rulesList: '', // 每行一条：+强制 / -跳过，可写 user: / channel:

    // —— 界面 ——
    uiLang: 'zh', // zh | en

    // —— 大模型预设（选一个自动填 base/model，也可以自己改） ——
    llmPreset: 'deepseek',

    // —— 新增翻译源凭据 ——
    baiduAppId: '',
    baiduKey: '',
    tencentSecretId: '',
    tencentSecretKey: '',
    yandexKey: '',
    yandexFolder: '',
    deeplxUrl: '',
    azureKey: '',
    azureRegion: '',
    cfAccount: '',
    cfToken: '',
    gcloudKey: '',
    geminiKey: '',
    geminiModel: 'gemini-2.0-flash',
    claudeKey: '',
    claudeModel: 'claude-3-5-haiku-latest',

    // —— 网络与接口 ——
    googleUrl: '',
    llmBase: 'https://api.deepseek.com/v1',
    llmKey: '',
    llmModel: 'deepseek-chat',
    hunyuanKey: '',
    hunyuanModel: 'hunyuan-lite',
    deeplKey: '',
    youdaoAppKey: '',
    youdaoAppSecret: '',
    libreUrl: '',
    libreKey: '',
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = { DEFAULTS };
  root.DXT_DEFAULTS = DEFAULTS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
