// Dựng sản phẩm artwork: 640 file SVG gốc (nền trong suốt), bản PNG có kênh alpha,
// bảng kiểm định từng bộ, manifest, báo cáo QA và trang rà soát cho hội đồng.
//
//   node build.mjs            # SVG + PNG + bảng + manifest + báo cáo + gói zip
//   node build.mjs --no-png   # chỉ SVG + manifest + báo cáo cấu trúc (không cần resvg)
//   node build.mjs --no-zip   # bỏ bước đóng gói
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLYPHS, GLYPH_NAMES } from './lib/glyphs.mjs';
import { STYLES, STYLE_IDS, renderIcon } from './lib/styles.mjs';
import { decodePng, encodePng, composeSheet, crc32 } from './lib/png.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'public', 'assets', 'icon-pack-artwork');
const args = new Set(process.argv.slice(2));
const withPng = !args.has('--no-png');
const withZip = !args.has('--no-zip');

const SVG_SIZES = [24, 48, 64, 128, 256];
const COMMITTED_PNG_SIZE = 64;

// 5 biểu tượng cốt lõi của mỗi bộ — xuất thành ảnh gốc 1024 px, nền trong suốt, để đưa vào repo.
// `file` là tên tệp theo yêu cầu bàn giao (Analytics = glyph chart).
const ORIGINAL_SIZE = 1024;
const CORE_ICONS = [
  { glyph: 'home', file: 'home', label: 'Home' },
  { glyph: 'ticket', file: 'ticket', label: 'Ticket' },
  { glyph: 'bus', file: 'bus', label: 'Bus' },
  { glyph: 'chart', file: 'analytics', label: 'Analytics' },
  { glyph: 'settings', file: 'settings', label: 'Settings' },
];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

let resvg = null;
if (withPng) {
  try {
    ({ Resvg: resvg } = await import('@resvg/resvg-js'));
  } catch {
    console.warn('! Không có @resvg/resvg-js — bỏ bước PNG. Chạy "npm install" trong web/icon-artwork để dựng đủ.');
  }
}
const canPng = Boolean(resvg);

const renderPng = (svg, size) =>
  Buffer.from(new resvg(svg, { fitTo: { mode: 'width', value: size }, background: 'rgba(0,0,0,0)' }).render().asPng());

/** Đo chất lượng raster: khung mực, độ phủ, alpha, màu trung bình, góc trong suốt. */
function measure(png) {
  const img = decodePng(png);
  const { width: w, height: h, data } = img;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  let opaque = 0, partial = 0, sumA = 0;
  let r = 0, g = 0, b = 0, weight = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = data[i + 3];
      sumA += a;
      if (a > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (a > 250) opaque++;
      else if (a > 24) partial++;
      if (a > 24) {
        r += data[i] * a; g += data[i + 1] * a; b += data[i + 2] * a; weight += a;
      }
    }
  }
  const corner = ([x, y]) => data[(y * w + x) * 4 + 3];
  const unit = 24 / w;
  return {
    bbox: {
      x: round(minX * unit), y: round(minY * unit),
      w: round((maxX - minX + 1) * unit), h: round((maxY - minY + 1) * unit),
    },
    coverage: round((opaque / (w * h)) * 100, 1),
    transparentRatio: round(1 - (opaque + partial) / (w * h), 3),
    maxAlpha: Math.max(...[0, 1, 2, 3].map((i) => data[i])),
    meanAlpha: round(sumA / (w * h) / 255, 3),
    corners: [corner([0, 0]), corner([w - 1, 0]), corner([0, h - 1]), corner([w - 1, h - 1])],
    meanColor: weight ? [Math.round(r / weight), Math.round(g / weight), Math.round(b / weight)] : null,
  };
}

/** Kiểm tra cấu trúc tệp SVG: khung nhìn, không nền, mọi khối phủ toàn khung phải có mask. */
function inspectSvg(svg) {
  const problems = [];
  if (!svg.startsWith('<svg ')) problems.push('thiếu thẻ <svg> gốc');
  if (!svg.includes('viewBox="0 0 24 24"')) problems.push('viewBox không phải 0 0 24 24');
  if (/<rect[^>]*width="24"[^>]*height="24"/.test(svg) && !/<rect[^>]*mask="url\(#sil\)"[^>]*width="24"/.test(svg)) {
    problems.push('có hình chữ nhật phủ toàn khung không mask');
  }
  if (/style="[^"]*background/i.test(svg)) problems.push('có background trong style');
  const canvasPaint = [...svg.matchAll(/<path d="M-6 -6H30V30H-6Z"[^>]*>/g)].map((m) => m[0]);
  for (const tag of canvasPaint) if (!tag.includes('mask="url(#sil)"')) problems.push('khối phủ toàn khung thiếu mask');
  if (/<svg[^>]*>\s*<rect[^>]*fill="#fff(?:fff)?"/.test(svg.replace(/<defs>[\s\S]*?<\/defs>/g, ''))) problems.push('lớp nền trắng đục');
  return { ok: problems.length === 0, problems };
}

// ── dựng cây thư mục ──────────────────────────────────────────────────────
if (args.has('--clean')) rmSync(OUT, { recursive: true, force: true });
for (const dir of ['svg', 'png', `png/${COMMITTED_PNG_SIZE}`, 'contact-sheets', 'review', 'original']) {
  mkdirSync(join(OUT, dir), { recursive: true });
}

const files = { svg: {}, png: {}, original: {} };
const originals = [];
const icons = [];
const packColor = {};
const started = Date.now();
let written = 0;

