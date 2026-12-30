// Kiểm tra bộ 01 và dựng ảnh preview/báo cáo. Chỉ đọc & ghép ảnh để kiểm định,
// không sửa artwork.
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '../lib/png.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'ai-src', 'ai-outline');
const OUT = join(HERE, '..', '..', 'public', 'assets', 'icon-pack-artwork', 'arena-acceptance', '01-ai-outline');
const NAMES = ['home', 'ticket', 'bus', 'analytics', 'settings'];
const BG = [238, 242, 247];

mkdirSync(join(OUT, 'raw'), { recursive: true });
mkdirSync(join(OUT, 'verification'), { recursive: true });

const load = (p) => decodePng(readFileSync(p));

/** Đo một icon: alpha, bbox, căn giữa, độ dày nét (xấp xỉ 2·diện tích/chu vi). */
function measure(file) {
  const img = load(file);
  const { width: W, height: H, data: d } = img;
  let ink = 0, perim = 0, minX = W, minY = H, maxX = -1, maxY = -1, r = 0, g = 0, b = 0;
  const on = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : d[(y * W + x) * 4 + 3] > 128 ? 1 : 0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (d[i + 3] > 128) {
        ink++; r += d[i]; g += d[i + 1]; b += d[i + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (!on(x - 1, y) || !on(x + 1, y) || !on(x, y - 1) || !on(x, y + 1)) perim++;
      }
    }
  }
  // Độ dày nét thực đo: độ dài lượt pixel liên tiếp phổ biến nhất trên các hàng/cột.
  const runs = [];
  for (let y = 0; y < H; y++) { let run = 0; for (let x = 0; x < W; x++) { if (d[(y * W + x) * 4 + 3] > 128) run++; else { if (run) runs.push(run); run = 0; } } if (run) runs.push(run); }
  for (let x = 0; x < W; x++) { let run = 0; for (let y = 0; y < H; y++) { if (d[(y * W + x) * 4 + 3] > 128) run++; else { if (run) runs.push(run); run = 0; } } if (run) runs.push(run); }
  const hist = {};
  for (const r of runs) if (r < 200) hist[r] = (hist[r] || 0) + 1;
  const modalRun = Number(Object.entries(hist).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0);
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const corner = (x, y) => d[(y * W + x) * 4 + 3];
  const buf = readFileSync(file);
  return {
    width: W, height: H,
    colorType: buf[25], colorTypeName: buf[25] === 6 ? 'RGBA' : buf[25] === 2 ? 'RGB' : String(buf[25]),
    bitDepth: buf[24],
    corners: [corner(0, 0), corner(W - 1, 0), corner(0, H - 1), corner(W - 1, H - 1)],
    strokePxModal: modalRun,
    strokePctModal: +((modalRun / Math.max(bw, bh)) * 100).toFixed(2),
    strokePx: +(perim ? (2 * ink) / perim : 0).toFixed(1),
    strokePct: +(((perim ? (2 * ink) / perim : 0) / Math.max(bw, bh)) * 100).toFixed(2),
    bbox: { x: minX, y: minY, w: bw, h: bh },
    fillOfCanvas: +((Math.max(bw, bh) / W) * 100).toFixed(1),
    centerOffset: { x: +((minX + maxX + 1) / 2 - W / 2).toFixed(1), y: +((minY + maxY + 1) / 2 - H / 2).toFixed(1) },
    inkPct: +((ink / (W * H)) * 100).toFixed(1),
    meanColor: `#${[r, g, b].map((v) => Math.round(v / ink).toString(16).padStart(2, '0')).join('')}`,
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

/** Ghép ảnh RGBA lên nền đặc (không nhúng caro vào artwork). */
function overBackground(img, bg = BG) {
  const { width: W, height: H, data: d } = img;
  const out = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const a = d[i * 4 + 3] / 255;
    out[i * 4] = Math.round(d[i * 4] * a + bg[0] * (1 - a));
    out[i * 4 + 1] = Math.round(d[i * 4 + 1] * a + bg[1] * (1 - a));
    out[i * 4 + 2] = Math.round(d[i * 4 + 2] * a + bg[2] * (1 - a));
    out[i * 4 + 3] = 255;
  }
  return { width: W, height: H, data: out };
}

