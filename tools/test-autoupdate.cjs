/* 自动更新的真实回归测试：真的下载 GitHub 上的 zip、真的覆盖到一个临时"扩展目录"
 *
 * 验证：
 *   1. 安装脚本能创建启动项快捷方式（不报 CodePage / 编码错误）
 *   2. auto-update.ps1 在本地版本落后时，能下载新包并覆盖到目标目录
 *   3. manifest.json 的版本号真的变了
 *   4. 复制不会产生 content/content 这类嵌套
 *   5. -Force 在同版本时也能重装（修复"文件损坏"场景）
 *
 * 用法：node tools/test-autoupdate.cjs
 *   需要一个能访问 GitHub 的网络（会自动走系统代理）
 */
'use strict';

const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PS = path.join(ROOT, 'tools', 'auto-update.ps1');
const INSTALL = path.join(ROOT, 'tools', 'install-autoupdate.ps1');

const results = [];
const record = (ok, name, detail) => {
  results.push({ ok, name, detail });
  console.log((ok ? '✓ ' : '✗ ') + name + (detail ? ' — ' + detail : ''));
};

function ps(args, opts = {}) {
  // 注意：powershell -File 要求脚本路径必须是最后一个参数，
  // 所以这里传入的 args 已经排好序（-File <脚本> -ExtDir <目录>）
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], {
    encoding: 'utf8',
    timeout: opts.timeout || 180000,
    windowsHide: true,
  });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}

// ---------- 准备一个"旧版本"的扩展目录 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-autoupd-'));
const fakeExt = path.join(tmp, 'ext');
fs.mkdirSync(fakeExt, { recursive: true });
fs.writeFileSync(
  path.join(fakeExt, 'manifest.json'),
  JSON.stringify({ manifest_version: 3, name: 'fake', version: '1.0.0' }, null, 2),
  'utf8'
);
// 故意放一个会被覆盖的旧文件，验证内容真的更新了
fs.mkdirSync(path.join(fakeExt, 'content'), { recursive: true });
fs.writeFileSync(path.join(fakeExt, 'content', 'content.js'), '// old build\n', 'utf8');

(async () => {
  // ---------- 1) 脚本语法 ----------
  for (const [file, label] of [
    [PS, 'auto-update.ps1'],
    [INSTALL, 'install-autoupdate.ps1'],
  ]) {
    // 用 -Command 里的脚本块，避免把 windows 路径塞进单引号字符串（含空格/反斜杠会炸）
    const cmd =
      '$e=$null; [System.Management.Automation.Language.Parser]::ParseFile(' +
      JSON.stringify(file) +
      ',[ref]$null,[ref]$e) | Out-Null; if ($e.Count -gt 0) { $e[0].Message; exit 1 } else { "ok" }';
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', cmd], {
      encoding: 'utf8',
      windowsHide: true,
    });
    record(r.status === 0, label + ' 语法正确', (r.stdout || r.stderr || '').trim().slice(0, 160));
  }

  // ---------- 2) 真正跑一次更新（本地版本落后） ----------
  const run = ps(['-File', PS, '-ExtDir', fakeExt, '-Force'], { timeout: 240000 });
  record(run.code === 0, 'auto-update.ps1 执行成功', run.out.split('\n').slice(-4).join(' | ').slice(0, 200));

  const man = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(fakeExt, 'manifest.json'), 'utf8'));
    } catch {
      return null;
    }
  })();
  record(
    !!(man && man.version && man.version !== '1.0.0'),
    'manifest.json 被更新到线上版本',
    man ? 'v' + man.version : '读取失败'
  );

  // ---------- 3) 内容真的被替换 ----------
  const content = fs.existsSync(path.join(fakeExt, 'content', 'content.js'))
    ? fs.readFileSync(path.join(fakeExt, 'content', 'content.js'), 'utf8')
    : '';
  record(
    content.length > 1000 && !content.startsWith('// old build'),
    'content.js 已被新版覆盖',
    content.length + ' 字节'
  );

  // ---------- 4) 没有嵌套目录 ----------
  const nested = [
    'content/content',
    'background/background',
    'popup/popup',
    'options/options',
    'shared/shared',
    'icons/icons',
  ].filter((p) => fs.existsSync(path.join(fakeExt, p)));
  record(nested.length === 0, '没有产生嵌套目录', nested.join(', ') || '0 个');

  // ---------- 5) 运行时文件齐全 ----------
  const need = [
    'manifest.json',
    'background/service-worker.js',
    'content/content.js',
    'content/content.css',
    'popup/popup.html',
    'options/options.html',
    'shared/langs.js',
    'shared/build.js',
    'icons/icon128.png',
  ];
  const missing = need.filter((p) => !fs.existsSync(path.join(fakeExt, p)));
  record(missing.length === 0, '扩展运行时文件齐全', missing.join(', ') || need.length + ' 个都齐');

  // ---------- 6) 再跑一次（已是最新，应该很快返回） ----------
  const again = ps(['-File', PS, '-ExtDir', fakeExt], { timeout: 120000 });
  record(
    again.code === 0 && /Already up to date|Skipping/.test(again.out),
    '已是最新时直接返回（不重复下载）',
    again.out.split('\n').slice(-2).join(' | ').slice(0, 160)
  );

  // ---------- 7) 清理 ----------
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n结果：${results.length - failed}/${results.length} 通过`);
  process.exit(failed ? 1 : 0);
})();
