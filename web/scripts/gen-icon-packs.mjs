// Sinh src/iconPacks.css: ánh xạ tên icon (fi-rr-<tên>) sang glyph của từng bộ Uicons.
// Chạy lại khi thêm icon mới: node scripts/gen-icon-packs.mjs
// Icon không có trong một bộ thì không sinh luật → rơi về bộ Rounded (fi-rr) mặc định, không bao giờ hiện ô trống.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const uic = join(web, 'node_modules/@flaticon/flaticon-uicons/css');
const src = join(web, 'src');

function walk(d, out = []) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(tsx|ts)$/.test(f)) out.push(p);
  }
  return out;
}

// 1) Tên icon đang dùng: <i className="fi fi-rr-…"> và mục menu (icon: '…') trong TenantShell
const names = new Set();
for (const f of walk(src)) for (const m of readFileSync(f, 'utf8').matchAll(/fi-rr-([a-z0-9-]+)/g)) names.add(m[1]);
for (const m of readFileSync(join(src, 'screens/TenantShell.tsx'), 'utf8').matchAll(/icon: '([a-z0-9-]+)'/g)) names.add(m[1]);

// 2) Bộ icon: file CSS, tiền tố lớp, và tên họ font
// Bộ thin (nét rất mảnh) thiếu nhiều icon chung (user, calendar…) nên không dùng; regular straight và bold rounded đủ icon.
const PACKS = {
  outline: { css: 'regular/straight.css', prefix: 'rs' }, // Nét mảnh hiện đại (đường nét, không bo góc)
  solid: { css: 'solid/rounded.css', prefix: 'sr' },      // Đổ đầy rõ nét
  rounded: { css: 'regular/rounded.css', prefix: 'rr' },  // Bo tròn thân thiện (chính là bộ mặc định)
  colored: { css: 'bold/rounded.css', prefix: 'br' },     // Đa sắc phân nhóm: glyph đậm, màu tô theo nhóm (styles.css)
};

function parse(file, prefix) {
  const css = readFileSync(join(uic, file), 'utf8');
  const family = /@font-face\{font-family:([a-z-]+);/.exec(css)?.[1];
  const map = new Map();
  for (const m of css.matchAll(new RegExp(`\\.fi-${prefix}-([a-z0-9-]+):before\\{content:"\\\\(f[0-9a-f]{3})"\\}`, 'g'))) map.set(m[1], m[2]);
  return { family, map };
}

let out = '/* Bộ icon theo tài khoản — sinh bởi web/scripts/gen-icon-packs.mjs, không sửa tay.\n   Mặc định (không có thuộc tính data-icon-pack) và bộ "rounded" dùng luật sẵn có: Uicons Regular Rounded. */\n';
for (const [id, { css, prefix }] of Object.entries(PACKS)) {
  const { family, map } = parse(css, prefix);
  const missing = [];
  out += `\n/* ${id}: ${family} */\n`;
  for (const n of [...names].sort()) {
    const cp = map.get(n);
    if (!cp) { missing.push(n); continue; }
    const rule = `{content:"\\${cp}";font-family:${family}!important}`;
    // Ứng dụng: theo thuộc tính trên <html>, bỏ qua vùng xem trước (đã có luật riêng bên dưới)
    out += `html[data-icon-pack="${id}"] .fi-rr-${n}:not(.ip-prev *):before${rule}\n`;
    // Xem trước trên thẻ chọn bộ icon: theo thuộc tính data-ip-prev của chính thẻ đó
    out += `[data-ip-prev="${id}"] .fi-rr-${n}:before${rule}\n`;
  }
  console.log(`${id}: ${names.size - missing.length}/${names.size} icon có glyph${missing.length ? `; thiếu → rơi về Rounded: ${missing.join(', ')}` : ''}`);
}
writeFileSync(join(src, 'iconPacks.css'), out);
