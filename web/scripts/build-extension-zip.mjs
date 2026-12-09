// Đóng gói tiện ích "TMS - Đọc lịch từ tab khác" thành tệp .zip để tải về cài trên máy văn phòng.
// Kết quả: web/public/tms-doc-lich-tab.zip → khi đưa giao diện lên thì tải được tại /tms-doc-lich-tab.zip
// Chạy: npm run build:zip. Kiểm tra bản zip có khớp mã nguồn tiện ích: npm run build:zip -- --check (dùng trong npm run check).
// Cách dùng sau khi tải: giải nén, mở chrome://extensions, bật Chế độ nhà phát triển, bấm "Tải tiện ích đã giải nén", chọn thư mục vừa giải nén.
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');
const extDir = path.resolve(webDir, '../extension/vexere-tab-reader');
const outFile = path.join(webDir, 'public', 'tms-doc-lich-tab.zip');
const checkOnly = process.argv.includes('--check');
// Ngày cố định trong tệp zip (01/01/2020) để chạy lại cho ra đúng cùng một tệp
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;

// Bỏ thư mục kiểm thử: chỉ những tệp Chrome cần để chạy mới vào bản tải về
const skip = new Set(['test']);
function walk(dir, prefix = '') {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (skip.has(name) && !prefix) continue;
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (fs.statSync(full).isDirectory()) out.push(...walk(full, rel));
    else out.push({ rel, data: fs.readFileSync(full) });
  }
  return out;
}

// CRC32 để ghi tệp zip không nén (nén dồn vào lúc giải nén, tệp nhỏ nên không đáng kể)
const table = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }

function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.rel, 'utf8');
    const crc = crc32(f.data);
    const local = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0x0800), u16(0), // không nén, tên UTF-8
      u16(0), u16(DOS_DATE), // giờ / ngày cố định để bản zip tái tạo giống hệt nhau
      u32(crc), u32(f.data.length), u32(f.data.length),
      u16(name.length), u16(0), name, f.data,
    ]);
    locals.push(local);
    centrals.push(Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0),
      u16(0), u16(DOS_DATE), u32(crc), u32(f.data.length), u32(f.data.length),
      u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name,
    ]));
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  return Buffer.concat([
    ...locals, central,
    u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(central.length), u32(offset), u16(0),
  ]);
}

const files = walk(extDir);
const manifest = JSON.parse(String(files.find((f) => f.rel === 'manifest.json')?.data ?? '{}'));
if (!manifest.version) throw new Error('Không đọc được manifest.json của tiện ích.');
const zip = buildZip(files);

if (checkOnly) {
  const cu = fs.existsSync(outFile) ? fs.readFileSync(outFile) : null;
  if (!cu || !cu.equals(zip)) {
    console.error('Bản tải tiện ích web/public/tms-doc-lich-tab.zip đã cũ. Chạy "npm run build:zip" rồi commit lại.');
    process.exit(1);
  }
  console.log(`Bản tải tiện ích khớp mã nguồn (${manifest.version}, ${files.length} tệp, ${(zip.length / 1024).toFixed(0)} KB).`);
} else {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, zip);
  console.log(`Đã tạo ${path.relative(webDir, outFile)} — tiện ích ${manifest.version}, ${files.length} tệp, ${(zip.length / 1024).toFixed(0)} KB.`);
}
