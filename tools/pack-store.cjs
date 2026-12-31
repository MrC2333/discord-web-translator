/* 生成「商店版」上架包（Microsoft Edge 加载项 / Chrome 应用商店通用）
 *
 * 与 GitHub Release 的自托管包不同，商店版只包含运行时文件，并且会：
 *   1. 把 shared/build.js 的 store 改成 true（关闭自更新提示、关闭 zip 下载）
 *   2. 从 manifest 移除 downloads 权限（商店版用不到，少一个权限少一轮问询）
 *   3. 从 host_permissions 移除 GitHub 相关域名（不再请求 GitHub）
 *
 * 用法：
 *   node tools/pack-store.cjs                 # 产出 dist-store/discord-translator-store-<ver>.zip
 *   node tools/pack-store.cjs --keep          # 保留解包目录，方便人工检查
 *   node tools/pack-store.cjs --store-url URL # 写入商店详情页地址（上架后回填）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist-store');

const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}
const KEEP = args.includes('--keep');
const STORE_URL = arg('store-url', '');

/* 只打这些进去：manifest 引用的运行时目录 + 图标 */
const INCLUDE = [
  'manifest.json',
  'background',
  'content',
  'offscreen',
  'popup',
  'options',
  'shared',
  'icons',
];
/* icons/preview.png 只用于 README，不必进包 */
const SKIP_FILES = new Set(['icons/preview.png']);

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const VERSION = manifest.version;
const NAME = `discord-translator-store-${VERSION}`;
const STAGE = path.join(OUT_DIR, NAME);
const ZIP = path.join(OUT_DIR, NAME + '.zip');

/* ---------------- 极简 zip 写入器（不依赖外部库） ---------------- */
function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })());
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function dosTime(d) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f);
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

function makeZip(entries) {
  // entries: [{ name, data }]
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const { time, date } = dosTime(now);

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8');
    const comp = zlib.deflateRawSync(e.data, { level: 9 });
    const crc = crc32(e.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(0, 38); // external attrs
    cd.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cd, nameBuf]));

    offset += local.length + nameBuf.length + comp.length;
  }

  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, end]);
}

/* ---------------- 复制运行时文件 ---------------- */
function walk(rel, out) {
  const abs = path.join(ROOT, rel);
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(abs)) {
      if (name.startsWith('.')) continue;
      walk(path.join(rel, name), out);
    }
    return;
  }
  const norm = rel.replace(/\\/g, '/');
  if (SKIP_FILES.has(norm)) return;
  out.push({ rel: norm, abs });
}

fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

const files = [];
for (const inc of INCLUDE) walk(inc, files);

/* manifest：去 downloads、去 GitHub 域名 */
const storeManifest = JSON.parse(JSON.stringify(manifest));
storeManifest.permissions = (storeManifest.permissions || []).filter((p) => p !== 'downloads');
storeManifest.host_permissions = (storeManifest.host_permissions || []).filter(
  (h) => !/github\.com|api\.github\.com/i.test(h)
);

/* shared/build.js：写入 store 标记 */
function storeBuildJs() {
  const src = fs.readFileSync(path.join(ROOT, 'shared/build.js'), 'utf8');
  const out = src
    .replace(/store:\s*false,\s*\/\/\s*@dxt-store-flag/, 'store: true, // @dxt-store-flag')
    .replace(/storeUrl:\s*'[^']*'/, `storeUrl: '${STORE_URL}'`);
  if (!/store:\s*true,\s*\/\/\s*@dxt-store-flag/.test(out)) {
    throw new Error('shared/build.js 里找不到 store 标记（@dxt-store-flag），构建标记改写失败');
  }
  return Buffer.from(out, 'utf8');
}

const entries = [];
for (const f of files) {
  let data;
  if (f.rel === 'manifest.json') data = Buffer.from(JSON.stringify(storeManifest, null, 2) + '\n', 'utf8');
  else if (f.rel === 'shared/build.js') data = storeBuildJs();
  else data = fs.readFileSync(f.abs);

  entries.push({ name: f.rel, data });
  const dest = path.join(STAGE, f.rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
}

/* ---------------- 上架前自检 ---------------- */
const problems = [];
function check(cond, msg) {
  if (!cond) problems.push(msg);
}

check(storeManifest.manifest_version === 3, 'manifest_version 不是 3');
check(!(storeManifest.permissions || []).includes('downloads'), '商店版仍带 downloads 权限');
check(
  !(storeManifest.host_permissions || []).some((h) => /github/i.test(h)),
  '商店版仍声明 GitHub 域名'
);
check(storeManifest.content_scripts[0].js[0] === 'shared/build.js', '内容脚本没有先加载 shared/build.js');

const have = new Set(entries.map((e) => e.name));
for (const cs of storeManifest.content_scripts || []) {
  for (const f of [...(cs.js || []), ...(cs.css || [])]) check(have.has(f), `内容脚本缺少文件 ${f}`);
}
for (const f of Object.values(storeManifest.icons || {})) check(have.has(f), `图标缺失 ${f}`);
if (storeManifest.background?.service_worker) {
  check(have.has(storeManifest.background.service_worker), '缺少 service worker');
}
if (storeManifest.action?.default_popup) {
  check(have.has(storeManifest.action.default_popup), '缺少 popup');
}
if (storeManifest.options_page) check(have.has(storeManifest.options_page), '缺少 options 页');
if (storeManifest.permissions.includes('offscreen')) {
  for (const f of ['offscreen/offscreen.html', 'offscreen/offscreen.js', 'shared/audio.js']) {
    check(have.has(f), `标签页音频采集缺少文件 ${f}`);
  }
}

// 远程代码：MV3 商店明确禁止
for (const e of entries) {
  if (!/\.(js|html)$/i.test(e.name)) continue;
  const s = e.data.toString('utf8');
  check(!/\beval\s*\(/.test(s), `${e.name} 里出现 eval()`);
  check(!/new\s+Function\s*\(/.test(s), `${e.name} 里出现 new Function()`);
  check(!/<script[^>]+src=["']https?:/i.test(s), `${e.name} 引用了远程脚本`);
}

if (problems.length) {
  console.error('✗ 商店包自检失败：');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}

fs.writeFileSync(ZIP, makeZip(entries));
if (!KEEP) fs.rmSync(STAGE, { recursive: true, force: true });

const size = fs.statSync(ZIP).size;
console.log(`✓ 商店版 ${VERSION}：${entries.length} 个文件，${(size / 1024).toFixed(1)} KB`);
console.log('  ' + path.relative(ROOT, ZIP).replace(/\\/g, '/'));
console.log(`  权限：${(storeManifest.permissions || []).join(', ') || '(无)'}`);
console.log(`  域名：${(storeManifest.host_permissions || []).length} 条（已移除 GitHub）`);