for (const packId of STYLE_IDS) {
  const style = STYLES[packId];
  mkdirSync(join(OUT, 'svg', packId), { recursive: true });
  if (canPng) mkdirSync(join(OUT, 'png', String(COMMITTED_PNG_SIZE), packId), { recursive: true });

  for (const name of GLYPH_NAMES) {
    const glyph = GLYPHS[name];
    const svg = renderIcon(packId, name, glyph);
    const svgPath = join(OUT, 'svg', packId, `${name}.svg`);
    writeFileSync(svgPath, svg);
    const structural = inspectSvg(svg);
    const entry = {
      pack: packId,
      glyph: name,
      label: glyph.label,
      svg: `svg/${packId}/${name}.svg`,
      bytes: Buffer.byteLength(svg),
      sha256: sha256(svg),
      structural,
      png: {},
    };
    files.svg[`${packId}/${name}`] = { path: entry.svg, bytes: entry.bytes, sha256: entry.sha256 };

    if (canPng) {
      for (const size of SVG_SIZES) {
        const png = renderPng(svg, size);
        const rel = `png/${size}/${packId}/${name}.png`;
        const abs = join(OUT, rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, png);
        entry.png[size === COMMITTED_PNG_SIZE ? 'qa' : String(size)] = rel;
        files.png[`${packId}/${name}@${size}px`] = { path: rel, bytes: png.length, sha256: sha256(png), size };
      }
      // Bản PNG 64 px được commit làm bằng chứng alpha cho từng file.
      const qa = readFileSync(join(OUT, `png/${COMMITTED_PNG_SIZE}/${packId}/${name}.png`));
      entry.pngPath = `png/${COMMITTED_PNG_SIZE}/${packId}/${name}.png`;
      entry.pngBytes = qa.length;
      entry.pngSha256 = sha256(qa);
      const m = measure(qa);
      entry.measure = m;
      packColor[packId] = packColor[packId] ?? [];
      if (m.meanColor) packColor[packId].push(m.meanColor);
    }
    if (canPng && CORE_ICONS.some((core) => core.glyph === name)) {
      const core = CORE_ICONS.find((item) => item.glyph === name);
      const rel = `original/${packId}/${core.file}.png`;
      const abs = join(OUT, rel);
      mkdirSync(dirname(abs), { recursive: true });
      const big = renderPng(svg, ORIGINAL_SIZE);
      writeFileSync(abs, big);
      const bigMeasure = measure(big);
      const record = {
        pack: packId,
        packName: style.name,
        glyph: name,
        file: `${core.file}.png`,
        label: core.label,
        path: rel,
        bytes: big.length,
        sha256: sha256(big),
        width: ORIGINAL_SIZE,
        height: ORIGINAL_SIZE,
        corners: bigMeasure.corners,
        transparentRatio: bigMeasure.transparentRatio,
        bbox: bigMeasure.bbox,
      };
      originals.push(record);
      files.original[`${packId}/${core.file}`] = {
        path: rel, bytes: big.length, sha256: record.sha256, width: ORIGINAL_SIZE, height: ORIGINAL_SIZE,
      };
    }
    icons.push(entry);
    written++;
  }
}

// ── bảng kiểm định từng bộ (contact sheet) ────────────────────────────────
const SHEET_COLS = 8;
const SHEET_CELL = 96;
if (canPng) {
  for (const packId of STYLE_IDS) {
    const cells = [];
    GLYPH_NAMES.forEach((name, i) => {
      const png = renderPng(renderIcon(packId, name, GLYPHS[name]), SHEET_CELL);
      cells.push({ img: decodePng(png), col: i % SHEET_COLS, row: Math.floor(i / SHEET_COLS) });
    });
    const sheet = composeSheet(cells, SHEET_COLS, Math.ceil(GLYPH_NAMES.length / SHEET_COLS), SHEET_CELL, 8, 8);
    writeFileSync(join(OUT, 'contact-sheets', `${packId}.png`), encodePng(sheet.width, sheet.height, sheet.data));
  }
  // Bảng đối chiếu 10 phong cách × 5 glyph cốt lõi (theo thứ tự bảng gốc của nhà đầu tư).
  const CORE = ['home', 'ticket', 'bus', 'chart', 'settings'];
  const cells = [];
  STYLE_IDS.forEach((packId, r) => CORE.forEach((name, c) => {
    const png = renderPng(renderIcon(packId, name, GLYPHS[name]), 128);
    cells.push({ img: decodePng(png), col: c, row: r });
  }));
  const board = composeSheet(cells, CORE.length, STYLE_IDS.length, 128, 10, 10);
  writeFileSync(join(OUT, 'contact-sheets', '_board-10-styles-x-5-core.png'), encodePng(board.width, board.height, board.data));
}

// ── chỉ số phong cách ────────────────────────────────────────────────────
const packSignature = {};
for (const packId of STYLE_IDS) {
  const colors = packColor[packId] ?? [];
  const centroid = colors.length
    ? [0, 1, 2].map((ch) => Math.round(mean(colors.map((c) => c[ch]))))
    : null;
  const packIcons = icons.filter((i) => i.pack === packId && i.measure);
  packSignature[packId] = {
    id: packId,
    name: STYLES[packId].name,
    mode: STYLES[packId].mode,
    colorCentroid: centroid,
    meanCoverage: round(mean(packIcons.map((i) => i.measure.coverage)), 1),
    meanAlpha: round(mean(packIcons.map((i) => i.measure.meanAlpha)), 3),
    meanBbox: {
      w: round(mean(packIcons.map((i) => i.measure.bbox.w)), 2),
      h: round(mean(packIcons.map((i) => i.measure.bbox.h)), 2),
    },
  };
}

const dist = (a, b) => (a && b ? Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])) : null);
const pairs = [];
for (let i = 0; i < STYLE_IDS.length; i++) {
  for (let j = i + 1; j < STYLE_IDS.length; j++) {
    const a = packSignature[STYLE_IDS[i]].colorCentroid;
    const b = packSignature[STYLE_IDS[j]].colorCentroid;
    pairs.push({ a: STYLE_IDS[i], b: STYLE_IDS[j], distance: dist(a, b) });
  }
}

