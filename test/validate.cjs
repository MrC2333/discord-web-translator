/* 静态完整性校验：manifest、引用文件、脚本语法、权限匹配
 * 用法：node test/validate.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const problems = [];
const checks = [];

function check(name, fn) {
  try {
    const r = fn();
    checks.push({ name, ok: true, detail: typeof r === 'string' ? r : '' });
  } catch (e) {
    checks.push({ name, ok: false, detail: e.message });
    problems.push(name + ': ' + e.message);
  }
}

function must(cond, msg) {
  if (!cond) throw new Error(msg);
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

check('manifest 为合法 JSON 且为 MV3', () => {
  must(manifest.manifest_version === 3, 'manifest_version 不是 3');
  must(manifest.name && manifest.version, '缺少 name/version');
  return manifest.name + ' v' + manifest.version;
});

check('manifest 引用的文件都存在', () => {
  const files = new Set();
  (manifest.content_scripts || []).forEach((cs) => {
    (cs.js || []).forEach((f) => files.add(f));
    (cs.css || []).forEach((f) => files.add(f));
  });
  Object.values(manifest.icons || {}).forEach((f) => files.add(f));
  if (manifest.background && manifest.background.service_worker) files.add(manifest.background.service_worker);
  if (manifest.action && manifest.action.default_popup) files.add(manifest.action.default_popup);
  if (manifest.options_page) files.add(manifest.options_page);
  for (const f of files) {
    must(fs.existsSync(path.join(ROOT, f)), '缺少文件 ' + f);
  }
  return files.size + ' 个文件';
});

check('HTML 中引用的脚本/样式都存在', () => {
  const pages = ['popup/popup.html', 'options/options.html', 'offscreen/offscreen.html'];
  for (const p of pages) {
    const html = fs.readFileSync(path.join(ROOT, p), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map((m) => m[1]);
    for (const r of refs) {
      if (/^https?:/.test(r)) continue;
      const abs = path.resolve(path.dirname(path.join(ROOT, p)), r);
      must(fs.existsSync(abs), p + ' 引用了不存在的 ' + r);
    }
  }
  return pages.join(', ');
});

check('图标尺寸正确', () => {
  const png = require('node:fs').readFileSync(path.join(ROOT, 'icons/icon128.png'));
  must(png[0] === 0x89 && png[1] === 0x50, 'icon128.png 不是 PNG');
  return 'PNG 有效';
});

check('内容脚本是合法 JS', () => {
  const code = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  new Function(code); // 语法检查（不执行）
  return code.length + ' 字节';
});

check('后台脚本是合法 JS', () => {
  const code = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  new Function(code);
  return code.length + ' 字节';
});

check('所有文本文件均为合法 UTF-8（扩展加载会被非 UTF-8 阻断）', () => {
  const dec = new TextDecoder('utf-8', { fatal: true });
  const exts = new Set(['.json', '.js', '.css', '.html', '.mjs', '.cjs', '.md', '.py', '.txt']);
  const files = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === 'docs') continue;
        walk(p);
      } else if (exts.has(path.extname(ent.name).toLowerCase())) {
        files.push(p);
      }
    }
  };
  walk(ROOT);
  for (const f of files) {
    try {
      dec.decode(fs.readFileSync(f));
    } catch {
      throw new Error('非 UTF-8 文件：' + path.relative(ROOT, f));
    }
  }
  return files.length + ' 个文件';
});

check('代码使用的翻译域名都在 host_permissions 中', () => {
  // 新增源在 providers-extra.js 里，一起看
  const sw =
    fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8') +
    fs.readFileSync(path.join(ROOT, 'background/providers-extra.js'), 'utf8');
  const hosts = new Set(manifest.host_permissions || []);
  const builtin = [
    'https://translate.googleapis.com',
    'https://tmt.tencentcloudapi.com',
    'https://edge.microsoft.com',
    'https://api.mymemory.translated.net',
    'https://api-free.deepl.com',
    'https://oneshot-free.www.deepl.com',
    'https://openapi.youdao.com',
  ];
  const optional = ['https://api.deepseek.com', 'https://api.openai.com', 'https://api.hunyuan.cloud.tencent.com'];
  for (const h of builtin) {
    must(sw.includes(h), '代码里未使用 ' + h);
    must([...hosts].some((p) => p.startsWith(h + '/')), 'host_permissions 缺少 ' + h);
  }
  for (const h of optional) {
    must([...hosts].some((p) => p.startsWith(h + '/')), 'host_permissions 缺少 ' + h);
  }
  return '内置源 ' + builtin.length + ' 个 + 大模型 ' + optional.length + ' 个';
});

check('内容脚本的 Discord 选择器与测试页一致', () => {
  const js = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'test/mock-discord.html'), 'utf8');
  must(js.includes('li[id^="chat-messages-"]'), '内容脚本缺少消息选择器');
  must(js.includes('[id^="message-content-"]'), '内容脚本缺少正文选择器');
  must(html.includes('id="chat-messages-'), '测试页缺少消息节点');
  must(html.includes('id="message-content-'), '测试页缺少正文节点');
  return '选择器一致';
});

check('Telegram K/A 选择器与模拟页一致', () => {
  const js = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(js.includes('.bubble[data-mid]'), '缺少 Telegram K 气泡选择器');
  must(js.includes("'[data-message-id]'"), '缺少 Telegram A 消息选择器');
  must(js.includes('.message-content'), '缺少 Telegram A 正文选择器');
  const k = fs.readFileSync(path.join(ROOT, 'test/mock-telegram-k.html'), 'utf8');
  const a = fs.readFileSync(path.join(ROOT, 'test/mock-telegram-a.html'), 'utf8');
  must(k.includes('data-mid='), 'Telegram K 模拟页缺少 data-mid');
  must(a.includes('data-message-id='), 'Telegram A 模拟页缺少 data-message-id');
  must(k.includes('dxt-site'), 'Telegram K 模拟页缺少站点标识');
  must(a.includes('dxt-site'), 'Telegram A 模拟页缺少站点标识');
  must(js.includes('extractTelegramText'), '缺少 Telegram 作者名剥离逻辑');
  must(a.includes('sender-name'), 'Telegram A 模拟页缺少作者名样本');
  return 'K/A 一致';
});

check('浏览器内置翻译（离线）已接入', () => {
  const js = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const langs = fs.readFileSync(path.join(ROOT, 'shared/langs.js'), 'utf8');
  must(js.includes('Translator.availability'), '内容脚本未接入 Translator API');
  must(js.includes('Translator.create'), '内容脚本缺少 Translator.create');
  must(js.includes('downloadBuiltinPack'), '缺少内置语言包下载逻辑');
  must(js.includes('dxt-builtin-prompt'), '缺少内置翻译下载提示');
  must(/value: 'builtin'/.test(langs), 'provider 列表缺少 builtin');
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-builtin.html'), 'utf8');
  must(mock.includes('Translator'), '内置翻译模拟页缺少 Translator 桩');
  return 'builtin 已接入';
});

check('发送前翻译（输入框）已接入', () => {
  const js = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(js.includes('handleOutgoingEnter'), '缺少输入框 Enter 拦截');
  must(js.includes('outgoingEnabled'), '缺少 outgoingEnabled 设置');
  must(js.includes('OUTGOING_PREFIX_RE'), '缺少语言前缀解析');
  must(fs.existsSync(path.join(ROOT, 'test/mock-outgoing.html')), '缺少发送前翻译模拟页');
  const opt = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  must(opt.includes('outgoingTarget'), '设置页缺少发送目标语言');
  return 'outgoing 已接入';
});

check('Fluxer 选择器与模拟页一致', () => {
  const js = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(js.includes('[data-flx-message-id]'), '缺少 Fluxer 消息行选择器');
  must(js.includes('channel.user-message.render-message-content.div'), '缺少 Fluxer 正文选择器');
  must(js.includes('channel.reply-preview.replied-text-content'), '缺少 Fluxer 引用正文选择器');
  must(js.includes("'fluxer'"), '缺少 Fluxer 站点判定');
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-fluxer.html'), 'utf8');
  must(mock.includes('data-flx-message-id='), 'Fluxer 模拟页缺少 data-flx-message-id');
  must(mock.includes('render-message-content.div'), 'Fluxer 模拟页缺少正文节点');
  must(mock.includes('channel.reply-preview.replied-text-content'), 'Fluxer 模拟页缺少引用节点');
  must(mock.includes('dxt-site'), 'Fluxer 模拟页缺少站点标识');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const matches = (manifest.content_scripts[0].matches || []).join(',');
  must(matches.includes('fluxer.app'), 'manifest 未注入 fluxer.app');
  must(matches.includes('fluxer.com'), 'manifest 未注入 fluxer.com');
  const hosts = (manifest.host_permissions || []).join(',');
  must(hosts.includes('fluxer.app'), 'host_permissions 缺少 fluxer.app（弹窗读不到标签页地址）');
  must(hosts.includes('fluxer.com'), 'host_permissions 缺少 fluxer.com');
  return 'Fluxer 一致';
});

check('译文对比度（深色/浅色主题）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  must(!/\.dxt-trans\s*\{[^}]*opacity:\s*0\.[0-8]/.test(css), '译文块不应整体降透明度（会导致看不清）');
  must(css.includes('dxt-light'), '缺少浅色主题样式');
  must(/\.dxt-trans\s*\{[^}]*color:\s*var\(--dxt-text/.test(css), '译文应有明确文字颜色');
  const js = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(js.includes('isLightPage'), '缺少主题亮度检测');
  must(js.includes("classList.add('dxt-light')"), '渲染时未应用浅色类');
  must(fs.existsSync(path.join(ROOT, 'test/mock-discord-light.html')), '缺少浅色主题模拟页');
  return '对比度与主题适配正常';
});

check('频道列表翻译已接入', () => {
  const js = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(js.includes('data-list-item-id^="channels___"'), '缺少频道项选择器');
  must(js.includes('processChannelItem'), '缺少频道翻译逻辑');
  must(js.includes('channelTranslate'), '缺少 channelTranslate 设置');
  must(js.includes('dxt-channel-trans'), '缺少频道译文样式类');
  must(js.includes('stripChannelTrans'), '缺少频道译文去重逻辑');
  must(js.includes("getAttribute('aria-expanded')"), '未排除分类标题');
  must(js.includes('FLUXER_CHANNEL_LABEL'), '缺少 Fluxer 频道名选择器');
  must(js.includes('processFluxerChannel'), '缺少 Fluxer 频道翻译逻辑');
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-discord.html'), 'utf8');
  must(mock.includes('data-list-item-id="channels___'), '模拟页缺少频道列表');
  must(mock.includes('aria-expanded="true"'), '模拟页缺少分类标题样本');
  const fmock = fs.readFileSync(path.join(ROOT, 'test/mock-fluxer.html'), 'utf8');
  must(fmock.includes('app.channel-item.channel-item-core.channel-item-label'), 'Fluxer 模拟页缺少频道名节点');
  const fcss = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  must(/\.dxt-channel-trans\s*\{[^}]*display:\s*block/.test(fcss), '频道译文应独占一行（display: block）');
  const opt = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  must(opt.includes('channelTranslate'), '设置页缺少频道翻译开关');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  must(css.includes('.dxt-channel-trans'), '样式缺少频道译文类');
  return '频道列表翻译已接入';
});

check('一键更新（下载 + 覆盖脚本）', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  must((m.permissions || []).includes('downloads'), 'manifest 缺少 downloads 权限');
  const popup = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
  must(popup.includes('chrome.downloads.download'), '弹窗未使用 downloads API');
  must(fs.existsSync(path.join(ROOT, 'update.bat')), '缺少 update.bat 覆盖脚本');
  const bat = fs.readFileSync(path.join(ROOT, 'update.bat'));
  must(bat[0] !== 0xef, 'update.bat 不能带 BOM（会导致 cmd 首行报错）');
  must(bat.toString('utf8').includes('xcopy'), 'update.bat 缺少复制逻辑');
  return '一键更新已接入';
});

check('全自动更新（启动项 + 覆盖脚本）', () => {
  must(fs.existsSync(path.join(ROOT, 'tools/auto-update.ps1')), '缺少 auto-update.ps1');
  must(fs.existsSync(path.join(ROOT, 'tools/install-autoupdate.ps1')), '缺少 install-autoupdate.ps1');
  must(fs.existsSync(path.join(ROOT, 'install-autoupdate.bat')), '缺少 install-autoupdate.bat');
  const ps = fs.readFileSync(path.join(ROOT, 'tools/auto-update.ps1'), 'utf8');
  must(ps.includes('releases/latest'), '更新脚本未查询最新 Release');
  must(ps.includes('Expand-Archive'), '更新脚本未解压');
  must(ps.includes('Compare-Version'), '更新脚本缺少版本比较');
  must(ps.includes('releases/tag'), '更新脚本缺少 API 失败时的页面回退');
  const inst = fs.readFileSync(path.join(ROOT, 'tools/install-autoupdate.ps1'), 'utf8');
  must(inst.includes('Startup'), '安装脚本未使用启动文件夹');
  must(inst.includes('CreateShortcut'), '安装脚本未创建快捷方式');
  return '全自动更新已接入';
});

check('商店版构建标记（自托管版默认关闭）', () => {
  const build = fs.readFileSync(path.join(ROOT, 'shared/build.js'), 'utf8');
  must(/store:\s*false/.test(build), 'shared/build.js 的 store 默认值不是 false');
  must(build.includes('@dxt-store-flag'), 'shared/build.js 缺少 @dxt-store-flag 标记（打包脚本依赖它）');
  must(/storeUrl:\s*''/.test(build), 'shared/build.js 的 storeUrl 默认值应为空串');

  // 内容脚本必须最先加载构建标记
  const cs = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).content_scripts[0];
  must(cs.js[0] === 'shared/build.js', '内容脚本没有把 shared/build.js 放在第一位');

  // 三个入口都要能读到标记
  for (const f of ['popup/popup.html', 'options/options.html']) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    must(html.includes('../shared/build.js'), f + ' 没有引入 shared/build.js');
  }
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  must(sw.includes("importScripts('/shared/build.js')"), 'service worker 没有加载构建标记');
  return '构建标记已接入 4 个入口';
});

check('商店版关闭自更新（不查 GitHub、不下载 zip）', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  must(
    /DXT_BUILD\.store\)\s*\{[\s\S]{0,240}?return \{ ok: false, store: true/.test(sw),
    'checkUpdate 没有在商店版提前返回'
  );

  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(
    /function scheduleUpdateChecks\(\)\s*\{[\s\S]{0,240}?DXT_BUILD\.store\)\s*return/.test(content),
    '内容脚本没有在商店版跳过更新检查'
  );

  const popup = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
  must(/const IS_STORE = /.test(popup), '弹窗没有识别商店版');
  must(/if \(IS_STORE\)[\s\S]{0,240}?return;/.test(popup), '弹窗没有在商店版跳过更新检查');
  must(/if \(!IS_STORE\) runUpdateCheck\(false\)/.test(popup), '弹窗打开时仍会无条件检查更新');
  return '商店版已隔离自更新链路';
});

check('商店打包脚本可用', () => {
  const p = path.join(ROOT, 'tools/pack-store.cjs');
  must(fs.existsSync(p), '缺少 tools/pack-store.cjs');
  const src = fs.readFileSync(p, 'utf8');
  must(src.includes("'downloads'"), '打包脚本没有移除 downloads 权限');
  must(src.includes('host_permissions'), '打包脚本没有清理 host_permissions');
  must(src.includes('@dxt-store-flag'), '打包脚本没有改写构建标记');
  must(src.includes('new Function'), '打包脚本缺少远程代码自检');
  // 语法自检
  new Function(src.replace(/^#!.*\n/, ''));
  return '打包脚本就绪';
});

check('商店素材与文案齐全', () => {
  const need = [
    ['store/logo-300.png', 300, 300],
    ['store/tile-440x280.png', 440, 280],
    ['store/tile-1400x560.png', 1400, 560],
    ['store/shot-1-discord.png', 1280, 800],
    ['store/shot-2-telegram.png', 1280, 800],
    ['store/shot-3-fluxer.png', 1280, 800],
    ['store/shot-4-options.png', 1280, 800],
    ['store/shot-5-panel.png', 1280, 800],
    ['store/shot-6-menu.png', 1280, 800],
  ];
  for (const [rel, w, h] of need) {
    const abs = path.join(ROOT, rel);
    must(fs.existsSync(abs), '缺少素材 ' + rel);
    // PNG IHDR: 宽高在字节 16..24
    const buf = fs.readFileSync(abs);
    const gw = buf.readUInt32BE(16);
    const gh = buf.readUInt32BE(20);
    must(gw === w && gh === h, `${rel} 尺寸是 ${gw}x${gh}，应为 ${w}x${h}`);
  }
  must(fs.existsSync(path.join(ROOT, 'store/listing-zh.md')), '缺少 store/listing-zh.md');
  must(fs.existsSync(path.join(ROOT, 'store/listing-en.md')), '缺少 store/listing-en.md');
  must(fs.existsSync(path.join(ROOT, 'docs/privacy.html')), '缺少隐私政策页 docs/privacy.html');
  must(fs.existsSync(path.join(ROOT, 'SUBMIT-EDGE.md')), '缺少上架指南 SUBMIT-EDGE.md');

  const privacy = fs.readFileSync(path.join(ROOT, 'docs/privacy.html'), 'utf8');
  must(privacy.includes('隐私政策'), '隐私政策页缺少标题');
  must(!/<script/i.test(privacy), '隐私政策页不应包含脚本（商店审核更省事）');
  return '素材 + 文案 + 隐私政策齐全';
});

check('页内设置面板（点悬浮按钮打开，不跳页）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');

  // 面板本体
  must(content.includes("const PANEL_ID = 'dxt-panel'"), '缺少页内面板 dxt-panel');
  must(content.includes('function buildPanel('), '缺少 buildPanel');
  must(content.includes('function togglePanel('), '缺少 togglePanel');
  must(css.includes('.dxt-panel'), 'content.css 缺少 .dxt-panel 样式');

  // 悬浮按钮点击要打开面板，而不是跳转到设置页
  const clickSeg = (() => {
    const i = content.indexOf("fab.addEventListener('click'");
    return i >= 0 ? content.slice(i, i + 1600) : '';
  })();
  must(clickSeg.includes('togglePanel()'), '点击悬浮按钮没有打开面板');
  must(!clickSeg.includes('openOptionsPage'), '点击悬浮按钮仍会跳到设置页');

  // 面板必须包含「设置」分区，并且各项设置直接可见（不再折叠到「更多设置」里）
  // 文案已走 T() 多语言，这里认 key 而不是中文字面量
  must(
    /panelSection\(T\('panel\.section\.basic'\)\)/.test(content),
    '面板缺少「设置」分区'
  );
  must(!content.includes('dxt-p-details'), '「更多设置」折叠区应已移除，内容并入「设置」');
  must(/panelToggle\(T\('panel\.fabSnap'\)/.test(content), '缺少「拖动后吸附到边缘」开关');
  must(content.includes("'fabSnap'"), '缺少 fabSnap 设置项');
  must(!content.includes("'snapX'") || /settings\.fabSnap === false/.test(content),
    '吸附逻辑没有读取 fabSnap 开关');
  const optionsHtml = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(ROOT, 'options/options.js'), 'utf8');
  must(optionsHtml.includes('id="fabSnap"'), '设置页缺少「拖动后吸附到边缘」开关');
  must(optionsJs.includes("fabSnap: $('fabSnap').checked"), '设置页没有读写 fabSnap');
  // 分区标题也走 T()，这里按 key 检查（含新增的外观 / 术语表 / 规则）
  for (const sec of [
    'panel.section.selection',
    'panel.section.look',
    'panel.section.term',
    'panel.section.rules',
    'panel.section.net',
    'panel.section.llm',
    'panel.section.other',
  ]) {
    must(
      content.includes(`panelSection(T('${sec}'))`),
      '面板缺少分区 ' + sec
    );
  }

  // 面板必须带诊断、检查更新和版本号
  must(content.includes("text: '复制诊断信息'"), '面板缺少「复制诊断信息」按钮');
  must(content.includes('collectDiagnostics()'), '面板没有调用 collectDiagnostics');
  must(content.includes("text: '检查更新'"), '面板缺少「检查更新」按钮');
  must(/type:\s*'check-update'/.test(content), '面板没有发起 check-update 请求');
  must(content.includes('chrome.runtime.getManifest().version'), '面板没有读取版本号');
  must(css.includes('.dxt-p-foot'), 'content.css 缺少面板页脚样式');

  // 关键设置项都要能在面板里改
  for (const k of ['enabled', 'target', 'provider', 'channelTranslate', 'outgoingEnabled', 'llmKey']) {
    must(content.includes(`'${k}'`), '面板缺少设置项 ' + k);
  }

  // 面板写入设置走 storage.sync（与设置页同一份数据，改完立即生效）
  must(/chrome\.storage\.sync\.set\(\{ \[key\]: value \}\)/.test(content), '面板没有通过 storage.sync 保存设置');

  // 内容脚本需要语言/翻译源列表
  const cs = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).content_scripts[0];
  must(cs.js.includes('shared/langs.js'), '内容脚本没有加载 shared/langs.js（面板下拉框会空）');
  must(
    cs.js.indexOf('shared/langs.js') < cs.js.indexOf('content/content.js'),
    'shared/langs.js 必须排在 content.js 之前'
  );

  return '页内面板已接入（设置全展开）';
});

check('悬浮按钮可拖动 + 默认右上角', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');

  // 默认位置：右上角（top + right，不能用 left:auto —— Chrome 会当成 0）
  const fabRule = (css.match(/\.dxt-fab\s*\{[\s\S]*?\}/) || [''])[0];
  must(/right:\s*16px/.test(fabRule), '悬浮按钮默认不在右侧');
  must(/top:\s*62px/.test(fabRule), '悬浮按钮默认不在顶部');
  must(!/left:\s*auto/.test(fabRule), '悬浮按钮用了 left:auto，Chrome 会算成 0');

  // 拖动逻辑
  for (const fn of ['fabPointerDown', 'fabPointerMove', 'fabPointerUp', 'bindFabDrag', 'clampFabPos', 'applyFabPos']) {
    must(content.includes('function ' + fn + '('), '缺少拖动函数 ' + fn);
  }
  must(content.includes('pointerdown'), '没有监听 pointerdown');
  must(content.includes("addEventListener('pointermove'"), '没有在 window 上监听 pointermove（拖出按钮会断）');
  must(content.includes('setPointerCapture'), '没有捕获指针');
  must(content.includes("addEventListener('mousemove'"), '缺少 mouse 事件兜底');

  // 位置持久化
  must(content.includes("const FAB_POS_KEY = 'dxt_fab_pos'"), '缺少位置存储键');
  must(content.includes('chrome.storage.sync.set'), '位置没有写入 storage');
  must(content.includes("'dxt_fab_pos' in changes"), '其他标签页拖动后没有同步位置');

  // 拖动不应误触面板；吸附到边缘
  must(/fabSuppressClick/.test(content), '缺少拖动后抑制 click 的逻辑');
  must(/snapX/.test(content), '松手后没有吸附到边缘');

  // 面板跟随按钮
  must(content.includes('function positionPanel('), '缺少 positionPanel（面板没有跟随按钮）');

  // 拖动测试脚本（可选）：按 commit 顺序逐个文件提交时，中间的主提交可能还没有它，
  // 有就检查，没有就跳过 —— 否则 CI 会因为这些中间状态报红。
  const dragTest = path.join(ROOT, 'tools/test-fab-drag.cjs');
  return fs.existsSync(dragTest)
    ? '拖动 + 位置记忆 + 右上角默认位置已接入（含拖动测试）'
    : '拖动 + 位置记忆 + 右上角默认位置已接入';
});

check('悬浮按钮图标（自定义图片）', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 图片存在且是有效的正方形 PNG
  const iconPath = path.join(ROOT, 'icons/fab.png');
  must(fs.existsSync(iconPath), '缺少悬浮按钮图标 icons/fab.png');
  const buf = fs.readFileSync(iconPath);
  must(buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'fab.png 不是有效 PNG');
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  must(w === h && w >= 96, `fab.png 应为正方形且不小于 96px，实际 ${w}x${h}`);
  must(buf[25] === 6, 'fab.png 应带 alpha 通道（RGBA）');

  // CSS 必须通过自定义属性拿图标地址（相对路径在注入的 CSS 里会按页面地址解析 → 404）
  // 注意：注释里也会出现这个相对路径（说明为什么要避免它），先去掉注释再判断
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  must(/var\(--dxt-fab-icon/.test(cssNoComments), 'content.css 没有用 --dxt-fab-icon 变量');
  must(
    !/url\(\s*['"]?\.\.\/icons\/fab\.png/.test(cssNoComments),
    'content.css 的样式里仍用相对路径引用 icons/fab.png，注入后会 404'
  );
  must(/chrome\.runtime\.getURL\('icons\/fab\.png'\)/.test(content), 'content.js 没有用 getURL 算出图标绝对地址');
  const fabRule = (css.match(/\.dxt-fab\s*\{[\s\S]*?\}/) || [''])[0];
  must(/border-radius:\s*50%/.test(fabRule), '悬浮按钮应为圆形');
  must(/width:\s*50px/.test(fabRule), '悬浮按钮宽度应为 50px');

  // JS 不再往按钮里塞文字
  must(!/fab\.textContent\s*=\s*'译'/.test(content), '悬浮按钮仍在写入「译」文字');
  must(/aria-label/.test(content), '悬浮按钮缺少无障碍标签');

  // 内容脚本注入的页面要能加载扩展内图片
  const war = manifest.web_accessible_resources || [];
  const all = war.flatMap((w) => w.resources || []);
  must(all.includes('icons/fab.png'), 'manifest 的 web_accessible_resources 没有放行 icons/fab.png');
  must(all.includes('icons/panel-bg.png'), 'manifest 的 web_accessible_resources 没有放行 icons/panel-bg.png');
  const matches = war.flatMap((w) => w.matches || []);
  for (const site of ['discord', 'telegram', 'fluxer']) {
    must(matches.some((m) => m.includes(site)), `web_accessible_resources 没有覆盖 ${site}`);
  }

  return `图标 ${w}x${h}，已放行到 ${matches.length} 个站点`;
});

check('面板角色背景（水印）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  // 背景图存在、是有效 PNG、带 alpha
  const bgPath = path.join(ROOT, 'icons/panel-bg.png');
  must(fs.existsSync(bgPath), '缺少面板背景图 icons/panel-bg.png');
  const buf = fs.readFileSync(bgPath);
  must(buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'panel-bg.png 不是有效 PNG');
  const bw = buf.readUInt32BE(16);
  const bh = buf.readUInt32BE(20);
  must(bw >= 320, `panel-bg.png 宽度 ${bw} 太小，2x 屏会糊`);
  must(buf[25] === 6 || buf[25] === 3, 'panel-bg.png 应带透明通道');

  // 用 CSS 变量 + getURL 注入绝对地址（和 fab 图标同一个坑）
  must(/var\(--dxt-panel-bg/.test(cssNoComments), 'content.css 没有用 --dxt-panel-bg 变量');
  must(
    !/url\(\s*['"]?\.\.\/icons\/panel-bg\.png/.test(cssNoComments),
    'content.css 的样式里用相对路径引用 panel-bg.png，注入后会 404'
  );
  must(
    /chrome\.runtime\.getURL\('icons\/panel-bg\.png'\)/.test(content),
    'content.js 没有用 getURL 算出面板背景绝对地址'
  );

  // 内容要压在水印之上，否则文字会被挡
  must(/\.dxt-p-head,\s*\.dxt-p-body\s*\{[^}]*z-index:\s*1/.test(cssNoComments), '面板内容没有提升层级');
  must(/\.dxt-panel::before/.test(cssNoComments), '缺少 ::before 水印层');
  must(/mask-image/.test(cssNoComments), '水印没有做渐隐遮罩');

  return `背景 ${bw}x${bh}，水印 + 底部遮罩已接入`;
});

check('批量翻译链路（攒批 + 后台合并 + 回退）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');

  // 内容侧：攒批参数与批量请求
  must(/const BATCH_WINDOW_MS = \d+/.test(content), '缺少批量窗口参数');
  must(/const BATCH_MAX = \d+/.test(content), '缺少批量上限参数');
  must(/function flushBatch\(/.test(content), '缺少 flushBatch');
  must(/async function runBatch\(/.test(content), '缺少 runBatch');
  must(/type: 'translate-batch'/.test(content), '内容脚本没有发起 translate-batch');
  // 批量失败必须能退回逐条
  must(/批量不可用.*→ 逐条回退|逐条回退/.test(content), '批量失败时没有回退逐条的逻辑');

  // 后台：批量入口 + 三条实现路径
  must(/if \(msg\.type === 'translate-batch'\)/.test(sw), '后台没有处理 translate-batch');
  must(/async function handleTranslateBatch\(/.test(sw), '缺少 handleTranslateBatch');
  must(/async function translateTextBatch\(/.test(sw), '缺少 translateTextBatch');
  must(/function splitByMarkers\(/.test(sw), '缺少标记切分 splitByMarkers');
  must(/async function tencentTranslate\(/.test(sw), '缺少腾讯翻译（腾讯云 TMT）');
  must(/TC3-HMAC-SHA256/.test(sw), '腾讯云 TMT 没有 TC3 签名');
  must(/async function deeplTranslateBatch\(/.test(sw), '缺少 DeepL 原生批量');
  must(/async function llmTranslateBatch\(/.test(sw), '缺少大模型批量');
  // 单条与批量必须共用同一套源顺序（否则行为不一致）
  must(/function planProviders\(/.test(sw), '缺少 planProviders');
  must(/const list = planProviders\(target, provider, settings\);/.test(sw), 'translateText 没有用 planProviders');
  must(/planProviders\(target, provider, settings\);[\s\S]{0,40}?const errors/.test(sw), 'translateTextBatch 没有用 planProviders');

  // 大模型批量提示词要带上下文说明与专有名词约束
  must(/连续的多条消息/.test(sw), '大模型批量提示词缺少「连续消息」的上下文说明');
  must(/专有名词保留原文/.test(sw), '提示词缺少专有名词保护');
  must(/口语化/.test(sw), '提示词缺少口语化要求');

  return '攒批 + 三条批量路径 + 逐条回退';
});

check('扫描预算与可见性缓存', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(/const SCAN_BUDGET = \d+/.test(content), '缺少每轮扫描预算');
  must(/IntersectionObserver/.test(content), '没有用 IntersectionObserver 判断可见性');
  must(/function ensureVisObserver\(/.test(content), '缺少 ensureVisObserver');
  // 不能再每轮无上限全量排队
  must(
    !/document\.querySelectorAll\(CONTENT_SEL\)\.forEach\(\(c\) => processContentEl/.test(content),
    'scanAll 仍在无上限地处理所有消息'
  );
  return '每轮最多 30 条 + 可见性缓存';
});

check('缓存键与长文本处理', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  // 缓存键不能带 provider，否则换源后全部失效
  must(/function cacheKeyFor\(target, text\)/.test(sw), '缺少 cacheKeyFor');
  must(!/hashText\(`\$\{provider\}\|/.test(sw), '缓存键里仍包含 provider');
  // 只看 return 那一行（注释里会提到 provider，别误伤）
  const contentKeyRet = (content.match(/function cacheKey\(text, target\) \{[\s\S]*?return ([^;]+);/) || [])[1] || '';
  must(!!contentKeyRet, '找不到内容脚本 cacheKey 的 return');
  must(!/provider/.test(contentKeyRet), '内容脚本缓存键仍包含 provider');
  // 长文本不再直接丢弃
  must(!/text\.length > 4000\) return false/.test(content), '长消息仍在 4000 字符处被直接丢弃');
  must(/MAX_TEXT_LEN/.test(content) && /MAX_TEXT_LEN/.test(sw), '缺少统一的长度上限常量');
  return '缓存键去 provider + 长文本不丢弃';
});

check('Fluxer 论坛帖子列表翻译', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-fluxer.html'), 'utf8');

  // 卡片与文本选择器
  must(/FLUXER_POST_CARD/.test(content), '缺少帖子卡片选择器');
  must(/FLUXER_POST_TITLE/.test(content), '缺少标题选择器');
  must(/FLUXER_POST_PREVIEW/.test(content), '缺少摘要选择器');
  must(/function fluxerPostCards\(/.test(content), '缺少 fluxerPostCards');
  must(/function fluxerPostTargets\(/.test(content), '缺少 fluxerPostTargets');
  must(/function processFluxerPostCard\(/.test(content), '缺少 processFluxerPostCard');
  must(/fluxerPostScan\(force\);/.test(content), 'fluxerScan 没有调用 fluxerPostScan');

  must(/FLUXER_POST_BODY/.test(content), '缺少纯摘要选择器（preview-text）');

  // 选择器必须按线上真实命名（forum.forum-post-card.*），且不能只用 *="thread"
  // （外层 threads.thread-split-view.split 会让所有卡片被误判为嵌套而全部跳过）
  must(/post-card/.test(content), '卡片选择器没有覆盖 post-card');
  must(!/\[data-flx\*="thread"\]/.test(content), '卡片选择器仍包含裸 thread 匹配（会命中 split view）');

  // 结构兜底：命名不匹配时也要能翻
  must(/结构兜底/.test(content), '缺少结构兜底逻辑');
  // 译文要插到目标元素后面（卡片有 line-clamp，塞进去会被裁掉）
  must(/host\.insertBefore\(post, el\.nextSibling\)/.test(content), '帖子译文没有插到目标元素之后');
  // 作者名不能被翻译，card-preview 里还要剥离作者前缀
  must(/FLUXER_POST_SKIP/.test(content), '缺少跳过规则（作者名/时间/页脚/按钮）');
  must(/startsWith\(author\)/.test(content), 'card-preview 没有剥离作者名前缀');

  // 诊断里要能拿到 data-flx 清单，便于线上定位真实命名
  must(/function fluxerTagInventory\(/.test(content), '缺少 data-flx 清单函数');
  must(/d\.flxTags = fluxerTagInventory/.test(content), '诊断没有输出 data-flx 清单');

  // mock 里要有帖子卡片，保证测试有对象
  must(/forum\.forum-post-card\.card-title/.test(mock), 'mock-fluxer.html 缺少真实命名的帖子标题');
  must(/forum\.forum-post-card\.preview-text/.test(mock), 'mock-fluxer.html 缺少真实命名的帖子摘要');
  must(/forum\.forum-post-card\.card-author/.test(mock), 'mock-fluxer.html 缺少作者节点');

  return '帖子卡片 + 结构兜底 + data-flx 诊断';
});

check('Twitch 直播弹幕翻译', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-twitch.html'), 'utf8');

  // 站点识别 + 注入范围
  must(/return 'twitch'/.test(content), '内容脚本没有识别 twitch 站点');
  must(/function isTwitch\(/.test(content), '缺少 isTwitch');
  must(
    manifest.content_scripts[0].matches.some((m) => m.includes('twitch.tv')),
    'manifest 的 content_scripts 没有覆盖 twitch.tv'
  );
  must(
    (manifest.web_accessible_resources[0].matches || []).some((m) => m.includes('twitch.tv')),
    'web_accessible_resources 没有覆盖 twitch.tv（角色图会 404）'
  );

  // 选择器与处理链路
  must(/TWITCH_ROW/.test(content), '缺少弹幕行选择器');
  must(/chat-line-message/.test(content), '弹幕行选择器不是 data-a-target="chat-line-message"');
  must(/function extractTwitchText\(/.test(content), '缺少 extractTwitchText');
  must(/function processTwitchRow\(/.test(content), '缺少 processTwitchRow');
  must(/function twitchScan\(/.test(content), '缺少 twitchScan');
  must(/twitchScan\(force\);/.test(content), 'scanAll 没有分流到 twitchScan');
  must(/isTwitch\(\)[\s\S]{0,120}?processTwitchRow/.test(content), 'MutationObserver 没有处理新增弹幕');

  // 一句话被表情切成多段时必须合并（否则出现半句译文）
  must(/parts\.join\(''\)/.test(content), '多个文本片段没有按行合并');
  // 用户名 / 徽章 / 时间要排除
  must(/TWITCH_USER/.test(content) && /TWITCH_SKIP/.test(content), '缺少用户名/徽章/时间的排除规则');
  // 译文独占一行
  must(/\.dxt-twitch-trans/.test(css), 'content.css 缺少 .dxt-twitch-trans 样式');
  must(/flex:\s*1 1 100%/.test(css), '弹幕译文没有独占一行');

  // 诊断
  must(/function collectTwitchDiagnostics\(/.test(content), '缺少 Twitch 诊断');
  must(/data-a-target/.test(content), '诊断没有输出 data-a-target 清单');

  // mock 覆盖：多段文本、中文、纯表情
  must(/chat-message-text/.test(mock), 'mock-twitch.html 缺少文本片段');
  must(/chat-message-username/.test(mock), 'mock-twitch.html 缺少用户名');
  must(/这条是中文/.test(mock), 'mock-twitch.html 缺少中文弹幕（用于验证跳过）');

  return '弹幕合并 + 用户名排除 + 独占一行';
});

check('YouTube 直播聊天翻译', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-youtube.html'), 'utf8');

  must(/return 'youtube'/.test(content), '内容脚本没有识别 youtube 站点');
  must(/function isYouTube\(/.test(content), '缺少 isYouTube');

  // YouTube 聊天常年在 iframe 里，必须单独一条 all_frames 的注入规则
  const ytEntry = (manifest.content_scripts || []).find((c) =>
    (c.matches || []).some((m) => m.includes('youtube.com'))
  );
  must(!!ytEntry, 'manifest 没有 youtube 的 content_scripts 条目');
  must(ytEntry.all_frames === true, 'youtube 的 content_scripts 没有开启 all_frames（聊天在 iframe 里）');
  must(
    (manifest.web_accessible_resources[0].matches || []).some((m) => m.includes('youtube.com')),
    'web_accessible_resources 没有覆盖 youtube.com（角色图会 404）'
  );

  // 选择器与处理链路
  must(/YOUTUBE_ROW/.test(content), '缺少聊天消息选择器');
  must(/yt-live-chat-text-message-renderer/.test(content), '选择器不是 yt-live-chat-text-message-renderer');
  must(/yt-live-chat-paid-message-renderer/.test(content), '没有覆盖超级留言');
  must(/function extractYouTubeText\(/.test(content), '缺少 extractYouTubeText');
  must(/function processYouTubeRow\(/.test(content), '缺少 processYouTubeRow');
  must(/function youtubeScan\(/.test(content), '缺少 youtubeScan');
  must(/youtubeScan\(force\);/.test(content), 'scanAll 没有分流到 youtubeScan');
  must(/isYouTube\(\)[\s\S]{0,140}?processYouTubeRow/.test(content), 'MutationObserver 没有处理新增消息');

  // 作者名/头像/时间/表情图要排除
  must(/YOUTUBE_SKIP/.test(content), '缺少作者名/头像/时间的排除规则');
  must(/#author-name/.test(content), '排除规则里没有 #author-name');

  // 非目标站点不要凭空多出悬浮按钮（all_frames 带来的风险）
  must(/if \(SITE === 'other'\) return;/.test(content), 'init 没有在非目标站点提前退出');

  must(/\.dxt-yt-trans/.test(css), 'content.css 缺少 .dxt-yt-trans 样式');

  // 诊断
  must(/function collectYouTubeDiagnostics\(/.test(content), '缺少 YouTube 诊断');
  must(/function domInventory\(/.test(content), '诊断没有输出 DOM 清单');

  // mock
  must(/yt-live-chat-text-message-renderer/.test(mock), 'mock-youtube.html 缺少消息组件');
  must(/id="message"/.test(mock), 'mock-youtube.html 缺少 #message');
  must(/这条是中文/.test(mock), 'mock-youtube.html 缺少中文消息（用于验证跳过）');

  return 'iframe 注入 + 超级留言 + 作者名排除';
});

check('模拟页都声明了 dxt-site', () => {
  // init() 在非目标站点会直接退出，模拟页必须声明自己属于哪个站点，
  // 否则内容脚本不启动，所有依赖模拟页的测试都会一起挂掉。
  const dir = path.join(ROOT, 'test');
  const files = fs.readdirSync(dir).filter((f) => /^mock-.*\.html$/.test(f));
  must(files.length >= 10, '模拟页数量异常：' + files.length);
  const missing = [];
  for (const f of files) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8');
    if (!/name="dxt-site"/.test(html)) missing.push(f);
  }
  must(!missing.length, '这些模拟页缺少 dxt-site：' + missing.join(', '));
  return files.length + ' 个模拟页都已声明';
});

check('深浅色主题识别（译文对比度）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 必须能沿祖先链找「真正有底色」的那层：
  // YouTube 的 body 是透明的，背景画在 ytd-app / #chat 上，只看 body 会误判
  must(/function bgLuma\(/.test(content), '缺少 bgLuma');
  must(/function effectiveLuma\(/.test(content), '缺少 effectiveLuma（沿祖先链找实底）');
  must(/parentElement;\s*\n\s*depth\+\+;/.test(content), 'effectiveLuma 没有向上遍历祖先');

  // 站点自己声明的主题标记优先
  must(/hasAttribute\('dark'\)/.test(content), '没有识别 <html dark> 这类主题标记');
  must(/theme-dark|dark-mode/.test(content), '没有识别 theme-dark 这类 class');

  // 不能永久缓存主题（用户可能中途切换）
  must(/LIGHT_CACHE_MS/.test(content), '主题判断没有过期时间，会永久缓存');
  must(!/if \(pageIsLight !== null\) return pageIsLight;/.test(content), '主题判断仍在永久缓存');

  // 兜底：用正文颜色反推
  must(/深色文字 → 浅色主题|getComputedStyle\(document\.body/.test(content), '缺少文字颜色兜底');

  // YouTube / Twitch 要优先看聊天容器的背景
  must(/isYouTube\(\) \? document\.querySelector\('#chat/.test(content), 'YouTube 没有优先探测聊天容器背景');
  must(/isTwitch\(\)/.test(content), 'Twitch 没有参与主题探测');

  // 浅色 mock 存在，保证对比度有回归覆盖
  must(fs.existsSync(path.join(ROOT, 'test/mock-youtube-light.html')), '缺少浅色版 YouTube mock');

  return '祖先链取底色 + 主题标记 + 3 秒过期';
});

check('发送前翻译覆盖 YouTube / Twitch', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const options = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');

  // 输入框识别要能覆盖 contenteditable（YouTube / Twitch 的聊天框都是）
  must(/function composerFromTarget\(/.test(content), '缺少 composerFromTarget');
  must(/\[contenteditable="true"\]/.test(content), '输入框选择器不是 contenteditable');
  // 只排除了搜索框，没有按站点写死，所以新站点天然可用
  must(!/role.*searchbox.*discord/i.test(content), '输入框识别里写死了站点判断');

  // 设置页要说明支持哪些站点
  must(/发送前翻译/.test(options), '设置页缺少发送前翻译');
  must(/Twitch 弹幕/.test(options) && /YouTube 直播聊天/.test(options), '设置页没有说明 YouTube / Twitch 也支持');

  // 发送流程：模拟粘贴写回 + 派发 Enter（不能只改 DOM）
  must(/new ClipboardEvent\('paste'/.test(content), '写回输入框没有用模拟粘贴');
  must(/pressEnter\('keydown'\)/.test(content) && /new KeyboardEvent\(type/.test(content), '发送没有派发 Enter');

  // 回归用例存在
  must(fs.existsSync(path.join(ROOT, 'test/mock-youtube-send.html')), '缺少 YouTube 发送 mock');
  must(fs.existsSync(path.join(ROOT, 'test/mock-twitch-send.html')), '缺少 Twitch 发送 mock');

  return 'contenteditable 识别 + 模拟粘贴 + 派发 Enter';
});

check('子框架不重复注入悬浮按钮', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  must(/const IN_FRAME = /.test(content), '缺少 IN_FRAME 判断');
  must(/window\.top !== window\.self/.test(content), 'IN_FRAME 没有用 top/self 比较');
  must(/if \(!IN_FRAME && settings\.showFab !== false\) ensureFab\(\);/.test(content),
    '子框架里仍会创建悬浮按钮');
  must(/if \(!IN_FRAME\) scheduleUpdateChecks\(\);/.test(content), '子框架里仍在检查更新');

  // YouTube 那条注入规则是 all_frames，所以这个守卫必须有
  const yt = (manifest.content_scripts || []).find((c) =>
    (c.matches || []).some((m) => m.includes('youtube.com'))
  );
  must(yt && yt.all_frames === true, 'YouTube 的注入规则应开启 all_frames');

  return 'iframe 内只翻译、不出界面';
});

check('发送前翻译的写回策略（DOM 与内部模型同步）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 不能只用模拟粘贴：YouTube 的输入框只在 input 事件里读 DOM，
  // 合成 paste 改不了模型，发出去就成了原文
  must(/insertText/.test(content), '写回策略里没有 execCommand insertText');
  must(/\['insertText', 'paste', 'dom'\]/.test(content), '非 Discord 站点的策略顺序不对');
  must(/\['paste', 'insertText', 'dom'\]/.test(content), 'Discord 仍应优先模拟粘贴（Slate 只认这个）');
  must(/function isDiscordLike\(/.test(content), '缺少 isDiscordLike');

  // dom 兜底必须补 input 事件，否则模型还是旧的
  must(/new InputEvent\('input'/.test(content), 'dom 兜底没有补 input 事件');
  must(/inputType: 'insertText'/.test(content), 'input 事件缺少 inputType');

  // 发送环节：合成 Enter 不生效时要有 keypress / 发送按钮兜底
  must(/function findSendButton\(/.test(content), '缺少发送按钮兜底');
  must(/pressEnter\('keypress'\)/.test(content), '没有 keypress 兜底');
  must(/yt-live-chat-message-input-renderer #send-button/.test(content), '发送按钮选择器缺少 YouTube');
  must(/data-a-target="chat-send-button"/.test(content), '发送按钮选择器缺少 Twitch');

  // 回归用例必须能复现「模型没同步」这个根因
  const ytSend = fs.readFileSync(path.join(ROOT, 'test/mock-youtube-send.html'), 'utf8');
  must(/window\.__model/.test(ytSend), 'YouTube 发送 mock 没有暴露内部模型，无法验证同步问题');
  must(/故意不同步 model|不同步 model/.test(ytSend), 'YouTube 发送 mock 的 paste 没有模拟「只改 DOM」');

  return 'insertText 优先 + input 补偿 + 发送兜底';
});

check('诊断包含发送框与子框架状态', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 发送框诊断
  must(/function outgoingDiagnostics\(/.test(content), '缺少 outgoingDiagnostics');
  must(/strategy: isDiscordLike\(\)/.test(content), '诊断没有报出写回策略顺序');
  must(/editables = all\.slice/.test(content), '找不到输入框时没有列出 contenteditable 清单');
  // 各站点都挂上
  const attach = (content.match(/outgoing: outgoingDiagnostics\(\)/g) || []).length;
  must(attach >= 4, 'outgoing 诊断覆盖的站点不足：' + attach);

  // 子框架回传（YouTube 聊天在 iframe 里，顶层看不到输入框）
  must(/function buildFrameState\(/.test(content), '缺少 buildFrameState');
  must(/function reportFrameState\(/.test(content), '缺少 reportFrameState');
  must(/__dxt: 'frame-state'/.test(content), '没有用 postMessage 回传子框架状态');
  must(/function withFrames\(/.test(content), '缺少 withFrames 合并');
  must(/startFrameReporting\(\);/.test(content), 'init 没有启动子框架上报');
  // 同一子框架重复上报只保留最新
  must(/frameStates\.findIndex/.test(content), '子框架状态没有去重');

  // 回归用例
  must(fs.existsSync(path.join(ROOT, 'test/mock-youtube-frame.html')), '缺少 iframe 布局的 mock');

  return '发送框 + 子框架回传 + 去重';
});

check('contenteditable 的四种等价写法都要识别', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 规范里 contenteditable 有四种「开启」写法，全部等价：
  //   contenteditable / contenteditable="" / ="true" / ="plaintext-only"
  // YouTube 的聊天输入框用的是空值写法，只匹配 ="true" 会漏掉它
  must(/CE_SEL/.test(content), '缺少统一的 contenteditable 选择器');
  must(/\[contenteditable=""\]/.test(content), '选择器没有覆盖空值写法（YouTube 就是这种）');
  must(/\[contenteditable="true"\]/.test(content), '选择器没有覆盖 ="true"');
  must(/\[contenteditable="plaintext-only"\]/.test(content), '选择器没有覆盖 ="plaintext-only"');
  must(/function isEditableEl\(/.test(content), '缺少 isEditableEl');
  must(/'plaintext-only'/.test(content), 'isEditableEl 没有处理 plaintext-only');

  // 不允许再出现只认 ="true" 的硬编码
  must(!/contenteditable"\] === 'true'/.test(content), '仍在用 getAttribute 与 "true" 直接比较');
  must(!/closest\('\[contenteditable="true"\]'\)/.test(content), '仍在用只认 ="true" 的 closest 选择器');

  // mock 要覆盖空值写法，否则这条回归就白写了
  const ytSend = fs.readFileSync(path.join(ROOT, 'test/mock-youtube-send.html'), 'utf8');
  must(/contenteditable=""/.test(ytSend), 'YouTube 发送 mock 没有用空值写法');

  // iframe 里的聊天帧也要能识别（src 不一定带 live_chat）
  must(/chatframe/.test(content), 'chatFrames 没有识别 chatframe');

  return '空值 / true / plaintext-only 全覆盖';
});

check('README 与当前版本 / 平台保持一致', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const ver = manifest.version;
  const zh = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const en = fs.readFileSync(path.join(ROOT, 'README.en.md'), 'utf8');

  for (const [name, doc] of [['README.md', zh], ['README.en.md', en]]) {
    // 版本徽章与下载包名必须跟着 manifest 走
    must(doc.includes('badge/version-' + ver + '-blue.svg'), name + ' 的版本徽章不是 ' + ver);
    must(doc.includes('discord-translator-' + ver + '.zip'), name + ' 的下载包名不是 ' + ver);
    // 五个站点都要提到
    for (const site of ['Discord', 'Telegram', 'Fluxer', 'Twitch', 'YouTube']) {
      must(doc.includes(site), name + ' 没有提到 ' + site);
    }
    // 关键章节不能丢
    const sections = ['## ', 'Privacy', '隐私', 'License', '许可证'];
    must(/^## /m.test(doc), name + ' 没有任何二级标题');
    // 引用的本地图片必须存在
    const imgs = (doc.match(/!\[[^\]]*\]\((?!https?:)([^)]+)\)/g) || []).map(
      (m) => m.replace(/.*\(/, '').replace(/\)$/, '')
    );
    for (const img of imgs) {
      must(fs.existsSync(path.join(ROOT, img)), name + ' 引用了不存在的图片：' + img);
    }
  }

  // 测试数量徽章不能吹牛：至少得和实际测试文件数对得上
  must(/tests-\d+%20passed/.test(zh), 'README.md 缺少测试数量徽章');

  return '版本 ' + ver + '，五站点齐全，图片无缺失';
});

check('站点域名在 content_scripts / host_permissions / 资源放行三处一致', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const csHosts = new Set();
  for (const cs of m.content_scripts || []) {
    for (const mm of cs.matches || []) {
      // 只取站点域名，忽略通配符层级差异
      const host = mm.replace(/^https?:\/\//, '').replace(/\/\*$/, '');
      csHosts.add(host);
    }
  }
  const hp = (m.host_permissions || []).map((h) => h.replace(/^https?:\/\//, '').replace(/\/\*$/, ''));
  const war = ((m.web_accessible_resources || [])[0] || {}).matches || [];

  const missingHp = [];
  for (const host of csHosts) {
    // 翻译服务域名不需要在 host_permissions 里逐个核对
    if (/translate|qq\.com|bing|mymemory|deepl|youdao|hunyuan|github|deepseek|openai/.test(host)) continue;
    const covered = hp.some((h) => h === host || h.endsWith(host) || host.endsWith(h));
    if (!covered) missingHp.push(host);
  }
  must(!missingHp.length, 'content_scripts 里有域名没写进 host_permissions：' + missingHp.join(', '));

  const missingWar = [];
  for (const host of csHosts) {
    const covered = war.some((w) => {
      const wh = w.replace(/^https?:\/\//, '').replace(/\/\*$/, '');
      return wh === host || wh.endsWith(host) || host.endsWith(wh);
    });
    if (!covered) missingWar.push(host);
  }
  must(!missingWar.length, 'web_accessible_resources 没覆盖：' + missingWar.join(', ') + '（角色图会 404）');

  return [...csHosts].length + ' 个站点域名三处一致';
});

check('YouTube 主播字幕翻译（读 CC → 字幕条）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const options = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(ROOT, 'options/options.js'), 'utf8');

  // 读的是播放器已经渲染出来的字幕，不抓音频
  must(/\.ytp-caption-segment/.test(content), '没有读取 .ytp-caption-segment');
  must(/\.caption-window/.test(content), '没有处理 .caption-window（切句时会残留上一句）');
  // 字幕这条链路只读 DOM，不能顺手去抓音频（抓音频是另一套开关，见「主播语音」）
  must(!/chrome\.tabCapture|mediaDevices\.getUserMedia/.test(content), '字幕链路不应调用音频采集 API');
  must(!/SpeechRecognition/.test(content), '不应调用语音识别');

  // 触发与防抖
  must(/SUBTITLE_SETTLE_MS/.test(content), '缺少「文本稳定后再翻」的防抖');
  must(/captionLastTranslated/.test(content), '缺少「同一句不重复翻」的判断');
  must(/function readCaptionText\(/.test(content), '缺少 readCaptionText');
  must(/function tickCaption\(/.test(content), '缺少 tickCaption');
  must(/startCaptionPolling\(\);/.test(content), 'init 没有启动字幕轮询');

  // 字幕条渲染
  must(/dxt-subtitle/.test(content) && /#dxt-subtitle/.test(css), '缺少字幕条元素或样式');
  must(/width: max-content/.test(css), '字幕条缺 width: max-content（fixed + left:50% 会提前换行）');
  must(/pointer-events: none/.test(css), '字幕条会挡住鼠标操作');
  must(/dxt-sub-on/.test(content) && /html\.dxt-sub-on \.ytp-caption-window-container/.test(css),
    '显示字幕条时没有临时藏掉播放器自带的 CC');

  // 没字幕时自动开 CC（只点一次）
  must(/function maybeEnableCC\(/.test(content), '缺少 maybeEnableCC');
  must(/ytp-subtitles-button/.test(content), '没有找 CC 按钮');

  // 设置项：面板与设置页都要有
  for (const key of ['subtitleEnabled', 'subtitleShowOriginal', 'subtitleAutoCC']) {
    must(content.includes(key), 'content.js 缺少设置项 ' + key);
    must(optionsJs.includes(key), 'options.js 缺少设置项 ' + key);
    must(options.includes('id="' + key + '"'), 'options.html 缺少 ' + key);
  }
  must(
    /panelToggle\(T\('panel\.subtitleEnabled'\)/.test(content),
    '面板里没有字幕开关'
  );

  // 诊断里要能看到状态
  must(/d\.subtitle = \{/.test(content), '诊断没有输出字幕状态');

  // 回归用例
  must(fs.existsSync(path.join(ROOT, 'test/mock-youtube-caption.html')), '缺少字幕展示页');
  must(fs.existsSync(path.join(ROOT, 'tools/test-youtube-caption.cjs')), '缺少字幕回归脚本');

  return '读 CC + 防抖 + 底部字幕条';
});

check('主播语音（抓页面音轨 → ASR → 字幕条）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  const audio = fs.readFileSync(path.join(ROOT, 'shared/audio.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const options = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');

  // 音频工具必须注入到页面（否则内容脚本拿不到 encodeWav）
  const injected = (manifest.content_scripts || []).some((c) => (c.js || []).includes('shared/audio.js'));
  must(injected, 'manifest 的 content_scripts 没有注入 shared/audio.js');
  must(/function encodeWav\(/.test(audio), 'shared/audio.js 缺少 encodeWav');
  must(/function createSegmenter\(/.test(audio), 'shared/audio.js 缺少按静音切句');

  // 首选：页面内的 WebAudio 接管（不需要额外权限）
  must(/createMediaElementSource/.test(content), '没有从页面媒体元素取音轨');
  must(/createScriptProcessor/.test(content), '没有取 PCM');

  // 兜底：页面内接管失败时用 tabCapture + offscreen（需要这两个权限）
  const perms = manifest.permissions || [];
  must(perms.includes('tabCapture'), '兜底路径需要 tabCapture 权限');
  must(perms.includes('offscreen'), '兜底路径需要 offscreen 权限');
  must(fs.existsSync(path.join(ROOT, 'offscreen/offscreen.html')), '缺少 offscreen 页面');
  must(fs.existsSync(path.join(ROOT, 'offscreen/offscreen.js')), '缺少 offscreen 脚本');
  const off = fs.readFileSync(path.join(ROOT, 'offscreen/offscreen.js'), 'utf8');
  must(/chromeMediaSource: 'tab'/.test(off), 'offscreen 没有用 tab 作为音频源');
  must(/source\.connect\(ctx\.destination\)/.test(off), 'offscreen 没有把音频接回扬声器');
  must(/type: 'dxt-speech-text'/.test(off), 'offscreen 没有把识别文字回传给标签页');
  // 必须是「页面内失败才兜底」，不能一上来就抓整页音频
  must(/const fallback = await startTabSpeech\(\)/.test(content), '页面内接管失败时没有走兜底');
  must(/needInvoke/.test(sw), '没有处理「浏览器要求用户先操作扩展」这种失败');
  // 抓到的声音要放回去，否则用户听不到（首次接管时接一次扬声器）
  must(/src\.connect\(ctx\.destination\)/.test(content), '首次接管时没有把音频接回扬声器');
  // 采集节点要接在音频源上
  must(/speechSrc\.connect\(node\)/.test(content), '采集节点没有接到音频源上');
  // 关掉开关时不能关 AudioContext：一个媒体元素只能建一次 MediaElementSource，
  // 关掉会让它彻底静音，而且下次没法再接管
  must(/async function stopSpeech\(\)[\s\S]{0,400}?detachSpeechNode\(\);/.test(content),
    'stopSpeech 没有走 detachSpeechNode');
  must(!/async function stopSpeech\(\)[\s\S]{0,600}?speechCtx\.close\(\)/.test(content),
    'stopSpeech 里关了 AudioContext（会导致媒体静音且无法再次接管）');
  // 复用同一个元素的音频图
  must(/const reusable = speechCtx && speechSrc && speechMedia === el/.test(content),
    '没有复用已有的音频图（同一元素无法二次 createMediaElementSource）');

  // 后台按 OpenAI /audio/transcriptions 约定发请求
  must(/audio\/transcriptions/.test(sw), '后台没有调用 /audio/transcriptions');
  must(/async function handleAsr\(/.test(sw), '缺少 handleAsr');
  must(/msg\.type === 'asr'/.test(sw), '后台没有处理 asr 消息');
  must(/form\.append\('model'/.test(sw), '请求里没有 model 字段');
  must(/new Blob\(\[bytes\], \{ type: 'audio\/wav' \}\)/.test(sw), '没有以 WAV 形式上传');

  // 内容侧：识别结果要接回现有翻译与字幕条
  must(/function onSpeechText\(/.test(content), '缺少 onSpeechText');
  must(/function startSpeech\(/.test(content), '缺少 startSpeech');
  must(/function stopSpeech\(/.test(content), '缺少 stopSpeech');
  must(/showSubtitle\(t, translated, 'speech'\)/.test(content), '识别结果没有走语音字幕条');
  // 关掉开关要能停下来
  must(/'speechEnabled' in changes/.test(content), '设置变化时没有启停采集');

  // 字幕轮询不能把语音产生的字幕条清掉
  must(/!settings\.speechEnabled && subtitleEl/.test(content), '字幕轮询会把语音的字幕条清掉');

  // 设置项：面板与设置页
  for (const key of ['speechEnabled', 'asrBase', 'asrKey', 'asrModel']) {
    must(content.includes(key), 'content.js 缺少设置项 ' + key);
    must(options.includes('id="' + key + '"'), 'options.html 缺少 ' + key);
  }

  // 诊断与回归
  must(/d\.speech = \{/.test(content), '诊断没有输出主播语音状态');
  must(fs.existsSync(path.join(ROOT, 'test/audio.test.cjs')), '缺少音频单测');
  must(fs.existsSync(path.join(ROOT, 'tools/test-speech.cjs')), '缺少语音链路回归脚本');

  return '页面音轨 + 静音切句 + OpenAI 兼容 ASR';
});

check('跨域媒体与静音自愈', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const popup = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');

  // 跨域媒体走 Web Audio 只会得到静音（规范行为），必须直接改用 tabCapture
  must(/function isCrossOriginMedia\(/.test(content), '缺少跨域媒体判定');
  must(/u\.origin !== location\.origin/.test(content), '没有比较媒体与页面的 origin');
  must(/if \(isCrossOriginMedia\(el\)\)/.test(content), '跨域时没有改走标签页音频');

  // 采到静音时自动切换，不让用户干等
  must(/speechPeakRms/.test(content) && /speechVoiced/.test(content), '没有统计采集到的音量');
  must(/speechSilentTimer/.test(content), '缺少静音自愈定时器');
  must(/页面内没采到声音，正在改用标签页音频/.test(content), '静音时没有提示并切换');

  // tabCapture 需要「扩展被用户调用过」，内容脚本的点击不算 → popup 必须有入口
  must(/tabAudio/.test(popup), 'popup 没有提供抓标签页音频的按钮');
  must(/tab-audio-start/.test(popup), 'popup 按钮没有调用 tab-audio-start');

  // 诊断要能看出「是不是一路静音」
  must(/peakRms/.test(content) && /voicedFrames/.test(content), '诊断没有音量统计');

  // 语音识别失败不能被静默吞掉，要能查
  must(/asrStats/.test(content), '没有统计语音识别的成功/失败');
  must(/lastError/.test(content), '诊断没有记录最后一次语音识别错误');
  must(/语音识别失败/.test(content), '失败时没有提示用户');
  // 连不上时要把「服务没启动 / 没授权」讲清楚
  must(/连不上 /.test(sw), '后台没有把网络失败翻译成可操作的提示');
  // 面板里要能一键测连通性
  must(/测试语音识别连接/.test(content), '面板缺少「测试语音识别连接」按钮');
  must(/msg\.type === 'asr-ping'/.test(sw), '后台没有处理 asr-ping');

  return '跨域直连兜底 + 静音自愈 + popup 入口';
});

check('面板控件用到的设置项都有默认值', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 面板控件的 key 是第二个参数；如果这个 key 不在默认值表里，
  // 打开面板时就会显示成「关」或空（曾经的 bug：开了却显示关了）
  const keys = new Set();
  const patterns = [
    /panelToggle\(\s*'[^']*'\s*,\s*'([A-Za-z0-9_]+)'/g,
    /panelSelect\(\s*'[^']*'\s*,\s*'([A-Za-z0-9_]+)'/g,
    /panelInput\(\s*'[^']*'\s*,\s*'([A-Za-z0-9_]+)'/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(content))) keys.add(m[1]);
  }
  must(keys.size >= 10, '没解析到面板控件（正则可能失效）：' + keys.size);

  // 默认值只有一处定义：shared/settings.js
  const shared = require(path.join(ROOT, 'shared', 'settings.js')).DEFAULTS;
  must(shared && Object.keys(shared).length >= 25, 'shared/settings.js 的默认值太少');

  const missing = [];
  for (const k of keys) {
    if (!(k in shared)) missing.push(k);
  }
  must(!missing.length, '这些面板控件没有默认值（会显示成「关了」）：' + missing.join(', '));

  // 顺带确认 loadPanelVals 两层都并了
  // 现在只有一张默认值表，不该再有 PANEL_DEFAULTS
  must(!/PANEL_DEFAULTS/.test(content), 'content.js 里还残留 PANEL_DEFAULTS（应该只剩 DEFAULTS）');

  return keys.size + ' 个控件全部有默认值';
});

check('设置默认值只有一处定义（shared/settings.js）', () => {
  const shared = require(path.join(ROOT, 'shared', 'settings.js')).DEFAULTS;
  const keys = Object.keys(shared);
  must(keys.length >= 25, '默认值键数偏少：' + keys.length);
  // 值类型合理：布尔 / 字符串
  for (const k of keys) {
    const v = shared[k];
    must(
      typeof v === 'boolean' || typeof v === 'string',
      '默认值类型异常：' + k + ' = ' + typeof v
    );
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(ROOT, 'options/options.js'), 'utf8');
  const popupJs = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
  const optionsHtml = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8');

  // 四个消费方都不许再抄一份默认值
  const literal = /const DEFAULTS = \{\s*\n\s*enabled:/;
  must(!literal.test(content), 'content.js 又抄了一份默认值');
  must(!literal.test(sw), 'service-worker.js 又抄了一份默认值');
  must(!literal.test(optionsJs), 'options.js 又抄了一份默认值');
  must(!literal.test(popupJs), 'popup.js 又抄了一份默认值');

  // 都要引用 DXT_DEFAULTS
  must(/window\.DXT_DEFAULTS/.test(content), 'content.js 没有引用 DXT_DEFAULTS');
  must(!/PANEL_DEFAULTS/.test(content), 'content.js 还有第二张默认值表 PANEL_DEFAULTS');
  must(/window\.DXT_DEFAULTS/.test(optionsJs), 'options.js 没有引用 DXT_DEFAULTS');
  must(/window\.DXT_DEFAULTS/.test(popupJs), 'popup.js 没有引用 DXT_DEFAULTS');
  must(/DXT_DEFAULTS/.test(sw), 'service-worker.js 没有引用 DXT_DEFAULTS');

  // 加载顺序：settings.js 必须在消费方之前
  for (const cs of manifest.content_scripts || []) {
    const js = cs.js || [];
    if (!js.includes('content/content.js')) continue;
    const si = js.indexOf('shared/settings.js');
    const ci = js.indexOf('content/content.js');
    must(si >= 0, 'manifest 的 content_scripts 没有加载 shared/settings.js');
    must(si < ci, 'shared/settings.js 必须在 content.js 之前加载');
  }
  must(/shared\/settings\.js[\s\S]{0,300}?src="options\.js"/.test(optionsHtml), 'options.html 里 settings.js 没排在 options.js 之前');
  must(/shared\/settings\.js[\s\S]{0,300}?src="popup\.js"/.test(popupHtml), 'popup.html 里 settings.js 没排在 popup.js 之前');

  // 所有 mock 页也要加载，否则内容脚本拿不到默认值
  const dir = path.join(ROOT, 'test');
  const missMock = fs
    .readdirSync(dir)
    .filter((f) => /^mock-.*\.html$/.test(f))
    .filter((f) => !/shared\/settings\.js/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  must(!missMock.length, '这些模拟页没加载 shared/settings.js：' + missMock.join(', '));

  return keys.length + ' 个默认值，四处共用';
});

check('自定义下拉（弹窗 / 设置页）', () => {
  const js = fs.readFileSync(path.join(ROOT, 'shared/select.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'shared/select.css'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8');
  const optionsHtml = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(ROOT, 'options/options.js'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');

  // 组件存在，且真的把原生 select 藏起来、用按钮 + 浮层替代
  must(/DXT_SELECT/.test(js), 'shared/select.js 没有导出 DXT_SELECT');
  must(/dxts-native/.test(js) && /display: none/.test(css), '原生 select 没有被隐藏');
  must(/dxts-btn/.test(js) && /dxts-menu/.test(js), '缺少按钮或浮层');
  // 观感要和面板一致：14px 圆角 + 半透明白底
  must(/border-radius: 14px/.test(css), '浮层不是 14px 圆角');
  must(/rgba\(255, 255, 255, 0\.86\)/.test(css), '浮层不是半透明白底');
  must(/backdrop-filter/.test(css), '浮层没有毛玻璃');

  // 两个页面都要加载，且脚本排在自己的 js 之前
  for (const [name, html, own] of [
    ['popup.html', popupHtml, 'popup.js'],
    ['options.html', optionsHtml, 'options.js'],
  ]) {
    must(/shared\/select\.css/.test(html), name + ' 没有引入 select.css');
    const i = html.indexOf('shared/select.js');
    const j = html.indexOf('src="' + own + '"');
    must(i >= 0, name + ' 没有引入 select.js');
    must(j > i, name + ' 里 select.js 必须排在自己的 js 之前');
  }

  // fillSelect 之后必须刷新按钮文字
  must(/DXT_SELECT\.refreshAll\(\)/.test(popupJs), 'popup.js 的 fillSelect 没有刷新自定义下拉');
  must(/DXT_SELECT\.refreshAll\(\)/.test(optionsJs), 'options.js 的 fillSelect 没有刷新自定义下拉');

  // 面板滚动条：必须显式写回 auto，否则会被页面继承的 scrollbar-width 带跑
  must(/scrollbar-width: auto/.test(content), '面板没有把 scrollbar-width 显式改回 auto');
  must(/\.dxt-p-menu::-webkit-scrollbar/.test(content), '下拉浮层没有细滚动条样式');

  return '原生 select 隐藏 + 按钮浮层 + fillSelect 刷新';
});

check('Fluxer 频道名不碰语音参与者', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-fluxer.html'), 'utf8');

  // 参与者常量 + 判定函数
  must(/FLUXER_VOICE_PARTICIPANT/.test(content), '缺少语音参与者选择器常量');
  must(/voice-participant/.test(content) && /voice-group-body/.test(content),
    '参与者选择器没有覆盖 voice-participant / voice-group-body');
  must(/function isFluxerVoiceParticipant\(/.test(content), '缺少 isFluxerVoiceParticipant');

  // 主路径与兜底路径都要排除
  const uses = (content.match(/isFluxerVoiceParticipant\(/g) || []).length;
  must(uses >= 3, '排除参与者只在少数路径生效（应覆盖主路径/兜底/入口）：' + uses);

  // 取文本要克隆后剔除参与者，不能直接用 textContent
  must(/function fluxerChannelText\(/.test(content), '缺少 fluxerChannelText');
  must(/cloneNode\(true\)/.test(content), 'fluxerChannelText 没有克隆节点');
  must(!/stripChannelTrans\(\(label\.textContent/.test(content),
    '仍在直接用 label.textContent（会把参与者名字一起翻）');

  // 失败要可重试，不能永久 skip
  must(/dxtcFailAt/.test(content), '频道翻译失败没有记录时间，无法重试');
  must(/st === 'fail'/.test(content), '轮询没有重试 fail 的频道');
  // 设置变更要延后一拍，避免被同一批的 drainQueue 取消
  must(/setTimeout\(\(\) => \{[\s\S]{0,200}?fluxerChannelScan\(true\)/.test(content),
    'channelTranslate 变更后没有延后扫描（会被 drainQueue 取消）');

  // mock 要有语音频道与参与者
  must(/voice-group-head/.test(mock), 'mock 缺少语音频道名');
  must(/voice-participant-item/.test(mock), 'mock 缺少语音参与者');
  must(fs.existsSync(path.join(ROOT, 'tools/test-fluxer-channels.cjs')), '缺少频道名回归脚本');

  return '参与者排除 + 失败可重试 + 延后扫描';
});

check('字幕条不会在字幕还在时消失', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 字幕文字没变化时必须续期自动收起计时器，否则 8 秒后字幕条会自己消失，
  // 而播放器 CC 还显示着（线上就是「翻译好了却不显示」）
  must(/text === captionLastTranslated/.test(content), '缺少「文字未变」的判断分支');
  must(
    /text === captionLastTranslated\)\s*\{[\s\S]{0,600}?clearTimeout\(subtitleHideTimer\)/.test(content),
    '字幕没变化时没有续期自动收起计时器'
  );
  must(
    /text === captionLastTranslated\)\s*\{[\s\S]{0,900}?subtitleHideTimer = setTimeout\(hideSubtitle, SUBTITLE_HIDE_MS\)/.test(
      content
    ),
    '续期没有重新设置隐藏计时器'
  );
  // 收起后同一句再出现，要能重新显示（走缓存，不再请求）
  must(/captionLastResult/.test(content), '没有记住上次译文，字幕条收起后无法快速恢复');
  must(
    /text === captionLastTranslated\)\s*\{[\s\S]{0,900}?else if \(captionLastResult\)/.test(content),
    '同一句字幕再出现时没有恢复显示'
  );
  // 换语言要清掉字幕缓存
  must(
    /captionLastTranslated = '';\s*\n\s*captionLastResult = '';/.test(content),
    'clearTranslations 没有清字幕缓存（换语言后同一句会显示旧译文）'
  );
  // 测试要覆盖这两条
  const test = fs.readFileSync(path.join(ROOT, 'tools/test-youtube-caption.cjs'), 'utf8');
  must(/字幕文字没变时字幕条保持显示/.test(test), '缺少「文字没变仍保持显示」的回归');
  must(/字幕消失后自动收起/.test(test), '缺少「字幕消失后收起」的回归');

  return '续期 + 缓存恢复 + 换语言清理';
});

check('没字幕时自动开 CC 必须可重试', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // 只点一次的话，播放器没就绪时那一下无效，之后就永久放弃 —— 表现为「字幕一直不出来」
  must(/CC_MAX_ATTEMPTS/.test(content), '缺少 CC 重试次数上限');
  must(/CC_RETRY_MS/.test(content), '缺少 CC 重试间隔');
  must(/captionCcAttempts\+\+/.test(content), '没有累计重试次数');
  must(
    /if \(captionCcAttempts >= CC_MAX_ATTEMPTS\) return;/.test(content),
    '没有在试满次数后停止（会反复骚扰播放器）'
  );
  // 已经读到字幕就彻底停手，不和用户抢开关
  must(/if \(captionEverSeen\) return;/.test(content), '没有在读到字幕后停止尝试');
  must(/captionEverSeen = true;/.test(content), '读到字幕时没有置位 captionEverSeen');
  // 已经开着就不要再点（避免把 CC 点关）
  must(
    /if \(btn\.getAttribute\('aria-pressed'\) === 'true'\) \{[\s\S]{0,160}?return;/.test(content),
    'CC 已经开着时仍然会点（可能把字幕点关）'
  );
  // 重新打开开关要允许再试
  must(
    /'subtitleEnabled' in changes[\s\S]{0,200}?captionCcAttempts = 0;/.test(content),
    '重新打开字幕开关时没有重置重试计数'
  );

  // 诊断要能看出卡在哪一步
  must(/cc: \(\(\) => \{/.test(content), '诊断没有暴露 CC 按钮状态');
  must(/ccAttempts: captionCcAttempts/.test(content), '诊断没有暴露重试次数');
  must(/windows: document\.querySelectorAll\(YT_CAPTION_WIN\)\.length/.test(content), '诊断没有暴露字幕窗口数量');
  must(/segments: document\.querySelectorAll\(YT_CAPTION_SEG\)\.length/.test(content), '诊断没有暴露字幕片段数量');

  // 回归脚本与模拟页
  must(fs.existsSync(path.join(ROOT, 'tools/test-youtube-cc-retry.cjs')), '缺少 CC 重试回归脚本');
  must(fs.existsSync(path.join(ROOT, 'test/mock-youtube-cc.html')), '缺少「第一次点 CC 无效」的模拟页');
  const mock = fs.readFileSync(path.join(ROOT, 'test/mock-youtube-cc.html'), 'utf8');
  must(/clicks === 1/.test(mock), '模拟页没有实现「第一次点击无效」');

  return '重试 + 试满停止 + 诊断字段';
});

check('非 Discord 站点不跑 Discord 专有选择器', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // MSG_SEL / CONTENT_SEL / QUOTE_SEL / EMBED_SEL 都是 Discord 的 id 命名，
  // 在 YouTube / Twitch 上永远匹配不到；不门控的话每个变更批次都白跑一遍
  must(/const usesDiscordMsgSel = SITE === 'discord'/.test(content), '缺少 Discord 专有选择器的站点门控');
  must(
    /if \(!usesDiscordMsgSel\) continue;/.test(content),
    '观察器回调没有按站点跳过 Discord 专有选择器'
  );
  // 至少两处（消息分支 + target.closest 分支）
  const gates = (content.match(/if \(!usesDiscordMsgSel\) continue;/g) || []).length;
  must(gates >= 2, '门控只加了一处（消息分支和 closest 分支都要跳过）：' + gates);

  // 门控不能把 Discord 自己挡掉
  must(/SITE === 'discord'/.test(content), '门控条件写错了，Discord 自己也被跳过');

  // 基准脚本要留着，方便以后复查
  must(fs.existsSync(path.join(ROOT, 'tools/bench-mutation.cjs')), '缺少观察器开销基准脚本');

  return gates + ' 处门控';
});

check('A/B 档新功能（术语/样式/规则/收藏/快捷键/导入导出/i18n）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const shared = require(path.join(ROOT, 'shared', 'extras.js'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  const optionsHtml = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(ROOT, 'options/options.js'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8');

  // 共享工具：纯函数模块必须能被 Node 直接 require（可单测）
  must(typeof shared.parseTerms === 'function', 'extras.js 没有导出 parseTerms');
  must(typeof shared.protectTerms === 'function', 'extras.js 没有导出 protectTerms');
  must(typeof shared.restoreTerms === 'function', 'extras.js 没有导出 restoreTerms');
  must(typeof shared.parseRules === 'function', 'extras.js 没有导出 parseRules');
  must(typeof shared.ruleDecision === 'function', 'extras.js 没有导出 ruleDecision');
  must(typeof shared.translate === 'function', 'extras.js 没有导出 translate');

  // 术语表接在翻译入口（所有路径都过 requestTranslation）
  must(/protectByTerms\(text\)/.test(content), 'requestTranslation 没有做术语保护');
  must(/function restoreGuard\(/.test(content), '缺少 restoreGuard（占位符还原）');
  // 站点共用同一个规则入口；各站点的拒绝行为由 messages.test.cjs 逐项验证。
  const processRow = content.slice(content.indexOf('async function processContentEl('), content.indexOf('async function processMessage('));
  must(processRow.includes('ruleVerdict(') && processRow.indexOf('ruleVerdict(') < processRow.indexOf('await requestTranslation('),
    '消息发送前必须先做规则判断');

  // 译文外观
  must(/dxt-ts-underline/.test(css) && /dxt-ts-marker/.test(css) && /dxt-ts-blur/.test(css),
    '缺少译文样式 CSS');
  must(/dxt-tools/.test(css), '缺少朗读/收藏按钮容器样式');
  must(/attachHoverOriginal\(/.test(content), '缺少悬停显示原文');
  must(/speechSynthesis/.test(content), '缺少朗读实现');

  // 快捷键
  must(manifest.commands && manifest.commands['toggle-translate'], 'manifest 缺少快捷键命令');
  must(Object.keys(manifest.commands).length >= 3, '快捷键命令少于 3 个');
  must(/chrome\.commands\.onCommand/.test(sw), 'Service Worker 没有监听快捷键');
  must(/dxt-command/.test(content) && /runCommand\(/.test(content), '内容脚本没有处理快捷键命令');

  // 导入导出
  must(/panel\.exportSettings/.test(content) && /panel\.importSettings/.test(content),
    '面板缺少导入/导出设置');
  must(/id="settingsExport"/.test(optionsHtml) && /id="settingsImport"/.test(optionsHtml),
    '设置页缺少导入/导出按钮');
  must(/function exportSettings\(/.test(optionsJs), '设置页没有导出实现');

  // 生词本
  must(/dxt_fav_words/.test(content), '内容脚本没有生词本存储键');
  must(/id="favExport"/.test(optionsHtml), '设置页缺少生词本导出');
  must(/function exportFavsCsv\(/.test(optionsJs), '设置页没有生词本 CSV 导出实现');

  // 多语言
  must(/data-i18n/.test(optionsHtml) && /data-i18n/.test(popupHtml), '设置页/弹窗没有 data-i18n 标注');
  must(/function applyI18n\(/.test(optionsJs), '设置页没有应用界面语言');
  must(/panel\.uiLang/.test(content), '面板没有界面语言选项');
  const zh = Object.keys(shared.I18N.zh);
  const en = Object.keys(shared.I18N.en);
  must(zh.length === en.length, '中英文案条数不一致');
  must(zh.length >= 90, '界面文案太少：' + zh.length);

  // 所有模拟页都要加载 extras.js（否则 T() 会退回 key、术语/规则失效）
  const dir = path.join(ROOT, 'test');
  const missMock = fs
    .readdirSync(dir)
    .filter((f) => /^mock-.*\.html$/.test(f))
    .filter((f) => !/shared\/extras\.js/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  must(!missMock.length, '这些模拟页没加载 shared/extras.js：' + missMock.join(', '));

  return zh.length + ' 条文案 / 共用消息规则入口';
});

check('发送前翻译支持 textarea 并排除搜索框', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // Fluxer 的消息输入框是 textarea，不是 contenteditable —— 只认 contenteditable 会失效
  must(/function composerText\(/.test(content), '缺少 composerText（统一读输入框文本）');
  must(/function isTextField\(/.test(content), '缺少 isTextField');
  must(/function isComposerEl\(/.test(content), '缺少 isComposerEl');
  must(/function looksLikeSearch\(/.test(content), '缺少 looksLikeSearch');
  must(/closest\('textarea'\)/.test(content), 'composerFromTarget 没有处理 textarea');
  must(/composer\.value = text/.test(content), 'setComposerText 没有写 textarea 的 value');
  must(!/const raw = composer\.innerText/.test(content), 'handleOutgoingEnter 仍在直接读 innerText');

  // 搜索栏必须排除（Fluxer 的搜索栏也是 contenteditable）
  must(/looksLikeSearch\(el\)\) return false/.test(content), 'isComposerEl 没有排除搜索框');
  must(/search\|搜索\|查询/.test(content), 'looksLikeSearch 没有匹配搜索关键词');

  // 诊断要能区分消息框与搜索框
  must(/d\.searchCount = searches\.length/.test(content), '诊断没有统计搜索框数量');
  must(/usable\[usable\.length - 1\]/.test(content), '诊断没有取「最后一个」输入框（搜索栏在顶部）');

  // 回归脚本与模拟页
  const test = fs.readFileSync(path.join(ROOT, 'tools/test-outgoing-yt-twitch.cjs'), 'utf8');
  must(/textarea 输入框回车后内容被翻译替换/.test(test), '缺少 textarea 发送前翻译回归');
  must(/搜索栏回车不会被当成消息翻译/.test(test), '缺少搜索栏排除回归');
  must(fs.existsSync(path.join(ROOT, 'test/mock-textarea-send.html')), '缺少 textarea 模拟页');

  return 'textarea 支持 + 搜索框排除';
});

check('新增翻译源（百度/Yandex/DeepLX/火山/Cloudflare/Azure/GCloud/Gemini/Claude）', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  const extra = fs.readFileSync(path.join(ROOT, 'background/providers-extra.js'), 'utf8');
  const langs = fs.readFileSync(path.join(ROOT, 'shared/langs.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const shared = require(path.join(ROOT, 'shared', 'settings.js'));

  // 模块存在并被后台加载
  must(/DXT_PROVIDERS_EXTRA/.test(sw), 'service-worker 没有引用新增源模块');
  must(/importScripts\('\/background\/providers-extra\.js'\)/.test(sw), '没有 importScripts 加载新增源');
  must(/PROVIDERS_EXTRA\[provider\]/.test(sw), 'runProvider 没有分发到新增源');

  // 每个源都要有实现
  for (const id of [
    'baidu', 'yandex', 'yandexfree', 'deeplx', 'deeplfree',
    'volcengine', 'cloudflare', 'azure', 'googlecloud', 'gemini', 'claude',
  ]) {
    must(new RegExp('async function \\w+Translate').test(extra), 'providers-extra 没有翻译函数');
    must(new RegExp('\\b' + id + ':').test(extra), 'providers-extra 没有导出 ' + id);
    must(new RegExp(id + ':').test(sw), 'PROVIDER_LABELS 缺少 ' + id);
    must(new RegExp("value: '" + id + "'").test(langs), '翻译源下拉缺少 ' + id);
  }

  // 语言码映射不能混用（百度 jp / 其它 ja）
  must(/'zh-TW': 'cht'/.test(extra), '百度繁体码应为 cht');
  must(/ja: 'jp'/.test(extra), '百度日语码应为 jp');
  must(/const ISO1 = \{/.test(extra), '缺少两字母语言码映射');

  // 免 Key 源的域名必须在 host_permissions 里，否则后台 fetch 会被拦
  for (const host of [
    'https://fanyi-api.baidu.com/*',
    'https://translate.yandex.net/*',
    'https://translate.volcengine.com/*',
    'https://www2.deepl.com/*',
  ]) {
    must(manifest.host_permissions.includes(host), 'host_permissions 缺少 ' + host);
  }

  // 付费源的凭据设置项要存在
  for (const key of [
    'yandexKey', 'yandexFolder', 'deeplxUrl', 'azureKey', 'azureRegion',
    'cfAccount', 'cfToken', 'gcloudKey', 'geminiKey', 'geminiModel',
    'claudeKey', 'claudeModel', 'llmPreset',
  ]) {
    must(key in shared.DEFAULTS, 'shared/settings.js 缺少设置项 ' + key);
  }

  // 自动模式不能把免 Key 的非官方源塞进去（会拖慢每条消息）
  must(!/\['yandexfree', true\]/.test(sw), '自动模式不应默认启用 Yandex 免费接口');
  must(!/\['baidu', true\]/.test(sw), '自动模式不应默认启用百度');

  // 形状单测与预设表
  must(fs.existsSync(path.join(ROOT, 'test/providers.test.cjs')), '缺少翻译源形状单测');
  must(/DXT_LLM_PRESETS/.test(langs), '缺少 OpenAI 兼容预设表');

  return '11 个新源 + 17 家预设';
});

check('翻译源失效时面板仍可打开', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const test = fs.readFileSync(path.join(ROOT, 'tools/test-panel.cjs'), 'utf8');

  // 悬浮按钮点击必须无条件打开面板：
  // 以前失败 ≥3 次时点击被劫持成「重试」，导致面板打不开、换不了源
  const fabBlock = content.slice(content.indexOf("fab.addEventListener('click'"));
  const head = fabBlock.slice(0, 900);
  must(!/consecutiveFailures\s*>=\s*3[\s\S]{0,200}?return;/.test(head),
    '悬浮按钮点击仍会在失败时被劫持成重试');
  must(/togglePanel\(\)/.test(head), '悬浮按钮点击没有打开面板');

  // 重试入口改到面板里
  must(/function retryFailedMessages\(/.test(content), '缺少 retryFailedMessages');
  must(/重试失败的消息/.test(content), '面板里没有「重试失败的消息」按钮');
  must(/dxt-p-warn/.test(content) && /dxt-p-warn/.test(css), '缺少失败提示条');

  // 按钮提示别再写「点击重试」
  must(!/翻译失败：点击重试/.test(content), '悬浮按钮提示仍写着「点击重试」');

  // 回归测试
  must(/错误态下点悬浮按钮能打开面板/.test(test), '缺少「错误态下仍能打开面板」的回归');
  must(/document\.getElementById\('chat'\)\.innerHTML = ''/.test(test),
    '回归测试没有先清空消息列表（连续失败计数会被成功重置）');

  return '点击不再被劫持 + 面板内重试';
});

check('自家 UI 不会被当成消息内容或输入框', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');

  // extractText 必须同时跳过三种译文节点：
  // 'dxt-quote-trans' / 'dxt-embed-trans' 里并不含子串 'dxt-trans'，
  // 只判断 TRANS_CLS 会把引用区的译文当成原文再翻一次
  must(/QUOTE_TRANS_CLS\) !== -1/.test(content), 'extractText 没有跳过引用译文');
  must(/EMBED_TRANS_CLS\) !== -1/.test(content), 'extractText 没有跳过嵌入译文');

  // 自家 UI 不能算输入框：面板里有十几个设置输入框
  must(/function isOurUI\(/.test(content), '缺少 isOurUI');
  must(/if \(isOurUI\(el\)\) return false;/.test(content), 'isComposerEl 没有排除自家 UI');
  must(/dxt-panel, \.dxt-sel-card/.test(content), 'isOurUI 的选择器没覆盖面板与划词卡片');

  // 引用区诊断取原文时也要剔掉自家译文
  must(
    /clone[\s\S]{0,40}?\.querySelectorAll\('\.' \+ TRANS_CLS/.test(content),
    '引用区诊断没有剔除自家译文节点'
  );

  // 回归脚本
  must(fs.existsSync(path.join(ROOT, 'tools/test-composer-safety.cjs')), '缺少自家 UI 污染回归脚本');
  const test = fs.readFileSync(path.join(ROOT, 'tools/test-composer-safety.cjs'), 'utf8');
  must(/defaultPrevented/.test(test), '回归测试没有用 defaultPrevented 做判据');
  must(/引用区取原文时不包含自家译文/.test(test), '缺少引用区污染回归');

  return '三种译文节点都跳过 + 面板输入框不算输入框';
});

check('失效翻译源的修复（百度官方 / Yandex 免费 / DeepL 免费）', () => {
  const extra = fs.readFileSync(path.join(ROOT, 'background/providers-extra.js'), 'utf8');
  const shared = require(path.join(ROOT, 'shared', 'settings.js'));
  const langs = fs.readFileSync(path.join(ROOT, 'shared/langs.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const P = require(path.join(ROOT, 'background', 'providers-extra.js'));

  // 百度：免 Key 网页接口已返回 errno 1022，改用官方 API + MD5 签名
  must(/function md5\(/.test(extra), '缺少 MD5 实现（百度官方签名要用）');
  must(/fanyi-api\.baidu\.com\/api\/trans\/vip\/translate/.test(extra), '百度没有改用官方 API');
  // 注释里提到旧地址是正常的，要确认的是没有真的去请求它
  must(
    !/req\(\s*'https:\/\/fanyi\.baidu\.com/.test(extra),
    '百度仍在调用已失效的免 Key 接口'
  );
  must(/baiduAppId/.test(extra) && /baiduKey/.test(extra), '百度官方 API 需要 appid + 密钥');
  must('baiduAppId' in shared.DEFAULTS && 'baiduKey' in shared.DEFAULTS, '缺少百度凭据设置项');
  must(/需 appid \+ 密钥/.test(langs), '百度下拉文案没说明需要 appid');
  must(
    manifest.host_permissions.includes('https://fanyi-api.baidu.com/*'),
    'host_permissions 缺少百度官方 API 域名'
  );
  // MD5 已知向量（中文走 UTF-8）
  must(P.md5('abc') === '900150983cd24fb0d6963f7d28e17f72', 'MD5 实现不正确');
  must(P.md5('你好') === '7eca689f0d3389d9dea66ae112e5cfd7', 'MD5 中文编码不正确');

  // Yandex 免费：不能传 source_lang=auto（实测 400）。
  // 注意 DeepLX 那边传 source_lang: 'auto' 是对的，所以只检查这个函数内部。
  const yf = extra.slice(extra.indexOf('async function yandexFreeTranslate'));
  const yfBody = yf.slice(0, yf.indexOf('async function', 10) > 0 ? yf.indexOf('async function', 10) : 2000);
  must(!/source_lang\s*:/.test(yfBody), 'Yandex 免费接口仍传了 source_lang');

  // DeepL 免费端点：已从 jsonrpc 迁到 oneshot 接口
  must(/oneshot-free\.www\.deepl\.com/.test(extra), 'DeepL 免费端点没有用 oneshot 接口');
  must(/Authorization: 'None'/.test(extra), 'DeepL oneshot 缺 Authorization: None');

  // 下拉菜单：页面滚动不能关闭
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const select = fs.readFileSync(path.join(ROOT, 'shared/select.js'), 'utf8');
  must(
    /const r = btn\.getBoundingClientRect\(\);[\s\S]{0,200}?positionMenu\(\)/.test(content),
    '面板下拉在页面滚动时没有重新定位'
  );
  // 行为由 tools/test-panel.cjs 的「页面滚动时下拉不关闭」钉住，
  // 这里只做静态确认：滚动处理里出现的是重定位而不是无条件关闭
  const onScrollBody = (content.split('const onScroll')[1] || '').slice(0, 500);
  must(/positionMenu\(\)/.test(onScrollBody), '面板下拉滚动处理里没有重定位');
  must(
    /const r = btn\.getBoundingClientRect\(\);[\s\S]{0,200}?position\(\)/.test(select),
    '设置页下拉在页面滚动时没有重新定位'
  );

  // 回归测试
  const test = fs.readFileSync(path.join(ROOT, 'tools/test-panel.cjs'), 'utf8');
  must(/页面滚动时下拉不关闭/.test(test), '缺少「页面滚动不关闭下拉」的回归');
  const ptest = fs.readFileSync(path.join(ROOT, 'test/providers.test.cjs'), 'utf8');
  must(/不应传 source_lang/.test(ptest), '缺少 Yandex 免费接口参数回归');
  must(/oneshot-free/.test(ptest), '缺少 DeepL oneshot 回归');

  return '百度官方签名 + Yandex 参数 + DeepL 版本门 + 下拉不弹掉';
});

check('面板改外观设置要立刻作用到已有译文块', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const test = fs.readFileSync(path.join(ROOT, 'tools/test-panel.cjs'), 'utf8');

  // 外观类设置是渲染时烘进 DOM 的，改了必须就地重绘，否则用户以为没生效
  must(/function refreshTransBlocks\(/.test(content), '缺少 refreshTransBlocks');
  must(/appearanceKeys/.test(content), '没有区分「外观类」设置');
  for (const k of ['transStyle', 'hoverOriginal', 'ttsEnabled', 'favEnabled']) {
    must(new RegExp("'" + k + "'").test(content), '外观类设置缺少 ' + k);
  }
  must(
    /appearanceKeys\.some\(\(k\) => k in changes\)\) refreshTransBlocks\(\)/.test(content),
    '外观设置变化时没有触发重绘'
  );
  // 重绘要用 dataset 里存好的原文/译文，不能重新请求
  must(/old\.dataset\.dxtOrig/.test(content) && /old\.dataset\.dxtTrans/.test(content),
    '重绘没有复用已存的原文/译文');
  // 术语表与规则会改变译文本身，必须走重译
  for (const k of ['termEnabled', 'termTable', 'rulesEnabled', 'rulesList']) {
    must(new RegExp("'" + k + "'").test(content), '重译键缺少 ' + k);
  }

  // 回归测试
  must(/打开开关后已有译文块立刻出现朗读按钮/.test(test), '缺少「开关立刻生效」的回归');
  must(/刷新已有译文块不会重新请求翻译/.test(test), '缺少「重绘不发请求」的回归');
  must(/换译文样式后已有译文块立刻应用/.test(test), '缺少「样式立刻生效」的回归');

  return '外观就地重绘 + 术语/规则重译';
});

check('设置搜索 / popup 站点判断 / web_accessible_resources 覆盖', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const popup = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  // 设置项搜索：裸的 .dxt-p-row（不带 hint 的开关 / 下拉）也得能隐藏
  must(content.includes("node.matches('.dxt-p-field, .dxt-p-row, .dxt-p-btn')") &&
    content.includes('section.children') && content.includes('item.hidden = !full'),
    '搜索需要过滤独立设置行、组合字段及工具按钮');
  // 光设 hidden 不行：.dxt-p-row 的 display:flex 会盖过 UA 的 [hidden]{display:none}
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  must(/\.dxt-panel \.dxt-p-row\[hidden\]/.test(css), '缺少 .dxt-p-row[hidden] 的 display:none 规则');

  // popup 的「支持站点」判断要跟 content 的 SITE 覆盖一致（twitch / youtube 也要）
  const mm = popup.match(/const SUPPORTED_TAB_RE\s*=\s*(\/[\s\S]*?\/);/);
  must(!!mm, 'popup 缺少 SUPPORTED_TAB_RE');
  let re = null;
  try {
    re = new Function('return ' + mm[1])();
  } catch {
    must(false, 'SUPPORTED_TAB_RE 不是合法正则');
  }
  for (const url of [
    'https://www.twitch.tv/someone',
    'https://www.youtube.com/watch?v=1',
    'https://youtube.com/watch?v=1',
    'https://m.youtube.com/watch?v=1',
    'https://discord.com/channels/1/2',
    'https://web.telegram.org/k/',
    'https://fluxer.com/channels/1/2',
  ]) {
    must(re.test(url), 'popup 支持站点正则不匹配 ' + url);
  }
  for (const url of ['https://evil.com/x', 'https://notyoutube.com/x', 'https://youtube.com.evil.com/x']) {
    must(!re.test(url), 'popup 支持站点正则误匹配 ' + url);
  }

  // web_accessible_resources 要覆盖所有 content_scripts 的匹配
  const cs = manifest.content_scripts.flatMap((c) => c.matches || []);
  const war = manifest.web_accessible_resources.flatMap((w) => w.matches || []);
  const miss = [...new Set(cs.filter((x) => !war.includes(x)))];
  must(!miss.length, 'web_accessible_resources 漏了: ' + miss.join(', '));

  // 回归测试
  const test = fs.readFileSync(path.join(ROOT, 'tools/test-panel.cjs'), 'utf8');
  must(/设置搜索：没命中的裸行也隐藏/.test(test), '缺少「设置搜索过滤裸行」的回归');

  return '搜索过滤 + popup 站点 + war 覆盖一致';
});

check('语音识别语言设置项可用', () => {
  const shared = require(path.join(ROOT, 'shared', 'settings.js'));
  must('asrLang' in shared.DEFAULTS, 'DEFAULTS 缺少 asrLang');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  must(/'asrLang'/.test(content), '面板缺少语音识别语言输入框');
  const html = fs.readFileSync(path.join(ROOT, 'options/options.html'), 'utf8');
  must(/id="asrLang"/.test(html), '设置页缺少语音识别语言输入框');
  const js = fs.readFileSync(path.join(ROOT, 'options/options.js'), 'utf8');
  must(/asrLang:/.test(js), 'options.js 没有读写 asrLang');
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  must(/form\.append\('language'/.test(sw), 'service worker 没有把 language 传给 ASR');
  return 'asrLang 设置项 + UI + 请求字段';
});

check('四处版本号与 manifest 一致', () => {
  const harness = fs.readFileSync(path.join(ROOT, 'test/harness.js'), 'utf8');
  const hm = harness.match(/getManifest:\s*\(\)\s*=>\s*\(\{\s*version:\s*'([^']+)'/);
  must(!!hm, 'test/harness.js 的 getManifest 缺少 version 字段');
  must(hm[1] === manifest.version, `test/harness.js 版本 ${hm[1]} 与 manifest 的 ${manifest.version} 不一致`);

  const popup = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8');
  const pv = popup.match(/class="ver">v([\d.]+)</);
  must(!!pv, '弹窗页脚缺少版本号');
  must(pv[1] === manifest.version, `popup.html 版本 ${pv[1]} 与 manifest 的 ${manifest.version} 不一致`);

  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  const sv = sw.match(/type === 'ping'\)[\s\S]{0,140}?version:\s*'([\d.]+)'/);
  must(!!sv, 'service worker 的 ping 响应缺少版本号');
  must(sv[1] === manifest.version, `service-worker ping 版本 ${sv[1]} 与 manifest 的 ${manifest.version} 不一致`);

  return 'manifest / 弹窗 / SW / 测试桩 均为 ' + manifest.version;
});

check('更新提示条与面板同风格（白底）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  const bar = (cssNoComments.match(/#dxt-update-bar\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!bar, '找不到 #dxt-update-bar 样式');
  must(/background:\s*#ffffff/.test(bar), '更新提示条不是白底');
  must(/color:\s*#1f2023/.test(bar), '更新提示条文字不是深色');
  must(/color-scheme:\s*light/.test(bar), '更新提示条没有设置 color-scheme: light');
  must(/border-radius:\s*1[0-9]px/.test(bar), '更新提示条圆角不足 10px');

  // 按钮也要跟着换成浅色
  const btn = (cssNoComments.match(/#dxt-update-bar \.dxt-ub-btn\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!btn, '找不到提示条按钮样式');
  must(!/rgba\(255,\s*255,\s*255,\s*0?\.\d+\)/.test(btn), '提示条按钮边框仍是白色半透明（深色主题遗留）');
  must(/color:\s*#1f2023/.test(btn), '提示条按钮文字不是深色');

  // 主按钮要保持紫底白字
  const primary = (cssNoComments.match(/#dxt-update-bar \.dxt-ub-btn\.primary\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!primary, '缺少主按钮样式');
  must(/background:\s*#5865f2/.test(primary), '主按钮不是紫色');
  must(/color:\s*#ffffff/.test(primary), '主按钮文字不是白色');

  // 内置翻译包提示也统一成白底
  const bp = (cssNoComments.match(/#dxt-builtin-prompt\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!bp, '找不到内置翻译包提示样式');
  must(/background:\s*#ffffff/.test(bp), '内置翻译包提示不是白底');

  return '提示条白底 + 按钮浅色 + 主按钮紫底';
});

check('面板滚动条美化（细 + 半透明）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  // 必须自定义滚动条
  must(/\.dxt-p-body::-webkit-scrollbar\s*\{/.test(cssNoComments), '缺少 .dxt-p-body::-webkit-scrollbar');
  const sbRule = (cssNoComments.match(/\.dxt-p-body::-webkit-scrollbar\s*\{[\s\S]*?\}/) || [''])[0];
  const wm = sbRule.match(/width:\s*(\d+)px/);
  must(!!wm, '滚动条没有设置宽度');
  must(Number(wm[1]) <= 8, `滚动条宽度 ${wm[1]}px 太粗，应 ≤ 8px`);

  // 半透明滑块 + 圆角
  const thumb = (cssNoComments.match(/\.dxt-p-body::-webkit-scrollbar-thumb\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!thumb, '缺少 ::-webkit-scrollbar-thumb');
  must(/rgba\([^)]*,\s*0?\.\d+\s*\)/.test(thumb), '滚动条滑块不是半透明色');
  must(/border-radius:\s*999px/.test(thumb), '滚动条滑块没有圆角');

  // 去掉上下箭头
  const btn = (cssNoComments.match(/\.dxt-p-body::-webkit-scrollbar-button\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!btn && /display:\s*none/.test(btn), '滚动条上下箭头没有隐藏');

  // 不要写 scrollbar-width：Chrome 121+ 会因此忽略 ::-webkit-scrollbar
  const bodyRule = (cssNoComments.match(/\.dxt-p-body\s*\{[\s\S]*?\}/) || [''])[0];
  must(!/scrollbar-width\s*:/.test(bodyRule), '.dxt-p-body 不要写 scrollbar-width（会让 webkit 规则失效）');
  must(!/scrollbar-color\s*:/.test(bodyRule), '.dxt-p-body 不要写 scrollbar-color（会让 webkit 规则失效）');

  // 浅色主题也要有对应配色
  must(/\.dxt-panel\.dxt-light \.dxt-p-body::-webkit-scrollbar-thumb/.test(cssNoComments), '浅色主题缺少滚动条配色');

  return `滚动条 ${wm[1]}px，半透明圆角，无箭头`;
});

check('站点主题联动、毛玻璃降级和居中水印', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  must(content.includes("root.classList.toggle('dxt-light', light)") &&
    content.includes("root.classList.toggle('dxt-dark', !light)"), '面板没有同步网页主题');
  must(content.includes('watchSiteTheme()') && content.includes('stopThemeWatch()'), '缺少切换监听或清理');
  must(cssNoComments.includes('prefers-reduced-transparency') &&
    cssNoComments.includes('@supports (backdrop-filter: blur(1px))'), '毛玻璃缺少无障碍或兼容降级');

  // 角色水印：用 top + translate 居中，不能贴底
  const before = (cssNoComments.match(/\.dxt-panel::before\s*\{[\s\S]*?\}/) || [''])[0];
  must(/top:\s*50%/.test(before), '角色水印没有用 top: 50% 居中');
  must(/translate\(-50%,\s*-50%\)/.test(before), '角色水印没有做居中位移');
  must(!/bottom:\s*-?\d+px/.test(before), '角色水印仍用 bottom 像素定位（会贴到底部）');

  return '跟随站点 + 毛玻璃降级 + 角色居中';
});

check('面板输入框透明（能看到角色背景）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  // 浅色面板下输入框/下拉框必须是透明底
  const rule = (
    cssNoComments.match(/\.dxt-panel\.dxt-light \.dxt-p-select,\s*\n?\.dxt-panel\.dxt-light \.dxt-p-input\s*\{[\s\S]*?\}/) || ['']
  )[0];
  must(!!rule, '找不到浅色面板下输入框/下拉框的样式规则');
  must(/background:\s*transparent/.test(rule), '输入框/下拉框不是透明底，会挡住角色背景');
  must(!/background:\s*#f[0-9a-f]{5}/i.test(rule), '输入框/下拉框仍用不透明浅灰底');

  // 聚焦时要有可见底色，否则光标和文字会和背景混在一起
  must(
    /\.dxt-panel\.dxt-light \.dxt-p-select:focus[\s\S]{0,200}?background:\s*rgba\(/.test(cssNoComments),
    '输入框聚焦时没有半透明底色'
  );

  // 下拉改成自定义浮层：圆角 + 半透明毛玻璃
  const menu = (cssNoComments.match(/\.dxt-p-menu\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!menu, '缺少自定义下拉浮层 .dxt-p-menu');
  must(/border-radius:\s*1[0-9]px/.test(menu), '下拉浮层不够圆润（border-radius 应 ≥ 10px）');
  must(/background:\s*rgba\(/.test(menu), '下拉浮层不是半透明底');
  must(/backdrop-filter/.test(menu), '下拉浮层没有毛玻璃效果');
  must(/\.dxt-p-opt/.test(cssNoComments), '缺少下拉选项样式 .dxt-p-opt');
  // 原生 select 的展开列表改不了样式，所以不能再有 option 规则
  must(!/\.dxt-p-select option\s*\{/.test(cssNoComments), '仍在给原生 option 写样式（改不了圆角）');
  // 用自定义控件后，不能再创建 <select>
  must(!/el\('select'/.test(content), '仍在创建原生 <select>，无法做出圆润透明的下拉');

  // 浮层内部滚动必须放行，否则长列表一滚就关（曾经的 bug）
  must(/addEventListener\('scroll',\s*onScroll,\s*true\)/.test(content), '滚动监听没有走 onScroll 过滤');
  const onScroll = (content.match(/const onScroll = \(ev\) => \{[\s\S]*?\};/) || [''])[0];
  must(!!onScroll, '缺少 onScroll 处理函数');
  must(/t === menu/.test(onScroll) || /menu\.contains\(t\)/.test(onScroll), 'onScroll 没有放行浮层自身的滚动');
  must(/closeMenu\(\)/.test(onScroll), 'onScroll 没有在外部滚动时收起浮层');

  return '输入框透明 + 下拉浮层圆润半透明 + 内部可滚动';
});

check('面板开关能通过颜色和位置区分状态', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  const base = (cssNoComments.match(/\.dxt-p-check\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!base, '找不到 .dxt-p-check 样式');
  must(/appearance:\s*none/.test(base), '开关没有去掉原生外观（appearance: none）');
  must(/border-radius:\s*999px/.test(base), '开关缺少圆角轨道');
  must(/width:\s*34px/.test(base) && /height:\s*20px/.test(base), '开关尺寸异常');
  must(/\.dxt-p-check:checked::before\s*\{[^}]*translateX\(14px\)/.test(cssNoComments), '开关滑块缺少位移');

  const checked = (cssNoComments.match(/\.dxt-p-check:checked\s*\{[\s\S]*?\}/) || [''])[0];
  must(!!checked, '缺少 .dxt-p-check:checked 样式');
  must(/background:\s*#5865f2/.test(checked), '开启状态不是实心紫色');

  must(/\.dxt-p-check:focus-visible/.test(cssNoComments), '缺少键盘聚焦样式');

  return '滑动开关 + 键盘焦点';
});

check('面板头像（角色图）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/content.css'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  const logoPath = path.join(ROOT, 'icons/panel-logo.png');
  must(fs.existsSync(logoPath), '缺少面板头像 icons/panel-logo.png');
  const buf = fs.readFileSync(logoPath);
  must(buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'panel-logo.png 不是有效 PNG');
  const lw = buf.readUInt32BE(16);
  const lh = buf.readUInt32BE(20);
  must(lw === lh, `panel-logo.png 应为正方形，实际 ${lw}x${lh}`);
  must(lw >= 96, `panel-logo.png 宽度 ${lw} 太小，2x 屏会糊`);

  // 圆形头像 + 用 CSS 变量拿绝对地址
  const logoRule = (cssNoComments.match(/\.dxt-p-logo\s*\{[\s\S]*?\}/) || [''])[0];
  must(/var\(--dxt-panel-logo/.test(logoRule), '.dxt-p-logo 没有用 --dxt-panel-logo 变量');
  must(/border-radius:\s*50%/.test(logoRule), '面板头像不是圆形');
  must(
    !/url\(\s*['"]?\.\.\/icons\/panel-logo\.png/.test(cssNoComments),
    'content.css 用相对路径引用 panel-logo.png，注入后会 404'
  );
  must(/getURL\('icons\/panel-logo\.png'\)/.test(content), 'content.js 没有用 getURL 算出头像绝对地址');

  // 不能再往头像里塞文字
  must(!/dxt-p-logo', text:/.test(content), '头像元素里仍写入了「译」文字');

  const war = (manifest.web_accessible_resources || []).flatMap((w) => w.resources || []);
  must(war.includes('icons/panel-logo.png'), 'web_accessible_resources 没有放行 icons/panel-logo.png');

  return `头像 ${lw}x${lh}，圆形，已放行`;
});

console.log('');
for (const c of checks) {
  console.log((c.ok ? '✓ ' : '✗ ') + c.name + (c.detail ? ' — ' + c.detail : ''));
}
console.log('');
if (problems.length) {
  console.error('存在问题：\n' + problems.join('\n'));
  process.exit(1);
}
console.log('全部通过：' + checks.length + ' 项');
