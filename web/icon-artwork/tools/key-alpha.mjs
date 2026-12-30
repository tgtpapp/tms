// Tách nền ảnh AI (nền trắng) thành kênh alpha thật, crop về nội dung rồi chuẩn hoá 1024×1024.
// Đây là xử lý điểm ảnh trên ảnh do model sinh ra — KHÔNG vẽ lại, KHÔNG dùng SVG/canvas.
//
//   node tools/key-alpha.mjs <input.png> <output.png> [--margin=0.06] [--size=1024]
//
// Nguyên tắc:
//  1. Flood-fill từ 4 biên qua các pixel "gần trắng" (nền) → vùng nền.
//  2. Pixel nền = alpha 0. Pixel viền tiếp giáp nền: alpha suy ra từ độ sáng để khử viền trắng.
//  3. Crop theo bao nội dung, thêm lề đều, resample bilinear về kích thước đích.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { decodePng, encodePng } from '../lib/png.mjs';

const args = process.argv.slice(2);
const input = args[0];
const output = args[1];
const opts = Object.fromEntries(args.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v === undefined ? true : Number(v)];
}));
if (!input || !output) {
  console.error('usage: node tools/key-alpha.mjs <input.png> <output.png> [--margin=0.06] [--size=1024] [--tol=18]');
  process.exit(1);
}
const margin = opts.margin ?? 0.06;
const targetSize = opts.size ?? 1024;
const tol = opts.tol ?? 18;

const img = decodePng(readFileSync(input));
const { width: W, height: H, data } = img;
const px = (x, y) => (y * W + x) * 4;
const isLight = (i) => {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  const min = Math.min(r, g, b);
  return min >= 255 - tol * 3 && Math.max(r, g, b) - min <= tol;
};

// 1) nền: flood fill từ biên + (tuỳ chọn) mọi vùng trắng bị bao kín bên trong
const bg = new Uint8Array(W * H);
const globalWhite = opts.global === true; // icon outline: lòng hình phải rỗng hoàn toàn
const queue = [];
const push = (x, y) => {
  const p = y * W + x;
  if (bg[p]) return;
  if (!isLight(p * 4)) return;
  bg[p] = 1;
  queue.push(p);
};
for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
while (queue.length) {
  const p = queue.pop();
  const x = p % W, y = (p - x) / W;
  if (x > 0) push(x - 1, y);
  if (x < W - 1) push(x + 1, y);
  if (y > 0) push(x, y - 1);
  if (y < H - 1) push(x, y + 1);
}

if (globalWhite) {
  // Mọi pixel "gần trắng" đều là nền — kể cả vùng bị đường viền bao kín.
  for (let p = 0; p < W * H; p++) if (isLight(p * 4)) bg[p] = 1;
}

// 2) alpha: nền = 0; viền tiếp giáp nền = suy từ độ sáng; còn lại = 255
const out = Buffer.alloc(W * H * 4);
let minX = W, minY = H, maxX = -1, maxY = -1;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const p = y * W + x;
    const i = p * 4;
    const o = i;
    let a = 255;
    if (bg[p]) {
      a = 0;
    } else {
      const near = (x > 0 && bg[p - 1]) || (x < W - 1 && bg[p + 1]) || (y > 0 && bg[p - W]) || (y < H - 1 && bg[p + W]);
      if (near) {
        // Điểm viền: độ "đậm" so với trắng quyết định alpha, rồi khử màu trắng bị trộn.
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const lum = (r + g + b) / 3;
        const cover = Math.min(1, Math.max(0, (255 - lum) / 90));
        a = Math.round(cover * 255);
        if (a > 0 && a < 255) {
          const k = 255 / Math.max(1, cover * 255);
          out[o] = Math.min(255, Math.round((r - 255 * (1 - cover)) * k));
          out[o + 1] = Math.min(255, Math.round((g - 255 * (1 - cover)) * k));
          out[o + 2] = Math.min(255, Math.round((b - 255 * (1 - cover)) * k));
          out[o + 3] = a;
          if (a > 8) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
          continue;
        }
      }
    }
    out[o] = data[i];
    out[o + 1] = data[i + 1];
    out[o + 2] = data[i + 2];
    out[o + 3] = a;
    if (a > 8) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
}
if (maxX < 0) {
  console.error('Không tìm thấy nội dung sau khi tách nền.');
  process.exit(2);
}

// 3) crop + chuẩn hoá vuông + resample
const cw = maxX - minX + 1;
const ch = maxY - minY + 1;
const side = Math.max(cw, ch);
const pad = Math.round(side * margin);
const box = side + pad * 2;
const cx = minX + cw / 2;
const cy = minY + ch / 2;
const sample = (sx, sy) => {
  const x0 = Math.max(0, Math.min(W - 1, Math.floor(sx)));
  const y0 = Math.max(0, Math.min(H - 1, Math.floor(sy)));
  return px(x0, y0);
};
const dst = Buffer.alloc(targetSize * targetSize * 4);
const scale = targetSize / box;
for (let y = 0; y < targetSize; y++) {
  for (let x = 0; x < targetSize; x++) {
    // bilinear trong không gian ảnh nguồn
    const sx = cx - box / 2 + (x + 0.5) / scale - 0.5;
    const sy = cy - box / 2 + (y + 0.5) / scale - 0.5;
    const x0 = Math.floor(sx), y0 = Math.floor(sy);
    const fx = sx - x0, fy = sy - y0;
    let acc = [0, 0, 0, 0];
    for (const [dx, dy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const i = sample(x0 + dx, y0 + dy);
      acc[0] += out[i] * w; acc[1] += out[i + 1] * w; acc[2] += out[i + 2] * w; acc[3] += out[i + 3] * w;
    }
    const o = (y * targetSize + x) * 4;
    dst[o] = Math.round(acc[0]); dst[o + 1] = Math.round(acc[1]); dst[o + 2] = Math.round(acc[2]); dst[o + 3] = Math.round(acc[3]);
  }
}
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, encodePng(targetSize, targetSize, dst));

// 4) tự kiểm tra
const corner = (x, y) => dst[(y * targetSize + x) * 4 + 3];
const corners = [corner(0, 0), corner(targetSize - 1, 0), corner(0, targetSize - 1), corner(targetSize - 1, targetSize - 1)];
let opaque = 0;
for (let i = 3; i < dst.length; i += 4) if (dst[i] > 8) opaque++;
console.log(JSON.stringify({
  output, size: targetSize, source: `${W}×${H}`,
  contentBox: { w: cw, h: ch }, corners, coverage: +(opaque / (targetSize * targetSize)).toFixed(3),
}, null, 0));