// ── manifest ─────────────────────────────────────────────────────────────
const manifest = {
  schema: 'tms.icon-artwork/1',
  product: 'Icon TMS — 64 biểu tượng nghiệp vụ × 10 phong cách',
  grid: 24,
  background: 'transparent',
  counts: { packs: STYLE_IDS.length, glyphs: GLYPH_NAMES.length, icons: icons.length },
  sizesAvailable: canPng ? SVG_SIZES : [],
  committedPngSize: canPng ? COMMITTED_PNG_SIZE : null,
  packs: STYLE_IDS.map((id) => ({
    id,
    name: STYLES[id].name,
    vi: STYLES[id].vi,
    en: STYLES[id].en,
    mode: STYLES[id].mode,
    cardBg: STYLES[id].bg,
    dark: Boolean(STYLES[id].dark),
    count: GLYPH_NAMES.length,
    signature: packSignature[id],
  })),
  glyphs: GLYPH_NAMES.map((name) => ({ name, label: GLYPHS[name].label })),
  files,
  originals: { count: originals.length, size: ORIGINAL_SIZE, items: originals },
  styleSeparation: { pairs, minDistance: Math.min(...pairs.map((p) => p.distance ?? 999)) },
};
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));

// ── báo cáo QA ───────────────────────────────────────────────────────────
const checks = [];
const structuralFails = icons.filter((i) => !i.structural.ok);
if (structuralFails.length) checks.push({ id: 'svg-structure', level: 'error', detail: `${structuralFails.length} tệp SVG có lỗi cấu trúc` });
else checks.push({ id: 'svg-structure', level: 'info', detail: `640/640 tệp SVG có viewBox 0 0 24 24, không nền, mọi khối phủ toàn khung đều qua mask` });

if (canPng) {
  const cornerBad = icons.filter((i) => i.measure.corners.some((a) => a !== 0));
  checks.push({
    id: 'png-alpha-corner',
    level: cornerBad.length ? 'error' : 'info',
    detail: cornerBad.length ? `${cornerBad.length} ảnh có pixel góc không trong suốt` : '640/640 ảnh PNG: cả 4 pixel góc alpha = 0',
  });
  const noHole = icons.filter((i) => i.measure.transparentRatio < 0.2);
  checks.push({
    id: 'png-alpha-area',
    level: noHole.length ? 'error' : 'info',
    detail: noHole.length ? `${noHole.length} ảnh có dưới 20% pixel trong suốt` : 'toàn bộ ảnh PNG có ≥ 20% pixel trong suốt (kênh alpha thật)',
  });
  const clipped = icons.filter((i) => {
    const { x, y, w, h } = i.measure.bbox;
    return x <= 0.02 || y <= 0.02 || x + w >= 23.98 || y + h >= 23.98;
  });
  const margins = icons.map((i) => Math.min(
    i.measure.bbox.x, i.measure.bbox.y,
    24 - i.measure.bbox.x - i.measure.bbox.w,
    24 - i.measure.bbox.y - i.measure.bbox.h,
  ));
  checks.push({
    id: 'keyline-bounds',
    level: clipped.length ? 'warn' : 'info',
    detail: clipped.length
      ? `${clipped.length} icon bị cắt ở mép khung 24 (tính cả nét và bóng đổ)`
      : `không icon nào bị cắt ở mép khung 24; lề nhỏ nhất ${round(Math.min(...margins))} đơn vị (tính cả nét và bóng đổ)`,
  });
  const smallest = Math.min(...icons.map((i) => Math.min(i.measure.bbox.w, i.measure.bbox.h)));
  const largest = Math.max(...icons.map((i) => Math.max(i.measure.bbox.w, i.measure.bbox.h)));
  checks.push({ id: 'optical-size', level: 'info', detail: `khung mực nhỏ nhất ${round(smallest)} đơn vị, lớn nhất ${round(largest)} đơn vị (thang 24)` });
  checks.push({
    id: 'style-separation',
    level: manifest.styleSeparation.minDistance < 40 ? 'warn' : 'info',
    detail: `khoảng cách màu trung bình giữa 2 bộ gần nhau nhất: ${manifest.styleSeparation.minDistance}/441`,
  });
}
if (canPng) {
  const expected = STYLE_IDS.length * CORE_ICONS.length;
  const missing = STYLE_IDS.flatMap((id) => CORE_ICONS.filter((core) => !existsSync(join(OUT, 'original', id, `${core.file}.png`))).map((core) => `${id}/${core.file}.png`));
  const dirty = originals.filter((item) => item.corners.some((a) => a !== 0) || item.transparentRatio < 0.2);
  checks.push({
    id: 'original-files',
    level: missing.length || dirty.length || originals.length !== expected ? 'error' : 'info',
    detail: `${originals.length}/${expected} ảnh gốc ${ORIGINAL_SIZE}×${ORIGINAL_SIZE} RGBA (${CORE_ICONS.map((c) => c.label).join(', ')})${missing.length ? ` · thiếu: ${missing.slice(0, 6).join(', ')}` : ''}${dirty.length ? ` · ${dirty.length} ảnh còn góc/nền đục` : ' · cả 4 góc alpha = 0, nền trong suốt'}`,
  });
}

checks.push({ id: 'coverage', level: 'info', detail: `${STYLE_IDS.length} bộ × ${GLYPH_NAMES.length} glyph = ${icons.length} file SVG gốc + ${canPng ? icons.length * SVG_SIZES.length : 0} ảnh PNG + ${originals.length} ảnh gốc ${ORIGINAL_SIZE} px` });

const worstBbox = [...icons].filter((i) => i.measure).sort((a, b) => a.measure.bbox.w - b.measure.bbox.w).slice(0, 5)
  .map((i) => ({ icon: `${i.pack}/${i.glyph}`, bbox: i.measure.bbox }));

const qa = {
  schema: 'tms.icon-artwork.qa/1',
  disclaimer: 'Đây là các phép đo và kiểm tra kỹ thuật tự động. Báo cáo KHÔNG tự kết luận sản phẩm đạt nghiệm thu; việc đánh giá chất lượng thiết kế, tính đồng bộ và mức khác biệt giữa 10 phong cách thuộc hội đồng kiểm định.',
  coverage: manifest.counts,
  checks,
  packSignatures: packSignature,
  styleSeparation: manifest.styleSeparation,
  smallestArtwork: worstBbox,
  perIcon: icons.map((i) => ({
    pack: i.pack,
    glyph: i.glyph,
    label: i.label,
    svg: i.svg,
    bytes: i.bytes,
    sha256: i.sha256,
    structural: i.structural,
    ...(i.measure ? { bbox: i.measure.bbox, coverage: i.measure.coverage, transparentRatio: i.measure.transparentRatio, meanAlpha: i.measure.meanAlpha, corners: i.measure.corners } : {}),
  })),
};
writeFileSync(join(OUT, 'qa-report.json'), JSON.stringify(qa, null, 2));

