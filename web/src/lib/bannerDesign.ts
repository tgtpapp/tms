// Thiết kế banner quảng bá (giai đoạn 1): 7 kiểu mẫu vẽ trên canvas 1200×750, dùng ảnh trong kho banner.
// Thuần: không gọi mạng và không ghi database. Tên nhà xe, logo, hotline, tuyến lấy từ app hoặc do người dùng nhập.

export const DESIGN_W = 1200;
export const DESIGN_H = 750;

export const TEMPLATES = [
  { id: 'gioi_thieu', name: 'Giới thiệu nhà xe', description: 'Nhận diện thương hiệu, logo và thông điệp chính' },
  { id: 'tuyen', name: 'Quảng cáo tuyến vận tải', description: 'Làm nổi bật điểm đi, điểm đến và tuyến xe' },
  { id: 'phuong_tien', name: 'Giới thiệu phương tiện', description: 'Tập trung hình ảnh xe và thông tin phương tiện' },
  { id: 'lich_chay', name: 'Thông báo lịch chạy', description: 'Thông tin tuyến, lịch và giờ khởi hành' },
  { id: 'chao_ngay', name: 'Chào ngày mới', description: 'Lời chúc hằng ngày, thay đổi theo ngày' },
  { id: 'dich_vu', name: 'Quảng bá dịch vụ vận chuyển', description: 'Trình bày các tiện ích và dịch vụ nhà xe' },
  { id: 'su_kien', name: 'Theo lễ, Tết và sự kiện', description: 'Banner theo mùa, dịp lễ và chương trình đặc biệt' },
  { id: 'cinematic', name: 'Điện ảnh – toàn cảnh', description: 'Ảnh nền tràn khung, chữ phong cách điện ảnh' },
  { id: 'split', name: 'Ảnh lớn – nội dung nổi bật', description: 'Bố cục chia đôi, ảnh xe là điểm nhấn' },
  { id: 'minimal', name: 'Tối giản cao cấp', description: 'Nhiều khoảng thở, tinh gọn và hiện đại' },
  { id: 'premium', name: 'Thương hiệu sang trọng', description: 'Khung viền cao cấp, tôn vinh thương hiệu' },
  { id: 'promo', name: 'Quảng bá dịch vụ nổi bật', description: 'Thẻ nội dung nổi bật, phù hợp ưu đãi' },
] as const;
export type TemplateId = (typeof TEMPLATES)[number]['id'];

export const PALETTES = [
  { name: 'Xanh ngọc', bg: '#0f766e', accent: '#fbbf24', ink: '#ffffff' },
  { name: 'Xanh navy', bg: '#1e3a8a', accent: '#67e8f9', ink: '#ffffff' },
  { name: 'Đỏ', bg: '#9f1239', accent: '#fde68a', ink: '#ffffff' },
  { name: 'Vàng kim', bg: '#7c5a00', accent: '#fff7d6', ink: '#ffffff' },
  { name: 'Xanh lá', bg: '#166534', accent: '#bbf7d0', ink: '#ffffff' },
  { name: 'Tím', bg: '#4c1d95', accent: '#f0abfc', ink: '#ffffff' },
  { name: 'Đêm sang trọng', bg: '#111827', accent: '#d6b36a', ink: '#fffaf0' },
  { name: 'Trắng xanh', bg: '#eaf4ff', accent: '#0b63b6', ink: '#102a43' },
  { name: 'Đỏ champagne', bg: '#7f1d1d', accent: '#f5d28b', ink: '#fff7ed' },
  { name: 'Than chì', bg: '#20252d', accent: '#7dd3fc', ink: '#f8fafc' },
] as const;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Số ngày từ mốc Unix (theo ngày YYYY-MM-DD). */
export function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

const EPOCH = dayNumber('2025-01-01');

/**
 * Mẫu tự động của ngày: 7 ngày liên tiếp không trùng mẫu nào.
 * Tính lại từ mốc 2025-01-01 (cùng ngày luôn cho cùng kết quả, không cần lưu); mỗi ngày chọn
 * ngẫu nhiên (theo hạt giống của ngày) trong các mẫu chưa dùng trong 6 ngày trước đó.
 * Ngày trước 2025-01-01 được tính từ một mốc riêng (chỉ để không lỗi, không dùng thực tế).
 */
