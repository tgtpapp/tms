// Fanpage Facebook: phần thuần logic (không gọi mạng) để kiểm thử được.
// Chuẩn hóa tiếng Việt, nhận ý câu hỏi (giá vé / hotline / địa chỉ), so khớp câu mẫu đã duyệt,
// soạn bài tuần từ dữ liệu thật (không bịa số), xác minh chữ ký Meta, đọc sự kiện webhook.

/** Phiên bản Graph API (cần xác minh lại khi Meta đổi phiên bản). */
export const GRAPH = 'https://graph.facebook.com/v21.0';

export const MAX_TEXT = 2000;

/** Chuyển về chữ thường, bỏ dấu tiếng Việt, bỏ ký tự lạ, gọn khoảng trắng. */
export function fold(s: string): string {
  return s
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ý câu hỏi có thể trả tự động từ dữ liệu nhà xe. Giờ chạy và câu khác: null (vào hàng chờ). */
export type Intent = 'gia_ve' | 'hotline' | 'dia_chi';

export function classify(text: string): Intent | null {
  const t = ` ${fold(text)} `;
  if (/ (gio|may gio) /.test(t)) return null;                       // hỏi giờ chạy: nhân viên trả lời
  if (/ (gia|tien) / .test(t) || (/ ve / .test(t) && / bao nhieu /.test(t))) return 'gia_ve';
  if (/ (hotline|so dien thoai|sdt|so dt|lien he) /.test(t)) return 'hotline';
  if (/ (dia chi|o dau|ben xe|van phong) /.test(t)) return 'dia_chi';
  return null;
}

const STOP = new Set(['a', 'ad', 'admin', 'ai', 'anh', 'ban', 'chi', 'cho', 'chao', 'co', 'duoc', 'em', 'hoi', 'khong',
  'la', 'minh', 'nha', 'nhe', 'oi', 'shop', 'the', 'toi', 'vay', 'xin']);

function tokens(s: string): string[] {
  return fold(s).split(' ').filter((w) => w.length > 0 && !STOP.has(w));
}

/** Độ giống Jaccard giữa hai câu (0..1), sau khi bỏ từ đệm. */
export function similarity(a: string, b: string): number {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export interface QaRow { id: string; question: string; answer: string }

/** Câu mẫu đã duyệt giống nhất, chỉ khi đủ giống (mặc định 0,6). */
export function bestQa<T extends QaRow>(text: string, bank: T[], min = 0.6): T | null {
  let best: T | null = null;
  let score = 0;
  for (const q of bank) {
    const s = similarity(text, q.question);
    if (s > score) { score = s; best = q; }
  }
  return best && score >= min ? best : null;
}

export interface RouteFare { name: string; price: number }

/** 150000 → "150.000đ" (không dùng toLocaleString để kết quả cố định mọi máy chủ) */
export function money(n: number): string {
  return `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

/** Trả lời giá vé từ giá đang áp dụng. Không có tuyến nào có giá thì null (không trả lời bừa). */
export function fareReply(routes: RouteFare[], hotline: string | null): string | null {
  if (routes.length === 0) return null;
  const lines = routes.slice(0, 6).map((r) => `• ${r.name}: từ ${money(r.price)}`);
  return ['Giá vé hiện áp dụng:', ...lines, hotline ? `Đặt vé, hỏi thêm: ${hotline}` : '']
    .filter((x) => x !== '').join('\n').slice(0, MAX_TEXT);
}

export function hotlineReply(hotline: string | null): string | null {
  return hotline ? `Hotline đặt vé: ${hotline}` : null;
}

export function addressReply(company: string, address: string | null): string | null {
  return address ? `${company} - địa chỉ: ${address}` : null;
}

/** Bài tuần: chỉ dùng tên tuyến và giá thật. Không có tuyến có giá thì null. */
export interface RouteTimes { name: string; times: string[] }

/** Bài soạn tuần: giá vé, giờ chạy, loại xe — chỉ dùng dữ liệu thật của nhà xe, thiếu mục nào thì bỏ mục đó. */
export function weeklyPostText(p: {
  company: string; routes: RouteFare[]; times: RouteTimes[]; vehicleTypes: string[]; hotline: string | null; variant: number;
}): string | null {
  if (p.routes.length === 0) return null;
  const openers = [
    'Lịch chạy xe tuần này đây ạ, mời quý khách tham khảo.',
    'Chuyến xe trong tuần đã sẵn sàng, quý khách cần đi đâu cứ hỏi nhé.',
    'Cuối tuần này bạn đi đâu? Xem giá vé và giờ chạy để chọn chuyến nhé.',
  ];
  const fareLines = p.routes.slice(0, 5).map((r) => `• ${r.name}: từ ${money(r.price)}`);
  const timeLines = p.times.slice(0, 5)
    .map((t) => `• ${t.name}: ${t.times.slice(0, 4).join(', ')}`);
  const parts = [
    p.company.toUpperCase(),
    openers[Math.abs(p.variant) % openers.length]!,
    '',
    'Giá vé:',
    ...fareLines,
    '',
    ...(timeLines.length ? ['Giờ chạy:', ...timeLines, ''] : []),
    ...(p.vehicleTypes.length ? [`Xe: ${p.vehicleTypes.slice(0, 3).join(', ')}`, ''] : []),
    p.hotline ? `Đặt vé: ${p.hotline}` : '',
    'Nhắn tin để được tư vấn thêm.',
  ];
  // Bỏ dòng trống thừa (liền nhau hoặc ở đầu / cuối) do thiếu mục
  const out: string[] = [];
  for (const x of parts) {
    if (x === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(x);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n').slice(0, MAX_TEXT);
}

/** Chọn tối đa `count` ảnh khác nhau, ưu tiên ảnh không nằm trong `avoid`. */
export function pickPhotos(all: readonly string[], count: number, avoid: readonly string[] = [], rnd: () => number = Math.random): string[] {
  const shuffle = (xs: string[]) => {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };
  const uniq = [...new Set(all)];
  const fresh = shuffle(uniq.filter((n) => !avoid.includes(n)));
  const old = shuffle(uniq.filter((n) => avoid.includes(n)));
  return [...fresh, ...old].slice(0, Math.min(count, uniq.length));
}

/** Tuần ISO theo giờ Việt Nam (UTC+7), ví dụ "2026-W49". */
export function weekKey(d: Date): string {
  const vn = new Date(d.getTime() + 7 * 3600_000);
  const t = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
  const dayNr = (t.getUTCDay() + 6) % 7;            // thứ Hai = 0
  t.setUTCDate(t.getUTCDate() - dayNr + 3);          // thứ Năm của tuần
  const isoYear = t.getUTCFullYear();
  const firstThu = new Date(Date.UTC(isoYear, 0, 4));
  firstThu.setUTCDate(firstThu.getUTCDate() - ((firstThu.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((t.getTime() - firstThu.getTime()) / (7 * 86400_000));
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/** Hai giờ đăng trong tuần: thứ Tư và thứ Bảy, 19:00 giờ Việt Nam (12:00 UTC). */
export function postSlots(d: Date): Date[] {
  const vn = new Date(d.getTime() + 7 * 3600_000);
  const monday = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const at = (plusDays: number) => new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + plusDays, 12, 0));
  return [at(2), at(5)];
}

/** App ID của Meta là dãy chữ số. */
export function validAppId(s: string): boolean {
  return /^[0-9]{5,25}$/.test(s);
}

/** App Secret của Meta là chuỗi chữ và số (không khoảng trắng). */
export function validAppSecret(s: string): boolean {
  return /^[A-Za-z0-9]{16,100}$/.test(s);
}

/** So sánh chuỗi không lộ thời gian xử lý. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Xác minh X-Hub-Signature-256 (HMAC-SHA256 của nội dung thô, khóa là App Secret). */
export async function verifySignature(appSecret: string, body: string, header: string | null): Promise<boolean> {
  if (!header || !header.startsWith('sha256=') || !appSecret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  return safeEqual(hex, header.slice(7).toLowerCase());
}

export interface InEvent {
  channel: 'tin_nhan' | 'binh_luan';
  ext_id: string;
  thread_id: string | null;
  sender_name: string | null;
  text: string;
  page_id: string;
}

/** Đọc sự kiện webhook. Bỏ qua tin do Fanpage tự gửi (echo), bình luận do chính Fanpage viết, và tin rỗng. */
export function parseWebhook(body: unknown): InEvent[] {
  const b = body as { object?: string; entry?: unknown[] } | null;
  if (!b || b.object !== 'page' || !Array.isArray(b.entry)) return [];
  const out: InEvent[] = [];
  for (const e of b.entry as Record<string, unknown>[]) {
    const pageId = String(e.id ?? '');
    for (const m of (e.messaging as Record<string, any>[] | undefined) ?? []) {
      if (m?.message?.is_echo) continue;
      const text = m?.message?.text;
      const mid = m?.message?.mid;
      const sender = m?.sender?.id;
      if (!text || !mid || !sender || String(sender) === pageId) continue;
      out.push({ channel: 'tin_nhan', ext_id: String(mid), thread_id: String(sender), sender_name: null,
        text: String(text).slice(0, MAX_TEXT), page_id: pageId });
    }
    for (const c of (e.changes as Record<string, any>[] | undefined) ?? []) {
      const v = c?.value;
      if (c?.field !== 'feed' || v?.item !== 'comment' || v?.verb !== 'add') continue;
      const from = v.from?.id;
      const cid = v.comment_id ?? v.id;
      const text = v.message;
      if (!text || !cid || !from || String(from) === pageId) continue;
      out.push({ channel: 'binh_luan', ext_id: String(cid), thread_id: v.post_id ? String(v.post_id) : null,
        sender_name: v.from?.name ? String(v.from.name) : null, text: String(text).slice(0, MAX_TEXT), page_id: pageId });
    }
  }
  return out;
}

/** Chuỗi ngẫu nhiên an toàn (base64url) cho state OAuth. */
export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