const md = [];
md.push('# Báo cáo kỹ thuật — Icon TMS 10 phong cách');
md.push('');
md.push('> ' + qa.disclaimer);
md.push('');
md.push(`- Lưới thiết kế: 24 × 24, vùng sống 2…22, nền **trong suốt**.`);
md.push(`- Số lượng: **${STYLE_IDS.length} bộ × ${GLYPH_NAMES.length} biểu tượng = ${icons.length} file SVG gốc**${canPng ? `, ${icons.length * SVG_SIZES.length} ảnh PNG RGBA (${SVG_SIZES.join('/')} px)` : ''}.`);
md.push(`- Bản PNG ${COMMITTED_PNG_SIZE} px cho từng icon được lưu cùng sản phẩm để kiểm tra kênh alpha.`);
md.push('');
md.push('## Kiểm tra kỹ thuật tự động');
md.push('');
md.push('| Mã | Mức | Kết quả đo |');
md.push('| --- | --- | --- |');
for (const c of checks) md.push(`| ${c.id} | ${c.level} | ${c.detail} |`);
md.push('');
md.push('## Chỉ số từng bộ');
md.push('');
md.push('| Bộ | Chế độ dựng | Màu trung bình (RGB) | Độ phủ TB | Alpha TB | Khung mực TB |');
md.push('| --- | --- | --- | --- | --- | --- |');
for (const id of STYLE_IDS) {
  const s = packSignature[id];
  md.push(`| ${s.name} | ${s.mode} | ${s.colorCentroid ? `rgb(${s.colorCentroid.join(', ')})` : '—'} | ${s.meanCoverage}% | ${s.meanAlpha} | ${s.meanBbox.w} × ${s.meanBbox.h} |`);
}
md.push('');
md.push('## Khoảng cách màu giữa các bộ (thang 0…441)');
md.push('');
md.push('| Bộ A | Bộ B | Khoảng cách |');
md.push('| --- | --- | --- |');
for (const p of pairs.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0)).slice(0, 14)) {
  md.push(`| ${p.a} | ${p.b} | ${p.distance} |`);
}
md.push('');
md.push('## Icon có khung mực nhỏ nhất (cần soi kỹ ở 20–24 px)');
md.push('');
for (const w of worstBbox) md.push(`- \`${w.icon}\`: khung mực ${w.bbox.w} × ${w.bbox.h}`);
md.push('');
md.push('## Cách rà soát');
md.push('');
md.push('1. Mở `review/index.html` (được phục vụ tại `/assets/icon-pack-artwork/review/`) để xem từng icon, từng bộ, trên nền caro/trắng/tối.');
md.push('2. Đối chiếu từng tệp tại `svg/<bộ>/<icon>.svg`; kiểm tra thuộc tính `data-pack`, `data-glyph`, `viewBox` và không có phần tử nền.');
md.push('3. Kiểm tra alpha của `png/64/<bộ>/<icon>.png` (kênh alpha, 4 góc trong suốt).');
md.push('4. Đối chiếu bảng `contact-sheets/<bộ>.png` và `_board-10-styles-x-5-core.png` với ảnh tham chiếu của nhà đầu tư.');
writeFileSync(join(OUT, 'qa-report.md'), md.join('\n'));

// ── thư viện TS cho ứng dụng ─────────────────────────────────────────────
const catalog = `// TỆP SINH TỰ ĐỘNG bởi icon-artwork/build.mjs — không sửa tay.
// Nguồn: web/icon-artwork/lib/glyphs.mjs + lib/styles.mjs
export const ICON_ARTWORK_BASE = '/assets/icon-pack-artwork/svg';
export const ICON_ARTWORK_PACK_IDS = ${JSON.stringify(STYLE_IDS)} as const;
export const ICON_ARTWORK_PACKS = ${JSON.stringify(STYLE_IDS.map((id) => ({ id, name: STYLES[id].name, vi: STYLES[id].vi, mode: STYLES[id].mode, bg: STYLES[id].bg, dark: Boolean(STYLES[id].dark) })), null, 2)} as const;
export type IconArtworkPackMeta = typeof ICON_ARTWORK_PACKS[number];
export const ICON_ARTWORK_GLYPHS = ${JSON.stringify(GLYPH_NAMES)} as const;
export const ICON_ARTWORK_LABELS: Record<string, string> = ${JSON.stringify(Object.fromEntries(GLYPH_NAMES.map((n) => [n, GLYPHS[n].label])), null, 2)};
export type IconArtworkPackId = typeof ICON_ARTWORK_PACK_IDS[number];
export type IconArtworkGlyph = typeof ICON_ARTWORK_GLYPHS[number];
export const ICON_ARTWORK_SET: ReadonlySet<string> = new Set(ICON_ARTWORK_GLYPHS);
export const iconArtworkSrc = (pack: string, glyph: string): string => \`\${ICON_ARTWORK_BASE}/\${pack}/\${glyph}.svg\`;

/** Ảnh gốc 1024 px (nền trong suốt) của 5 biểu tượng cốt lõi, đặt trong public/assets/icon-pack-artwork/original. */
export const ICON_ARTWORK_ORIGINAL_BASE = '/assets/icon-pack-artwork/original';
export const ICON_ARTWORK_CORE: ReadonlyArray<{ glyph: string; file: string; label: string }> = ${JSON.stringify(CORE_ICONS)};
export const ICON_ARTWORK_ORIGINALS: Readonly<Record<string, Record<string, string>>> = ${JSON.stringify(
  Object.fromEntries(STYLE_IDS.map((id) => [id, Object.fromEntries(CORE_ICONS.map((core) => [core.glyph, `${id}/${core.file}.png`]))])),
  null,
  2,
)};
export const iconArtworkOriginalSrc = (pack: string, glyph: string): string | null => {
  const file = ICON_ARTWORK_ORIGINALS[pack]?.[glyph];
  return file ? \`\${ICON_ARTWORK_ORIGINAL_BASE}/\${file}\` : null;
};

/** Ảnh PNG raster (nền trong suốt) cho các glyph còn lại — giao diện không dùng SVG. */
export const ICON_ARTWORK_PNG_BASE = '/assets/icon-pack-artwork/png';
export const ICON_ARTWORK_RUNTIME_PNG_SIZE = 128;
export const iconArtworkPngSrc = (pack: string, glyph: string, size: number = ICON_ARTWORK_RUNTIME_PNG_SIZE): string =>
  \`\${ICON_ARTWORK_PNG_BASE}/\${size}/\${pack}/\${glyph}.png\`;
`;
writeFileSync(join(HERE, '..', 'src', 'lib', 'iconArtworkCatalog.ts'), catalog);

