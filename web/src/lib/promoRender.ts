// Vẽ ảnh quảng bá (JPEG 1080×1350, khung dọc cho Facebook/Zalo) bằng canvas trên máy. Chữ chỉ ghi dữ liệu thật của nhà xe; không có thì bỏ dòng đó.
import { layoutRects, type PromoLayout } from './promoPick';

export interface PromoText {
  company: string;              // tên nhà xe
  route?: string;               // tên tuyến (nếu chọn tuyến)
  price?: number;               // giá vé từ (đồng)
  hotline?: string;
  logo?: ImageBitmap | null;    // logo đã giải mã (trống thì không vẽ)
  plate?: string;               // biển số xe đã chọn (trống thì không vẽ)
  plateColor?: 'vang' | 'trang'; // loại biển: vàng (kinh doanh vận tải) hoặc trắng
}

export const PROMO_W = 1080;
export const PROMO_H = 1350;
const ACCENT = '#ffb400';
const FONT = '"Be Vietnam Pro", "Segoe UI", Arial, sans-serif';

/** Ảnh cắt vừa khung, giữ tỉ lệ, canh giữa (không méo). */
function drawCover(ctx: CanvasRenderingContext2D, img: ImageBitmap, r: { x: number; y: number; w: number; h: number }) {
  const s = Math.max(r.w / img.width, r.h / img.height);
  const sw = r.w / s, sh = r.h / s;
  const sx = (img.width - sw) / 2, sy = (img.height - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, r.x, r.y, r.w, r.h);
}

/** Chia chữ thành tối đa `maxLines` dòng vừa `maxW`; dòng cuối có "…" nếu bị cắt */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) shown[maxLines - 1] = shown[maxLines - 1]!.replace(/\s*\S*$/, '') + '…';
  return shown;
}

function drawLines(ctx: CanvasRenderingContext2D, lines: string[], x: number, y: number, lineH: number) {
  lines.forEach((l, i) => ctx.fillText(l, x, y + i * lineH));
}

export const priceText = (p: number) => `${Math.round(p).toLocaleString('vi-VN')}đ`;

/** Dựng ảnh quảng bá từ 2–3 ảnh đã tải thành ImageBitmap */
export function renderPromo(photos: ImageBitmap[], layout: PromoLayout, text: PromoText): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = PROMO_W;
  c.height = PROMO_H;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không vẽ được ảnh');

  ctx.fillStyle = '#0b2545';
  ctx.fillRect(0, 0, PROMO_W, PROMO_H);
  const rects = layoutRects(layout, photos.length, PROMO_W, PROMO_H, 12);
  photos.forEach((img, i) => drawCover(ctx, img, rects[i]!));

  // Nửa dưới tối dần để chữ đọc rõ trên mọi ảnh
  const g = ctx.createLinearGradient(0, PROMO_H * 0.5, 0, PROMO_H);
  g.addColorStop(0, 'rgba(7,22,44,0)');
  g.addColorStop(0.45, 'rgba(7,22,44,0.82)');
  g.addColorStop(1, 'rgba(7,22,44,0.95)');
  ctx.fillStyle = g;
  ctx.fillRect(0, PROMO_H * 0.5, PROMO_W, PROMO_H * 0.5);

  const pad = 56;
  const logoBox = 150;

  // Logo nhà xe (nếu có) trong thẻ trắng góc trên phải
  if (text.logo) {
    const x = PROMO_W - pad - logoBox, y = pad;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.beginPath();
    ctx.roundRect(x, y, logoBox, logoBox, 22);
    ctx.fill();
    ctx.restore();
    const s = Math.min((logoBox - 24) / text.logo.width, (logoBox - 24) / text.logo.height);
    const w = text.logo.width * s, h = text.logo.height * s;
    ctx.drawImage(text.logo, x + (logoBox - w) / 2, y + (logoBox - h) / 2, w, h);
  }

  // Tên nhà xe góc trên trái
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 46px ${FONT}`;
  const headW = PROMO_W - pad * 2 - (text.logo ? logoBox + 24 : 0);
  drawLines(ctx, wrapLines(ctx, text.company.toUpperCase(), headW, 2), pad, pad + 46, 56);
  ctx.shadowBlur = 0;

  // Biển số xe (kiểu biển nền vàng chữ đen) đặt dưới tên nhà xe
  if (text.plate) drawPlate(ctx, text.plate, text.plateColor ?? 'vang', pad, pad + 46 + 56 * 2 + 30);

  // Chữ dưới cùng, xếp từ dưới lên: hotline → giá → tên tuyến → nhãn "TUYẾN XE"
  const contentW = PROMO_W - pad * 2;
  let base = PROMO_H - 64;
  if (text.hotline) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 36px ${FONT}`;
    ctx.fillText(`Hotline đặt vé: ${text.hotline}`, pad, base);
  }
  base -= 86;
  if (text.price != null && Number.isFinite(text.price)) {
    ctx.fillStyle = ACCENT;
    ctx.font = `800 58px ${FONT}`;
    ctx.fillText(`Giá vé từ ${priceText(text.price)}`, pad, base);
    base -= 96;
  }
  if (text.route) {
    ctx.font = `800 62px ${FONT}`;
    const lines = wrapLines(ctx, text.route, contentW, 2);
    const first = base - (lines.length - 1) * 70;
    ctx.fillStyle = '#ffffff';
    drawLines(ctx, lines, pad, first, 70);
    ctx.fillStyle = ACCENT;
    ctx.font = `700 34px ${FONT}`;
    ctx.fillText('TUYẾN XE', pad, first - 66);
  }
  return c;
}

/** Biển số: nền vàng (xe kinh doanh vận tải) hoặc trắng (xe không kinh doanh), viền đen, chữ đen đậm; ghi đúng biển trong hồ sơ xe */
export function drawPlate(ctx: CanvasRenderingContext2D, plate: string, color: 'vang' | 'trang', x: number, y: number) {
  const text = plate.toUpperCase();
  const size = 66;
  ctx.font = `800 ${size}px ${FONT}`;
  const w = Math.max(320, Math.ceil(ctx.measureText(text).width) + 56);
  const h = 104;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = color === 'trang' ? '#ffffff' : '#ffd400';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#111111';
  ctx.stroke();
  ctx.fillStyle = '#111111';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 2);
  ctx.restore();
}

/** Ảnh JPEG để tải về / chia sẻ */
export function canvasJpeg(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('Không xuất được ảnh'))), 'image/jpeg', 0.92));
}
