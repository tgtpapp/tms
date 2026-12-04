// Tạo PDF không cần thư viện (như app cũ): mỗi trang HTML → ảnh (SVG foreignObject) → JPEG → ghép vào PDF A4.
// HTML trang phải tự chứa kiểu (style inline), ảnh phải là data URL.
import { sanitizeHtml } from './sanitize';

export interface PdfPage { w: number; h: number; d: Uint8Array; land: boolean; idx?: boolean }

// Bảng 16 màu cho giấy tờ chữ (lưu hàng loạt): 12 mức xám + đỏ, xanh dương, xanh đậm, xanh lá.
// Ảnh 4 bit nén Flate: nhỏ hơn JPEG ~10 lần (≈20 KB / trang A4) mà chữ vẫn sắc nét.
const PAL: [number, number, number][] = [...Array.from({ length: 12 }, (_, i) => { const v = Math.round((i * 255) / 11); return [v, v, v] as [number, number, number]; }),
  [185, 28, 28], [29, 78, 216], [30, 58, 138], [21, 128, 61]];
const PAL_HEX = PAL.map((c) => c.map((v) => v.toString(16).padStart(2, '0')).join('')).join('');
const canIdx = typeof CompressionStream !== 'undefined';

async function idx4(g: CanvasRenderingContext2D, w: number, h: number): Promise<Uint8Array> {
  const d = g.getImageData(0, 0, w, h).data, rowB = Math.ceil(w / 2), out = new Uint8Array(rowB * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = d[i]!, gg = d[i + 1]!, b = d[i + 2]!;
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), lum = r * 0.299 + gg * 0.587 + b * 0.114;
      let k: number;
      if (mx - mn < 48 || lum > 200) k = Math.round((lum / 255) * 11);
      else { k = 12; let best = Infinity; for (let j = 12; j < 16; j++) { const c = PAL[j]!, e = (c[0] - r) ** 2 + (c[1] - gg) ** 2 + (c[2] - b) ** 2; if (e < best) { best = e; k = j; } } }
      const o = y * rowB + (x >> 1);
      out[o] = (out[o] ?? 0) | ((x & 1) ? k : k << 4);
    }
  }
  const z = new Blob([out]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(z).arrayBuffer());
}
const PAD = Math.round((12 / 25.4) * 96);   // lề 12 mm

/** Kích thước vùng nội dung (px) của 1 trang A4 dọc / ngang. */
export const pageBox = (land: boolean) => ({ w: (land ? 1123 : 794) - PAD * 2, h: (land ? 794 : 1123) - PAD * 2 });

/** Khung văn bản hành chính (NĐ 30/2020, Phụ lục I): lề trên/dưới 20 mm, trái 30 mm, phải 15 mm
 *  (trang đã có lề 12 mm nên khung chỉ thêm 8 mm trên/dưới, 18 mm trái, 3 mm phải). TNR 13 pt, giãn dòng 1,15 (mẫu GX-TGTP), căn đều hai lề, màu đen. */
export const OFFICIAL_FRAME_STYLE = "position:relative;box-sizing:border-box;padding:8mm 3mm 8mm 18mm;font-family:'Times New Roman',serif;font-size:13pt;line-height:1.15;text-align:justify;color:#000";
/** Lề khung ngang / dọc (px) để chia trang đúng vùng chữ. */
const FRAME_X = Math.round((21 / 25.4) * 96), FRAME_Y = Math.round((16 / 25.4) * 96);
/** Một trang văn bản hành chính; pageNo: số trang (từ trang 2), in giữa phía trên, cỡ 13 pt. */
export const officialFrame = (html: string, pageNo?: number) =>
  `<div style="${OFFICIAL_FRAME_STYLE}">${pageNo ? `<div style="position:absolute;top:5mm;left:0;right:0;text-align:center;font-size:13pt">${pageNo}</div>` : ''}${html}</div>`;