const sample = (img, sx, sy) => {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(sx)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(sy)));
  return (y0 * img.width + x0) * 4;
};

/** Thu nhỏ bilinear rồi phóng to nearest để xem ở mức 24 px. */
function scaleTo(img, size, upscale = 1) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = (x + 0.5) * img.width / size - 0.5;
      const sy = (y + 0.5) * img.height / size - 0.5;
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
      let acc = [0, 0, 0, 0];
      for (const [dx, dy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
        const i = sample(img, x0 + dx, y0 + dy);
        acc[0] += img.data[i] * w; acc[1] += img.data[i + 1] * w; acc[2] += img.data[i + 2] * w; acc[3] += img.data[i + 3] * w;
      }
      const o = (y * size + x) * 4;
      out[o] = Math.round(acc[0]); out[o + 1] = Math.round(acc[1]); out[o + 2] = Math.round(acc[2]); out[o + 3] = Math.round(acc[3]);
    }
  }
  const small = { width: size, height: size, data: out };
  if (upscale === 1) return small;
  const big = Buffer.alloc(size * upscale * size * upscale * 4);
  for (let y = 0; y < size * upscale; y++) {
    for (let x = 0; x < size * upscale; x++) {
      const i = sample(small, x / upscale, y / upscale);
      const o = (y * size * upscale + x) * 4;
      big[o] = small.data[i]; big[o + 1] = small.data[i + 1]; big[o + 2] = small.data[i + 2]; big[o + 3] = small.data[i + 3];
    }
  }
  return { width: size * upscale, height: size * upscale, data: big };
}

// ── 1. sao chép bản hoàn thiện + ảnh AI gốc ───────────────────────────────
for (const name of NAMES) {
  copyFileSync(join(SRC, `${name}-final-1024.png`), join(OUT, `${name}.png`));
  copyFileSync(join(SRC, `${name}.png`), join(OUT, 'raw', `${name}-ai-raw.png`));
}

// ── 2. bảng preview 5 icon trên nền trung tính ────────────────────────────
const CELL = 340, GAP = 20, PAD = 24;
const W = NAMES.length * CELL + (NAMES.length - 1) * GAP + PAD * 2;
const H = CELL + PAD * 2;
const board = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) { board[i * 4] = BG[0]; board[i * 4 + 1] = BG[1]; board[i * 4 + 2] = BG[2]; board[i * 4 + 3] = 255; }
NAMES.forEach((name, n) => {
  const img = load(join(OUT, `${name}.png`));
  const ox = PAD + n * (CELL + GAP), oy = PAD;
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const i = sample(img, x * img.width / CELL, y * img.height / CELL);
      const a = img.data[i + 3] / 255;
      const o = ((oy + y) * W + ox + x) * 4;
      board[o] = Math.round(img.data[i] * a + BG[0] * (1 - a));
      board[o + 1] = Math.round(img.data[i + 1] * a + BG[1] * (1 - a));
      board[o + 2] = Math.round(img.data[i + 2] * a + BG[2] * (1 - a));
    }
  }
});
writeFileSync(join(OUT, 'verification', 'preview-pack01-neutral-bg.png'), encodePng(W, H, board));

// ── 3. hàng kiểm tra độ rõ khi thu nhỏ (48 / 32 / 24 px, phóng 8× để xem) ──
const SIZES = [48, 32, 24];
const UP = 8, ROW_H = Math.max(...SIZES) * UP + 40;
const rowW = NAMES.length * (Math.max(...SIZES) * UP + GAP) + PAD * 2;
const row = Buffer.alloc(rowW * ROW_H * 4);
for (let i = 0; i < rowW * ROW_H; i++) { row[i * 4] = 255; row[i * 4 + 1] = 255; row[i * 4 + 2] = 255; row[i * 4 + 3] = 255; }
NAMES.forEach((name, n) => {
  const img = load(join(OUT, `${name}.png`));
  let cursorX = PAD + n * (Math.max(...SIZES) * UP + GAP);
  SIZES.forEach((size) => {
    const big = overBackground(scaleTo(img, size, UP), [255, 255, 255]);
    for (let y = 0; y < big.height; y++) {
      for (let x = 0; x < big.width; x++) {
        const i = (y * big.width + x) * 4;
        const o = ((20 + y) * rowW + cursorX + x) * 4;
        row[o] = big.data[i]; row[o + 1] = big.data[i + 1]; row[o + 2] = big.data[i + 2]; row[o + 3] = 255;
      }
    }
    cursorX += size * UP + 8;
  });
});
writeFileSync(join(OUT, 'verification', 'legibility-48-32-24px.png'), encodePng(rowW, ROW_H, row));