// ── trang rà soát ────────────────────────────────────────────────────────
const reviewData = {
  generatedAt: new Date().toISOString(),
  counts: manifest.counts,
  packs: manifest.packs.map((p) => ({ id: p.id, name: p.name, vi: p.vi, mode: p.mode, cardBg: p.cardBg, dark: p.dark })),
  glyphs: manifest.glyphs,
  files: icons.map((i) => ({
    pack: i.pack, glyph: i.glyph, label: i.label,
    svg: i.svg, sha256: i.sha256, bytes: i.bytes,
    png: i.pngPath ?? null,
    bbox: i.measure?.bbox ?? null,
    coverage: i.measure?.coverage ?? null,
    transparentRatio: i.measure?.transparentRatio ?? null,
  })),
  checks,
};
writeFileSync(join(OUT, 'review', 'data.json'), JSON.stringify(reviewData, null, 2));
writeFileSync(join(OUT, 'review', 'index.html'), reviewHtml(reviewData));

// ── README bàn giao trong thư mục sản phẩm ───────────────────────────────
const readme = `# TMS AI Icon Artwork v1 — sản phẩm bàn giao

10 bộ × 64 biểu tượng = **640 tệp SVG gốc** và **3200 ảnh PNG** (24/48/64/128/256 px).
Lưới thiết kế 24×24, vùng sống 2…22, nền trong suốt thật (alpha), mỗi bộ có cách dựng riêng.

## Cấu trúc thư mục

| Đường dẫn | Nội dung |
| --- | --- |
| \`original/<bộ>/{home,ticket,bus,analytics,settings}.png\` | **50 ảnh gốc 1024×1024, RGBA, nền trong suốt** — bàn giao chính thức |
| \`svg/<bộ>/<glyph>.svg\` | 640 tệp SVG gốc — nguồn vector của mọi bản raster |
| \`png/{24,48,64,128,256}/<bộ>/<glyph>.png\` | 3200 ảnh PNG xuất từ SVG bằng resvg · bộ **128 px** là nguồn hiển thị runtime cho 59 glyph còn lại |
| \`contact-sheets/<bộ>.png\` | Bảng 8×8 của cả 64 glyph trong một bộ (nền caro để thấy vùng trong suốt) |
| \`review/index.html\` | Trang rà soát: lọc theo bộ/glyph, phóng to, xem cạnh nhau |
| \`manifest.json\` | Danh mục máy đọc được: 10 bộ, 64 glyph, đường dẫn + dung lượng + sha256 của từng tệp |
| \`qa-report.json / qa-report.md\` | Kết quả đo của 7 phép kiểm (cấu trúc, alpha, keyline, cỡ quang học, độ tách bộ, độ phủ) |
| \`tms-icon-artwork-v1.zip\` | Gói bàn giao: SVG + PNG 64 px + bảng kiểm định + báo cáo + trang rà soát |

## Năm icon chính của mỗi bộ

| Tệp | Nghĩa | Glyph |
| --- | --- | --- |
| \`home.png\` | Trang chủ | \`home\` |
| \`ticket.png\` | Vé | \`ticket\` |
| \`bus.png\` | Xe khách | \`bus\` |
| \`analytics.png\` | Báo cáo | \`chart\` |
| \`settings.png\` | Cài đặt | \`settings\` |

Dùng trong mã nguồn — mỗi icon là một tệp PNG riêng, không cắt sprite, không dùng SVG runtime:

\`\`\`tsx
import { PreviewIcon } from '../components/IconPackArtwork';
<PreviewIcon pack="ai-soft-clay-3d" name="home" size={96} />   // → original/ai-soft-clay-3d/home.png (1024 px)
<PreviewIcon pack="ai-soft-clay-3d" name="bell" size={24} />   // → png/128/ai-soft-clay-3d/bell.png
\`\`\`

## Mười bộ

${STYLE_IDS.map((id, i) => `${String(i + 1).padStart(2, '0')}. **${STYLES[id].name}** — ${STYLES[id].vi}`).join('\n')}

## Cách kiểm tra độc lập

1. Mở \`review/index.html\` (chạy được trực tiếp, không cần build) để xem từng glyph ở mọi cỡ.
2. So \`manifest.json\` với thư mục: 640 mục \`files.svg\` và 3200 mục \`files.png\`, mỗi mục có sha256.
   Kiểm tra nhanh bằng shell: \`sha256sum \`find svg -name '*.svg'\`\` rồi đối chiếu.
3. Mở vài tệp \`svg/...\` bằng trình soạn thảo: mọi khối màu đều nằm trong \`<mask id="sil">\` nên
   không có pixel nào tràn ra ngoài hình dạng; thuộc tính \`data-pack\`, \`data-glyph\`, \`data-mode\`
   cho biết tệp thuộc bộ nào.
4. Đối chiếu \`qa-report.json\`: mỗi phép kiểm ghi rõ \`level\`, \`detail\` và số liệu thô; báo cáo chỉ
   **đo**, không tự kết luận đạt/không đạt.

## Ghi chú

- Ảnh PNG sinh lại được từ SVG bằng \`node build.mjs\` trong \`web/icon-artwork\`.
- Không có hình nền, không có khung viền, không nhúng chữ hoặc logo trong bất kỳ tệp nào.
`;
writeFileSync(join(OUT, 'README.md'), readme);