/** Đo chiều cao nội dung khi đặt trong khung rộng w (px). */
function measure(html: string, w: number): number {
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:-10000px;top:0;width:${w}px;visibility:hidden;font-family:'Times New Roman',serif`;
  box.innerHTML = sanitizeHtml(html);
  document.body.appendChild(box);
  const h = box.scrollHeight;
  box.remove();
  return h;
}

// scale 2 ≈ 190 dpi trên A4 (trước là 1.4 ≈ 134 dpi, chữ nhòe khi phóng to / xem trên điện thoại)
/** compact: giấy tờ chữ lưu hàng loạt → ảnh 16 màu nén (tệp nhỏ, gửi nhanh). */
export async function pageImg(html: string, land: boolean, scale = 2, compact = false): Promise<PdfPage> {
  const W = land ? 1123 : 794, H = land ? 794 : 1123, { w, h } = pageBox(land);
  const real = measure(html, w);
  const k = real > h ? h / real : 1;                // nội dung dài hơn trang: thu nhỏ cho vừa 1 trang
  const inner = `<div style="width:${w / k}px;transform:scale(${k});transform-origin:0 0;font-family:'Times New Roman',serif;color:#000">${html}</div>`;
  const wrap = document.createElement('div');
  wrap.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  wrap.style.cssText = `width:${W}px;height:${H}px;box-sizing:border-box;padding:${PAD}px;background:#fff;overflow:hidden`;
  wrap.innerHTML = sanitizeHtml(inner);
  const xml = new XMLSerializer().serializeToString(wrap);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;
  const img = new Image();
  await new Promise<void>((ok, no) => {
    img.onload = () => ok();
    img.onerror = () => no(new Error('Không dựng được trang PDF'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const c = document.createElement('canvas');
  c.width = Math.round(W * scale);
  c.height = Math.round(H * scale);
  const g = c.getContext('2d');
  if (!g) throw new Error('Trình duyệt không vẽ được trang PDF');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  if (compact && canIdx) return { w: c.width, h: c.height, d: await idx4(g, c.width, c.height), land, idx: true };
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.78));
  if (!blob) throw new Error('Không tạo được ảnh trang PDF');
  return { w: c.width, h: c.height, d: new Uint8Array(await blob.arrayBuffer()), land };
}

export function makePdf(pages: PdfPage[]): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], off: number[] = [];
  let len = 0;
  const put = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n: number, body: string) => { off[n] = len; put(`${n} 0 obj\n${body}\nendobj\n`); };
  const N = pages.length;
  put('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${N} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((p, i) => {
    const pw = p.land ? 841.89 : 595.28, ph = p.land ? 595.28 : 841.89, pg = 3 + i * 3, ct = pg + 1, im = pg + 2;
    const c = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`);
    obj(ct, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
    off[im] = len;
    put(p.idx
      ? `${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace [/Indexed /DeviceRGB 15 <${PAL_HEX}>] /BitsPerComponent 4 /Filter /FlateDecode /Length ${p.d.length} >>\nstream\n`
      : `${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.d.length} >>\nstream\n`);
    put(p.d);
    put('\nendstream\nendobj\n');
  });
  const total = 3 + N * 3, xr = len;
  let t = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) t += `${String(off[i]).padStart(10, '0')} 00000 n \n`;
  put(`${t}trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}

export function bytesToBase64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Tải ảnh (link có hạn) về thành data URL để vẽ được vào PDF; lỗi thì trả null. */
export async function toDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const b = await r.blob();
    return await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.onerror = () => ok(null); f.readAsDataURL(b); });
  } catch {
    return null;
  }
}

/** Chia các khối HTML thành các trang A4 (đo chiều cao thật), dùng cho văn bản dài như hợp đồng. Khối dài hơn 1 trang đứng riêng 1 trang. */
export function paginate(blocks: string[], land = false, frame = false): string[] {
  const { w, h } = pageBox(land);
  // frame: mỗi trang có khung văn bản hành chính (đo đúng vùng chữ, trang từ 2 có số trang)
  const tw = frame ? w - FRAME_X : w, limit = (frame ? h - FRAME_Y : h) * 0.96;
  const pages: string[] = [];
  const close = (cur: string[]) => pages.push(frame ? officialFrame(cur.join(''), pages.length ? pages.length + 1 : undefined) : cur.join(''));
  let cur: string[] = [], used = 0;
  for (const b of blocks) {
    const bh = measure(`<div style="display:flow-root">${b}</div>`, tw);
    if (cur.length && used + bh > limit) { close(cur); cur = []; used = 0; }
    cur.push(`<div style="display:flow-root">${b}</div>`);
    used += bh;
  }
  if (cur.length) close(cur);
  return pages;
}
