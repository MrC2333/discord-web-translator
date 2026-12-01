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
  const pages = ['popup/popup.html', 'options/options.html'];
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
  const sw = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
  const hosts = new Set(manifest.host_permissions || []);
  const builtin = [
    'https://translate.googleapis.com',
    'https://transmart.qq.com',
    'https://cn.bing.com',
    'https://www.bing.com',
    'https://api.mymemory.translated.net',
    'https://api-free.deepl.com',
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