// ── README riêng cho thư mục ảnh gốc ─────────────────────────────────────
const originalReadme = `# Ảnh gốc 1024 px — 10 bộ × 5 icon

Mỗi thư mục là một bộ icon, chứa đúng 5 tệp PNG **1024×1024, RGBA, nền trong suốt**
(4 pixel góc alpha = 0). Đây là các tệp bàn giao chính thức và là nguồn hiển thị ở kích thước
lớn trong ứng dụng (từ 64 px trở lên); dưới 64 px giao diện dùng SVG cho nhẹ và sắc nét.

| Tệp | Nghĩa | Glyph trong code |
| --- | --- | --- |
| home.png | Trang chủ | home |
| ticket.png | Vé | ticket |
| bus.png | Xe khách | bus |
| analytics.png | Báo cáo | chart |
| settings.png | Cài đặt | settings |

## Danh sách 50 tệp

${STYLE_IDS.map((id) => `### ${STYLES[id].name} — ${STYLES[id].vi}
${CORE_ICONS.map((core) => `- ${id}/${core.file}.png — ${core.label} (glyph ${core.glyph})`).join('\n')}`).join('\n\n')}

## Kiểm tra

    cd web/icon-artwork && node build.mjs     # dựng lại từ lib/glyphs.mjs + lib/styles.mjs
    cd web && node scripts/check-icons.mjs    # xác minh 50 tệp: tồn tại, sha256, 1024×1024, RGBA, góc trong suốt
`;
writeFileSync(join(OUT, 'original', 'README.md'), originalReadme);

// ── gói zip ──────────────────────────────────────────────────────────────
if (withZip && canPng) {
  const zipList = ['README.md', 'manifest.json', 'qa-report.md', 'qa-report.json', 'review/index.html', 'review/data.json'];
  for (const packId of STYLE_IDS) {
    for (const name of GLYPH_NAMES) {
      zipList.push(`svg/${packId}/${name}.svg`, `png/${COMMITTED_PNG_SIZE}/${packId}/${name}.png`);
    }
  }
  for (const file of readdirSync(join(OUT, 'contact-sheets'))) zipList.push(`contact-sheets/${file}`);
  for (const item of originals) zipList.push(item.path);
  zipList.push('original/README.md');
  const zip = buildZip(OUT, zipList);
  writeFileSync(join(OUT, 'tms-icon-artwork-v1.zip'), zip);
}