// ── 4. báo cáo ───────────────────────────────────────────────────────────
const items = NAMES.map((name) => ({ name, file: `${name}.png`, raw: `raw/${name}-ai-raw.png`, ...measure(join(OUT, `${name}.png`)) }));
function report_spread_check(list) {
  const px = list.map((i) => i.strokePxModal);
  return Math.max(...px) / Math.min(...px) <= 1.15;
}
const strokes = items.map((i) => i.strokePct);
const report = {
  pack: '01-ai-outline',
  generatedBy: 'Arena image generation tool (model name not exposed by the tool)',
  method: 'one generation call per icon, reference image passed for style lock; background removed by flood-fill + global white keying (no redraw)',
  count: items.length,
  items,
  consistency: {
    strokeModalPx: items.map((i) => i.strokePxModal),
    strokePctMin: Math.min(...strokes),
    strokePctMax: Math.max(...strokes),
    strokeSpreadRatio: +(Math.max(...strokes) / Math.min(...strokes)).toFixed(2),
    meanColor: items.map((i) => i.meanColor),
    fillOfCanvas: items.map((i) => i.fillOfCanvas),
  },
  checks: {
    allSize1024: items.every((i) => i.width === 1024 && i.height === 1024),
    allPngRGBA: items.every((i) => i.colorType === 6),
    allCornersTransparent: items.every((i) => i.corners.every((a) => a === 0)),
    allCenteredWithin8px: items.every((i) => Math.abs(i.centerOffset.x) <= 8 && Math.abs(i.centerOffset.y) <= 8),
    allFilledBand75to85: items.every((i) => i.fillOfCanvas >= 75 && i.fillOfCanvas <= 85),
  strokeWeightSpreadUnder1_15: report_spread_check(items),
    uniqueFiles: new Set(items.map((i) => i.sha256)).size === items.length,
  },
};
writeFileSync(join(OUT, 'verification', 'report.json'), JSON.stringify(report, null, 2));

const md = [];
md.push('# Kiểm tra bộ 01 · AI Outline\n');
md.push('| Icon | Kích thước | PNG | RGBA | 4 góc alpha | Lệch tâm (px) | Nét (% cạnh) | Lấp khung | Màu TB | sha256 | Ảnh gốc |');
md.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const i of items) {
  md.push(`| ${i.name} | ${i.width}×${i.height} | PNG | ${i.colorTypeName} | ${i.corners.join(', ')} | ${i.centerOffset.x}, ${i.centerOffset.y} | ${i.strokePct} | ${i.fillOfCanvas}% | ${i.meanColor} | ${i.sha256.slice(0, 12)}… | \`${i.raw}\` |`);
}
md.push('\n## Đồng bộ');
md.push(`- Độ dày nét (đo theo lượt pixel liên tiếp phổ biến nhất): ${report.consistency.strokeModalPx.join(' / ')} px`);
md.push(`- Độ dày nét tương đối: ${report.consistency.strokePctMin}% – ${report.consistency.strokePctMax}% (tỷ lệ max/min = ${report.consistency.strokeSpreadRatio})`);
md.push(`- Lấp khung: ${report.consistency.fillOfCanvas.join('% / ')}%`);
md.push(`- Màu trung bình: ${report.consistency.meanColor.join(', ')}`);
md.push('\n## Kết luận máy kiểm');
for (const [k, v] of Object.entries(report.checks)) md.push(`- ${k}: ${v ? '✔' : '✘'}`);
writeFileSync(join(OUT, 'verification', 'report.md'), md.join('\n') + '\n');

console.log(JSON.stringify(report.checks, null, 1));
console.log('stroke', strokes.join(' / '), 'spread', report.consistency.strokeSpreadRatio);