export function autoTemplate(day: string): TemplateId {
  const target = dayNumber(day);
  const ids = TEMPLATES.map((t) => t.id) as TemplateId[];
  const recent: TemplateId[] = [];
  const start = Math.min(EPOCH, target - 6);
  for (let n = start; n <= target; n++) {
    const d = new Date(n * 86400000).toISOString().slice(0, 10);
    const avail = ids.filter((id) => !recent.includes(id));
    const pick = avail[hash(`mau-${d}`) % avail.length];
    recent.push(pick);
    if (recent.length > TEMPLATES.length - 1) recent.shift();
  }
  return recent[recent.length - 1];
}

/** Bảng màu tự động của ngày (đổi theo ngày). */
export function autoPalette(day: string): number {
  return hash(`mau-${day}`) % PALETTES.length;
}

export interface DesignSpec {
  template: TemplateId;
  palette: number;
  day: string;
  brand: string;
  title: string;
  slogan: string;
  route: string;
  hotline: string;
  plate: string;
  photo: HTMLImageElement | null;
  logo: HTMLImageElement | null;
}

const FONT = '"Be Vietnam Pro", Arial, sans-serif';

function ddmmyyyy(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

/** Vẽ ảnh phủ kín khung (cắt đều, không méo). */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number): void {
  const s = Math.max(w / img.width, h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

/** Logo đặt trong khung trắng bo góc, giữ tỉ lệ. */
function drawLogo(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, x: number, y: number, size: number): void {
  if (!img) return;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 14);
  ctx.fill();
  const s = Math.min((size - 16) / img.width, (size - 16) / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
  ctx.restore();
}

/** Ngắt dòng theo độ rộng; trả về các dòng. */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = words[0];
    for (const w of words.slice(1)) {
      const test = `${line} ${w}`;
      if (ctx.measureText(test).width <= maxW) line = test;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

/** Vẽ đoạn chữ (tự ngắt dòng) từ (x, y); trả về y của dòng kế tiếp. */
function para(
  ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number,
  size: number, weight: number, color: string, align: CanvasTextAlign = 'left', lh = 1.25,
): number {
  if (!text.trim()) return y;
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  let cy = y;
  for (const line of wrap(ctx, text, maxW)) {
    ctx.fillText(line, x, cy);
    cy += size * lh;
  }
  return cy;
}

/** Vẽ toàn bộ banner theo kiểu mẫu và bảng màu. */
export function drawDesign(ctx: CanvasRenderingContext2D, s: DesignSpec): void {
  const W = DESIGN_W;
  const H = DESIGN_H;
  const p = PALETTES[((s.palette % PALETTES.length) + PALETTES.length) % PALETTES.length];
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, W, H);
  const hotline = s.hotline.trim() ? `Hotline: ${s.hotline.trim()}` : '';
  const heading = s.title.trim() || s.brand;
  const bottom = (color: string, align: CanvasTextAlign, x: number) => {
    if (hotline) para(ctx, hotline, x, H - 92, 1000, 40, 700, color, align);
    if (s.brand.trim()) para(ctx, s.brand, x, H - 46, 1000, 26, 500, color, align);
  };

  switch (s.template) {
    case 'gioi_thieu': {
      if (s.photo) drawCover(ctx, s.photo, 600, 0, 600, H);
      drawLogo(ctx, s.logo, 56, 56, 120);
      para(ctx, heading, 56, 210, 500, 66, 800, p.ink, 'left', 1.15);
      para(ctx, s.slogan, 56, 430, 500, 34, 500, p.accent, 'left');
      bottom(p.ink, 'left', 56);
      break;
    }
    case 'tuyen': {
      if (s.photo) drawCover(ctx, s.photo, 0, 0, W, 400);
      ctx.fillStyle = 'rgba(0,0,0,.22)';
      ctx.fillRect(0, 400, W, H - 400);
      para(ctx, 'TUYẾN VẬN TẢI', 60, 420, 1080, 28, 700, p.accent);
      let y = para(ctx, heading, 60, 466, 1080, 58, 800, p.ink, 'left', 1.12);
      if (s.route.trim()) y = para(ctx, s.route, 60, Math.max(548, y + 14), 1080, 36, 700, p.accent);
      if (s.slogan.trim()) para(ctx, s.slogan, 60, Math.max(604, y + 12), 1080, 26, 500, p.ink);
      bottom(p.ink, 'left', 60);
      break;
    }
    case 'phuong_tien': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(50, 40, W - 100, 540);
      if (s.photo) drawCover(ctx, s.photo, 60, 50, W - 120, 520);
      if (s.plate.trim()) {
        ctx.font = `800 40px ${FONT}`;
        const label = `BIỂN SỐ ${s.plate.trim()}`;
        const w = ctx.measureText(label).width + 56;
        ctx.fillStyle = p.accent;
        ctx.beginPath();
        ctx.roundRect(60, 610, w, 64, 12);
        ctx.fill();
        para(ctx, label, 88, 620, w, 40, 800, p.bg);
      }
      para(ctx, heading, W - 60, 616, 620, 40, 800, p.ink, 'right');
      bottom(p.ink, 'left', 60);
      break;
    }
    case 'lich_chay': {
      if (s.photo) drawCover(ctx, s.photo, 0, 0, 520, H);
      para(ctx, 'LỊCH CHẠY', 580, 70, 580, 34, 800, p.accent);
      let y = para(ctx, heading, 580, 120, 580, 54, 800, p.ink, 'left', 1.12);
      if (s.route.trim()) y = para(ctx, 'Tuyến: ' + s.route, 580, y + 24, 580, 32, 700, p.accent);
      if (s.slogan.trim()) para(ctx, s.slogan, 580, y + 24, 580, 30, 500, p.ink);
      bottom(p.ink, 'left', 580);
      break;
    }
    case 'chao_ngay': {
      if (s.photo) drawCover(ctx, s.photo, 0, 0, W, H);
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(0, 0, W, H);
      para(ctx, heading, 600, 200, 1080, 84, 800, p.ink, 'center');
      para(ctx, ddmmyyyy(s.day), 600, 330, 1080, 50, 700, p.accent, 'center');
      para(ctx, s.slogan, 600, 420, 960, 36, 500, p.ink, 'center');
      drawLogo(ctx, s.logo, 56, 40, 96);
      ctx.textAlign = 'center';
      if (hotline) para(ctx, hotline, 600, H - 92, 1080, 40, 700, p.ink, 'center');
      if (s.brand.trim()) para(ctx, s.brand, 600, H - 46, 1080, 26, 500, p.ink, 'center');
      break;
    }
    case 'dich_vu': {
      if (s.photo) drawCover(ctx, s.photo, 760, 0, 440, H);
      drawLogo(ctx, s.logo, 56, 40, 100);
      let y = para(ctx, heading, 56, 180, 660, 60, 800, p.ink, 'left', 1.15);
      const items = s.slogan.split('\n').map((x) => x.trim()).filter(Boolean);
      for (const it of items) y = para(ctx, `•  ${it}`, 56, y + 24, 660, 36, 600, p.accent);
      bottom(p.ink, 'left', 56);
      break;
    }
    case 'su_kien': {
      if (s.photo) drawCover(ctx, s.photo, 0, 0, W, H);
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, p.bg + 'cc');
      g.addColorStop(1, p.bg + 'ee');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      drawLogo(ctx, s.logo, 56, 40, 96);
      para(ctx, heading, 600, 220, 1080, 88, 800, p.ink, 'center', 1.1);
      para(ctx, s.slogan, 600, 400, 960, 38, 500, p.accent, 'center');
      ctx.textAlign = 'center';
      if (hotline) para(ctx, hotline, 600, H - 92, 1080, 40, 700, p.ink, 'center');
      if (s.brand.trim()) para(ctx, s.brand, 600, H - 46, 1080, 26, 500, p.ink, 'center');
      break;
    }
    case 'cinematic': {
      if (s.photo) drawCover(ctx, s.photo, 0, 0, W, H);
      const g = ctx.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, 'rgba(5,16,35,.94)');
      g.addColorStop(.58, 'rgba(5,16,35,.58)');
      g.addColorStop(1, 'rgba(5,16,35,.08)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = p.accent; ctx.fillRect(58, 150, 8, 390);
      drawLogo(ctx, s.logo, 88, 54, 104);
      para(ctx, s.brand.toUpperCase(), 220, 76, 850, 25, 700, p.accent);
      para(ctx, heading, 92, 230, 700, 82, 800, '#ffffff', 'left', 1.08);
      para(ctx, s.route, 94, 455, 690, 36, 700, p.accent);
      para(ctx, s.slogan, 94, 520, 690, 30, 500, '#ffffff');
      if (hotline) para(ctx, hotline, 94, 670, 700, 30, 700, '#ffffff');
      break;
    }
    case 'split': {
      ctx.fillStyle = p.bg; ctx.fillRect(0, 0, W, H);
      if (s.photo) drawCover(ctx, s.photo, 0, 0, 700, H);
      ctx.fillStyle = p.accent; ctx.fillRect(700, 0, 14, H);
      drawLogo(ctx, s.logo, 770, 58, 104);
      para(ctx, s.brand, 900, 80, 250, 24, 700, p.accent, 'right');
      para(ctx, heading, 770, 220, 370, 60, 800, p.ink, 'left', 1.12);
      para(ctx, s.route, 770, 420, 370, 34, 700, p.accent);
      para(ctx, s.slogan, 770, 490, 370, 28, 500, p.ink);
      if (hotline) para(ctx, hotline, 770, 660, 370, 26, 700, p.ink);
      break;
    }
    case 'minimal': {
      ctx.fillStyle = p.bg; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = p.accent; ctx.beginPath(); ctx.arc(1060, 80, 260, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.96)'; ctx.beginPath(); ctx.roundRect(48, 48, 1104, 654, 30); ctx.fill();
      if (s.photo) drawCover(ctx, s.photo, 650, 90, 450, 410);
      drawLogo(ctx, s.logo, 100, 100, 100);
      para(ctx, s.brand, 225, 132, 390, 26, 700, p.bg);
      para(ctx, heading, 100, 285, 500, 68, 800, p.bg, 'left', 1.12);
      para(ctx, s.route, 100, 470, 500, 34, 700, p.accent);
      para(ctx, s.slogan, 100, 535, 500, 28, 500, p.bg);
      if (hotline) para(ctx, hotline, 100, 650, 980, 30, 700, p.bg);
      break;
    }
    case 'premium': {
      if (s.photo) drawCover(ctx, s.photo, 0, 0, W, H);
      ctx.fillStyle = 'rgba(8,15,28,.62)'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = p.accent; ctx.lineWidth = 3; ctx.strokeRect(34, 34, W - 68, H - 68);
      ctx.strokeRect(48, 48, W - 96, H - 96);
      drawLogo(ctx, s.logo, 552, 82, 96);
      para(ctx, s.brand.toUpperCase(), 600, 205, 1000, 30, 700, p.accent, 'center');
      para(ctx, heading, 600, 285, 1000, 76, 800, '#ffffff', 'center', 1.12);
      para(ctx, s.slogan, 600, 430, 920, 34, 500, '#fff7ed', 'center');
      para(ctx, s.route, 600, 535, 920, 30, 700, p.accent, 'center');
      if (hotline) para(ctx, hotline, 600, 640, 920, 30, 700, '#ffffff', 'center');
      break;
    }
    case 'promo': {
      ctx.fillStyle = p.bg; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = p.accent; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(420, 0); ctx.lineTo(0, 300); ctx.fill();
      if (s.photo) drawCover(ctx, s.photo, 650, 70, 500, 500);
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(54, 82, 620, 560, 26); ctx.fill();
      drawLogo(ctx, s.logo, 92, 112, 82);
      para(ctx, s.brand, 198, 138, 420, 24, 700, p.bg);
      para(ctx, heading, 92, 260, 520, 66, 800, p.bg, 'left', 1.12);
      para(ctx, s.slogan, 92, 430, 520, 32, 600, p.accent);
      para(ctx, s.route, 92, 545, 520, 28, 700, p.bg);
      if (hotline) para(ctx, hotline, 700, 650, 440, 30, 700, '#ffffff');
      break;
    }
  }
  ctx.restore();
}