// ── tự kiểm tra sau khi dựng ─────────────────────────────────────────────
const totalSvg = GLYPH_NAMES.length * STYLE_IDS.length;
let actual = 0;
for (const packId of STYLE_IDS) {
  const dir = join(OUT, 'svg', packId);
  for (const f of readdirSync(dir)) if (f.endsWith('.svg')) actual++;
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(`✔ ${actual}/${totalSvg} SVG · ${canPng ? `${icons.length * SVG_SIZES.length} PNG (${SVG_SIZES.join('/')} px) · ${STYLE_IDS.length + 1} bảng kiểm định` : 'chưa dựng PNG'} · ${seconds}s`);
console.log(`  Thư mục: ${relative(join(HERE, '..'), OUT)}/`);
for (const c of checks) console.log(`  [${c.level}] ${c.id}: ${c.detail}`);
if (actual !== totalSvg) {
  console.error('Thiếu file SVG!');
  process.exit(1);
}

// ── tiện ích ─────────────────────────────────────────────────────────────
function buildZip(rootDir, extras = []) {
  const entries = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir)) {
      const abs = join(dir, f);
      const st = statSync(abs);
      if (st.isDirectory()) {
        if (f === 'review' || f === 'contact-sheets' || f === 'svg' || f === 'png') walk(abs);
        continue;
      }
      if (f.endsWith('.zip')) continue;
      if (f === 'data.json') continue;
      entries.push(abs);
    }
  };
  walk(rootDir);
  for (const extra of extras) {
    const abs = join(rootDir, extra);
    if (existsSync(abs) && !entries.includes(abs)) entries.push(abs);
  }
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const abs of entries.sort()) {
    const name = relative(rootDir, abs).split('\\').join('/');
    const data = readFileSync(abs);
    const crc = crc32(data) >>> 0;
    const deflated = deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(useDeflate ? 8 : 0, 10);
    cd.writeUInt32LE(0, 12);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + body.length;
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

function reviewHtml(data) {
  const json = JSON.stringify(data);
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Rà soát artwork icon TMS — 10 phong cách</title>
<style>
  :root { color-scheme: light; --line:#dbe3ee; --ink:#0f172a; --muted:#5b6b82; --accent:#0f62fe; }
  * { box-sizing: border-box; }
  body { margin:0; font:15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color:var(--ink); background:#f6f8fb; }
  header { padding:22px clamp(14px,4vw,40px) 14px; background:#0b1b33; color:#e8f1ff; }
  header h1 { margin:0 0 6px; font-size:clamp(19px,2.6vw,26px); }
  header p { margin:0; color:#a9c1e0; font-size:13.5px; max-width:92ch; }
  .wrap { padding:18px clamp(14px,4vw,40px) 60px; }
  .panel { background:#fff; border:1px solid var(--line); border-radius:14px; padding:14px 16px; margin-bottom:18px; }
  .row { display:flex; flex-wrap:wrap; gap:10px 18px; align-items:center; }
  .row > label { font-size:13px; color:var(--muted); display:flex; gap:6px; align-items:center; }
  select, input[type=search] { font:inherit; font-size:13px; padding:5px 8px; border:1px solid var(--line); border-radius:8px; background:#fff; }
  .seg { display:inline-flex; border:1px solid var(--line); border-radius:9px; overflow:hidden; }
  .seg button { font:inherit; font-size:13px; border:0; background:#fff; padding:6px 11px; cursor:pointer; color:var(--muted); }
  .seg button[aria-pressed=true] { background:var(--accent); color:#fff; }
  .checker { background-image:linear-gradient(45deg,#e6ebf2 25%,transparent 25%),linear-gradient(-45deg,#e6ebf2 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e6ebf2 75%),linear-gradient(-45deg,transparent 75%,#e6ebf2 75%); background-size:14px 14px; background-position:0 0,0 7px,7px -7px,-7px 0; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(var(--cell,96px),1fr)); gap:10px; }
  .cell { border:1px solid var(--line); border-radius:12px; padding:8px 6px 6px; display:flex; flex-direction:column; align-items:center; gap:6px; background:#fff; cursor:pointer; }
  .cell img { display:block; }
  .cell .name { font-size:10.5px; line-height:1.2; color:var(--muted); text-align:center; overflow-wrap:anywhere; }
  .cell .vi { font-size:10px; color:#8899ad; text-align:center; }
  h2 { font-size:17px; margin:26px 0 10px; }
  h3 { font-size:14px; margin:0 0 8px; }
  .pack { border:1px solid var(--line); border-radius:14px; background:#fff; padding:14px; margin-bottom:16px; }
  .pack-head { display:flex; flex-wrap:wrap; gap:8px 14px; align-items:baseline; justify-content:space-between; margin-bottom:10px; }
  .pack-head b { font-size:15px; }
  .pack-head small { color:var(--muted); }
  .badge { font-size:11px; border:1px solid var(--line); border-radius:999px; padding:2px 8px; color:var(--muted); }
  .swatch { width:16px; height:16px; border-radius:4px; border:1px solid #0002; display:inline-block; vertical-align:-3px; }
  dialog { border:0; border-radius:16px; padding:0; max-width:min(680px,94vw); width:100%; box-shadow:0 24px 60px #0b1b3340; }
  dialog::backdrop { background:#0b1b3373; }
  .dlg { padding:18px 20px 20px; }
  .dlg h3 { font-size:16px; margin:0 0 2px; }
  .dlg .sub { color:var(--muted); font-size:13px; margin-bottom:12px; }
  .previews { display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin-bottom:14px; }
  .previews > div { border-radius:12px; min-height:120px; display:flex; align-items:center; justify-content:center; border:1px solid var(--line); }
  .meta { font:12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; background:#f3f6fa; border-radius:10px; padding:10px 12px; white-space:pre-wrap; word-break:break-all; }
  .links { display:flex; flex-wrap:wrap; gap:8px; margin:12px 0 0; }
  .links a { font-size:13px; text-decoration:none; border:1px solid var(--line); border-radius:8px; padding:6px 10px; color:var(--accent); background:#fff; }
  .close { position:absolute; top:10px; right:12px; border:0; background:transparent; font-size:22px; line-height:1; cursor:pointer; color:var(--muted); }
  table { border-collapse:collapse; width:100%; font-size:12.5px; }
  th, td { border-bottom:1px solid var(--line); text-align:left; padding:5px 8px; }
  th { color:var(--muted); font-weight:600; }
  .note { font-size:12.5px; color:var(--muted); }
  code { background:#eef2f8; padding:1px 5px; border-radius:5px; font-size:12px; }
</style>
</head>
<body>
<header>
  <h1>Rà soát artwork icon TMS — 10 phong cách × 64 biểu tượng</h1>
  <p>Đây là sản phẩm thật: mỗi ô là một tệp SVG gốc trên lưới 24×24, nền trong suốt. Bảng dùng nền caro để nhìn xuyên nền; mọi mục đều tải được tệp gốc và ảnh PNG có kênh alpha. Ảnh xem trước chỉ để đối chiếu, tệp gốc nằm ở <code>svg/&lt;bộ&gt;/&lt;icon&gt;.svg</code>.</p>
</header>
<div class="wrap">
  <section class="panel">
    <div class="row">
      <label>Chế độ xem
        <span class="seg" id="mode">
          <button data-mode="packs" aria-pressed="true">Theo bộ</button>
          <button data-mode="glyphs" aria-pressed="false">Theo icon</button>
          <button data-mode="compare" aria-pressed="false">So 10 bộ</button>
        </span>
      </label>
      <label>Bộ
        <select id="pack"><option value="">Tất cả 10 bộ</option></select>
      </label>
      <label>Nền
        <span class="seg" id="bg">
          <button data-bg="checker" aria-pressed="true">Caro</button>
          <button data-bg="white" aria-pressed="false">Trắng</button>
          <button data-bg="dark" aria-pressed="false">Tối</button>
          <button data-bg="gray" aria-pressed="false">Xám</button>
        </span>
      </label>
      <label>Cỡ
        <input id="size" type="range" min="16" max="160" step="4" value="72" />
        <output id="sizeOut">72 px</output>
      </label>
      <label>Tìm
        <input id="q" type="search" placeholder="tên icon hoặc nhãn tiếng Việt" />
      </label>
    </div>
  </section>

  <section class="panel">
    <div class="row" style="justify-content:space-between">
      <div><b id="stat"></b></div>
      <div class="note">Tệp gốc: SVG 24×24 nền trong suốt · PNG alpha 64/128/256 px · manifest + báo cáo kèm theo</div>
    </div>
  </section>

  <div id="out"></div>

  <h2>Kiểm tra kỹ thuật tự động</h2>
  <table><thead><tr><th>Mã</th><th>Mức</th><th>Kết quả đo</th></tr></thead><tbody id="checks"></tbody></table>
  <p class="note">Bảng trên chỉ là phép đo tự động (cấu trúc tệp, alpha, khung mực, khoảng cách màu). Sản phẩm không tự kết luận đạt nghiệm thu; đánh giá thiết kế, đồng bộ và khác biệt phong cách thuộc hội đồng kiểm định.</p>
</div>

<dialog id="dlg">
  <button class="close" id="closeDlg" aria-label="Đóng">×</button>
  <div class="dlg" id="dlgBody"></div>
</dialog>

<script>
const DATA = ${json};
const $ = (s) => document.querySelector(s);
const src = (pack, glyph) => '../svg/' + pack + '/' + glyph + '.svg';
const state = { mode: 'packs', pack: '', bg: 'checker', size: 72, q: '' };
const bgStyle = () => state.bg === 'checker' ? 'checker' : '';
const bgColor = () => ({ white: '#fff', dark: '#0b1222', gray: '#e9edf3' }[state.bg] ?? '');

const packOptions = $('#pack');
for (const p of DATA.packs) packOptions.insertAdjacentHTML('beforeend', '<option value="' + p.id + '">' + p.name + '</option>');

function cell(f) {
  const img = '<img src="' + src(f.pack, f.glyph) + '" width="' + state.size + '" height="' + state.size + '" alt="" loading="lazy" />';
  return '<button class="cell ' + bgStyle() + '" style="background:' + (bgColor() || '#fff') + '" data-pack="' + f.pack + '" data-glyph="' + f.glyph + '" title="' + f.pack + '/' + f.glyph + '">' + img + '<span class="name">' + f.glyph + '</span><span class="vi">' + f.label + '</span></button>';
}

function render() {
  const q = state.q.trim().toLowerCase();
  const match = (f) => !q || f.glyph.includes(q) || f.label.toLowerCase().includes(q);
  const out = $('#out');
  const packs = DATA.packs.filter((p) => !state.pack || p.id === state.pack);
  let html = '';
  if (state.mode === 'packs') {
    for (const p of packs) {
      const items = DATA.files.filter((f) => f.pack === p.id && match(f));
      html += '<section class="pack"><div class="pack-head"><div><b>' + p.name + '</b> <small>' + p.vi + '</small></div><div><span class="badge"><span class="swatch" style="background:' + p.cardBg + '"></span> ' + p.mode + '</span> <span class="badge">' + items.length + '/64 icon</span></div></div><div class="grid" style="--cell:' + (state.size + 26) + 'px">' + items.map(cell).join('') + '</div></section>';
    }
  } else if (state.mode === 'glyphs') {
    const glyphs = DATA.glyphs.filter((g) => match({ glyph: g.name, label: g.label }));
    for (const g of glyphs) {
      const items = DATA.files.filter((f) => f.glyph === g.name && packs.some((p) => p.id === f.pack));
      html += '<section class="pack"><div class="pack-head"><div><b>' + g.name + '</b> <small>' + g.label + '</small></div><div><span class="badge">' + items.length + ' bộ</span></div></div><div class="grid" style="--cell:' + (state.size + 26) + 'px">' + items.map(cell).join('') + '</div></section>';
    }
  } else {
    const glyphs = DATA.glyphs.filter((g) => match({ glyph: g.name, label: g.label }));
    for (const p of packs) {
      html += '<h2>' + p.name + ' <small class="note">' + p.vi + '</small></h2><div class="grid" style="--cell:' + (state.size + 26) + 'px">' + glyphs.map((g) => cell(DATA.files.find((f) => f.pack === p.id && f.glyph === g.name))).join('') + '</div>';
    }
  }
  out.innerHTML = html;
  const shown = state.mode === 'packs' ? DATA.files.filter((f) => packs.some((p) => p.id === f.pack) && match(f)).length : DATA.files.filter((f) => packs.some((p) => p.id === f.pack) && match({ glyph: f.glyph, label: f.label })).length;
  $('#stat').textContent = 'Đang hiển thị ' + shown + ' / ' + DATA.files.length + ' tệp · ' + packs.length + ' bộ';
}

$('#mode').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.mode = b.dataset.mode;
  for (const x of $('#mode').children) x.setAttribute('aria-pressed', String(x === b));
  render();
});
$('#bg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.bg = b.dataset.bg;
  for (const x of $('#bg').children) x.setAttribute('aria-pressed', String(x === b));
  render();
});
$('#pack').addEventListener('change', (e) => { state.pack = e.target.value; render(); });
$('#q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('#size').addEventListener('input', (e) => { state.size = Number(e.target.value); $('#sizeOut').textContent = state.size + ' px'; render(); });

$('#out').addEventListener('click', (e) => {
  const b = e.target.closest('.cell'); if (!b) return;
  openDetail(b.dataset.pack, b.dataset.glyph);
});

function openDetail(pack, glyph) {
  const f = DATA.files.find((x) => x.pack === pack && x.glyph === glyph);
  const p = DATA.packs.find((x) => x.id === pack);
  const img = (size, bg) => '<img src="' + src(pack, glyph) + '" width="' + size + '" height="' + size + '" alt="" />';
  $('#dlgBody').innerHTML =
    '<h3>' + p.name + ' — ' + glyph + '</h3>' +
    '<div class="sub">' + f.label + ' · ' + p.vi + '</div>' +
    '<div class="previews">' +
      '<div class="checker">' + img(112) + '</div>' +
      '<div style="background:#fff">' + img(112) + '</div>' +
      '<div style="background:#0b1222">' + img(112) + '</div>' +
    '</div>' +
    '<div class="meta">tệp gốc : ' + f.svg + '\nviewBox  : 0 0 24 24 · nền trong suốt\npng alpha: ' + (f.png || '—') + '\nsha256   : ' + f.sha256 + '\nkích cỡ  : ' + f.bytes + ' bytes\nkhung mực: ' + (f.bbox ? f.bbox.w + ' × ' + f.bbox.h + ' · độ phủ ' + f.coverage + '% · pixel trong suốt ' + Math.round((f.transparentRatio || 0) * 100) + '%' : 'chưa đo (dựng không PNG)') + '</div>' +
    '<div class="links">' +
      '<a href="../' + f.svg + '" download>Tải SVG gốc</a>' +
      (f.png ? '<a href="../' + f.png + '" download>Tải PNG 64 (alpha)</a>' : '') +
      '<a href="../png/256/' + pack + '/' + glyph + '.png" download>Tải PNG 256 (alpha)</a>' +
    '</div>';
  $('#dlg').showModal();
}
$('#closeDlg').addEventListener('click', () => $('#dlg').close());

$('#checks').innerHTML = DATA.checks.map((c) => '<tr><td>' + c.id + '</td><td>' + c.level + '</td><td>' + c.detail + '</td></tr>').join('');
render();
</script>
</body>
</html>
`;
}
