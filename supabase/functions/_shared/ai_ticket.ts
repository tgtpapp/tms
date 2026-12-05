// Lõi "Nhắn tin cho AI để lưu vé + lịch chạy": đọc nội dung dán vào và trả ĐÚNG một đối tượng JSON
// theo khuôn cố định (không kèm chữ thừa), nhiều AI xếp hàng chạy LẦN LƯỢT (lỗi / quá 10 giây thì chuyển AI sau).
// - Khóa API chỉ ở secret máy chủ; hàm này không đọc Deno.env (kiểm thử bằng fetch giả).
// - AI không quyết định tên bảng / câu SQL: chỉ trả dữ liệu, máy chủ kiểm tra rồi gọi RPC cho phép.
// - Thiếu / mơ hồ (ngày, giờ chạy, tuyến, ghế, trạng thái, SĐT) thì trả câu hỏi lại đúng một câu ngắn, không đoán.
import { geminiModels, markDeadModel, nextKey, parseProviders, ReaderError, type Provider } from './doc_reader.ts';
import type { ChatEnv } from './ai_chat.ts';

export const MAX_TICKET_TEXT = 20_000;
export const AI_TURN_TIMEOUT_MS = 10_000;
export const MAX_TURNS = 6;
export const MAX_ROWS = 60;

export type TicketStatus = 'da_tt' | 'coc' | 'giu_cho';

export interface TicketRow {
  ngay: string;
  tuyen: string;
  gio: string;
  direction: 'di' | 've' | null;
  ten: string | null;
  sdt: string | null;
  ghe: string;
  trang_thai: TicketStatus;
  coc: number | null;
  don: string | null;
  tra: string | null;
  ghi_chu: string | null;
  /** Chỗ AI đọc không chắc (máy chủ ghi cảnh báo lại cho người dùng) */
  nghi_ngo?: string[];
}

export interface ScheduleRow {
  ngay: string;
  tuyen: string;
  gio: string;
  direction: 'di' | 've' | null;
  loai_xe: string | null;
  nghi_ngo?: string[];
}

export interface ParsedMessage {
  kind: 've' | 'lich' | 'ca_hai' | 'hoi_lai' | 'khong_co';
  question: string | null;
  tickets: TicketRow[];
  schedules: ScheduleRow[];
  warnings: string[];
  provider: string;
  attempts: Attempt[];
}

export interface Attempt {
  provider: string;
  ok: boolean;
  ms: number;
  error?: string;
}

type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export const VN_TZ = 'Asia/Ho_Chi_Minh';

export const SYSTEM_PROMPT = [
  'Bạn đọc tin nhắn / bảng dán của nhà xe vận tải Việt Nam để tách ra VÉ và LỊCH CHẠY.',
  'Chỉ trả về MỘT đối tượng JSON đúng khuôn dưới đây, không kèm chữ nào khác, không markdown:',
  '{"kind":"ve|lich|ca_hai|hoi_lai|khong_co","question":null,',
  ' "tickets":[{"ngay":"YYYY-MM-DD","tuyen":"","gio":"HH:MM","direction":"di|ve|null","ten":"","sdt":"","ghe":"","trang_thai":"da_tt|coc|giu_cho","coc":null,"don":"","tra":"","ghi_chu":""}],',
  ' "schedules":[{"ngay":"YYYY-MM-DD","tuyen":"","gio":"HH:MM","direction":"di|ve|null","loai_xe":""}],',
  ' "warnings":[]}',
  'Quy tắc:',
  '- tickets = thông tin từng khách: số điện thoại, giờ chạy, tuyến / chiều, số ghế, trạng thái, điểm đón, điểm trả.',
  '- trang_thai: "da_tt" = đã thanh toán / đã thu tiền; "coc" = đã cọc (kèm "coc" là số tiền cọc bằng đồng, chỉ chữ số); "giu_cho" = giữ chỗ / chưa thanh toán.',
  '- schedules = lịch chạy theo tuyến: ngày, tuyến / chiều, giờ chạy, loại xe / sơ đồ ghế nếu có. KHÔNG tự gán xe hay lái xe.',
  '- Không đọc được thì để null hoặc chuỗi rỗng; KHÔNG đoán, KHÔNG bịa số điện thoại, ghế, giờ, ngày, tiền.',
  '- Ngày luôn đổi về YYYY-MM-DD (hiểu ngày/tháng/năm Việt Nam); giờ luôn HH:MM (24 giờ).',
  '- Không đọc được giá tiền vé thì KHÔNG trả giá; KHÔNG trả số tiền nào ngoài tiền cọc.',
  '- Thiếu ngày hoặc thiếu tuyến hoặc không rõ đây là vé hay lịch chạy: kind = "hoi_lai" và "question" là ĐÚNG MỘT câu hỏi ngắn bằng tiếng Việt (tối đa 120 ký tự).',
  '- Không có vé và không có lịch chạy: kind = "khong_co".',
].join('\n');

/** Đọc JSON từ câu trả lời AI: bỏ khối code, chỉ nhận đối tượng đầu tiên, không nhận chữ thừa. */
export function extractObject(text: string): Record<string, unknown> {
  const s = String(text ?? '').replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('{');
  if (a < 0) throw new Error('AI không trả về JSON');
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = a; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const v = JSON.parse(s.slice(a, i + 1));
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('AI trả về sai dạng');
        return v as Record<string, unknown>;
      }
    }
  }
  throw new Error('AI trả về JSON thiếu phần kết thúc');
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Ngày: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, "ngày 5 tháng 12 năm 2026"; sai thì null. */
export function normDate(v: unknown, today = vnToday()): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  let y: number | null = null;
  let m: number | null = null;
  let d: number | null = null;
  let mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mt) [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else if ((mt = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [d, m, y] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else if ((mt = lower.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})(?:\s*năm\s*(\d{4}))?/))) {
    [d, m] = [Number(mt[1]), Number(mt[2])];
    y = mt[3] ? Number(mt[3]) : Number(today.slice(0, 4));
  } else if ((mt = s.match(/^(\d{1,2})\/(\d{1,2})$/))) {
    [d, m] = [Number(mt[1]), Number(mt[2])];
    y = Number(today.slice(0, 4));
  }
  if (y == null || m == null || d == null) return null;
  if (y < 2000) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  const out = `${y}-${pad(m)}-${pad(d)}`;
  if (out.length !== 10) return null;
  return out;
}

/** Giờ: HH:MM, H:MM, "6h", "6h30", "6 giờ 30", "18:05:00"; sai thì null. */
export function normTime(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  let mt = s.match(/^(\d{1,2})[:h](\d{1,2})(?::\d{2})?$/);
  if (!mt) mt = s.match(/^(\d{1,2})\s*(?:giờ|h)\s*(\d{1,2})?$/);
  if (!mt) mt = s.match(/^(\d{1,2})[:h]$/);
  let h: number;
  let mi = 0;
  if (mt) {
    h = Number(mt[1]);
    mi = mt[2] ? Number(mt[2]) : 0;
  } else if (/^\d{3,4}$/.test(s)) {
    h = Number(s.slice(0, s.length - 2));
    mi = Number(s.slice(-2));
  } else return null;
  if (!Number.isFinite(h) || !Number.isFinite(mi) || h > 23 || mi > 59) return null;
  return `${pad(h)}:${pad(mi)}`;
}

/** SĐT Việt Nam: chỉ giữ chữ số; 10 số bắt đầu bằng 0, hoặc +84 / 84 đầu → 0. Sai thì giữ nguyên để báo lại. */
export function normPhone(v: unknown): string | null {
  if (v == null) return null;
  let s = String(v).replace(/[^0-9+]/g, '');
  if (!s) return null;
  if (s.startsWith('+84')) s = `0${s.slice(3)}`;
  else if (/^84\d{9}$/.test(s)) s = `0${s.slice(2)}`;
  s = s.replace(/[^0-9]/g, '');
  return s || null;
}

/** Số ghế: "A2" → "A02" (giữ dạng như sơ đồ ghế TMS); rỗng thì null. */
export function normSeat(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return null;
  return s.replace(/^([A-Z])(\d)$/, '$10$2');
}

export const seatKey = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z])0+(\d)/, '$1$2');

export const ROUTE_SEP = /\s*(?:→|⇄|->|<-|—|–|⇒|↔|<->|~~)\s*|\s+-\s+|\s+đi\s+|\s+về\s+/gi;

/** Khóa tuyến hai chiều: bỏ dấu, bỏ "BX / Bến xe / VP / Văn phòng", hai đầu xếp theo bảng chữ cái. */
export function routeKey(v: unknown): string {
  const s = String(v ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*(?:→|⇄|->|<-|—|–|⇒|↔)\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = s.split(/\s+-\s+/).filter(Boolean).map((p) => p.replace(/^(ben xe|bx|vp|van phong)\s+/, '').trim());
  if (parts.length !== 2) return parts.join(' - ');
  return parts.sort().join(' - ');
}

/** Chiều: AI trả 'di' / 've' thì theo; trả tên hai đầu thì so với tên tuyến (null = không rõ). */
export function normDirection(v: unknown): 'di' | 've' | null {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'di' || s === 'đi') return 'di';
  if (s === 've' || s === 'về') return 've';
  return null;
}

/** Tiền cọc: chỉ chữ số, "50k" / "50.000đ" / "50000" → 50000; rỗng thì null. */
export function normMoney(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  const k = s.match(/^(\d+)\s*k$/);
  if (k) return Number(k[1]) * 1000;
  const digits = s.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  if (!Number.isFinite(n) || n <= 0 || n > 100_000_000) return null;
  return n;
}

/** Giờ Việt Nam của hôm nay (YYYY-MM-DD) */
export function vnToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: VN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const text = (v: unknown, max = 120): string | null => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};

/** Chuẩn hóa danh sách vé do AI đọc. Mỗi dòng thiếu ngày / giờ / tuyến / ghế / trạng thái thì ghi lý do để báo lại, KHÔNG đoán. */
export function normTickets(raw: unknown, today = vnToday()): { rows: TicketRow[]; issues: string[] } {
  const issues: string[] = [];
  if (!Array.isArray(raw)) return { rows: [], issues };
  const rows: TicketRow[] = [];
  for (const item of raw.slice(0, MAX_ROWS)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const ngay = normDate(o.ngay, today);
    const gio = normTime(o.gio);
    const tuyen = text(o.tuyen, 120) ?? '';
    const ghe = normSeat(o.ghe);
    const st = normStatus(o.trang_thai);
    const r: TicketRow = {
      ngay: ngay ?? '',
      tuyen,
      gio: gio ?? '',
      direction: normDirection(o.direction),
      ten: text(o.ten, 120),
      sdt: normPhone(o.sdt),
      ghe: ghe ?? '',
      trang_thai: st ?? 'giu_cho',
      coc: normMoney(o.coc),
      don: text(o.don, 300),
      tra: text(o.tra, 300),
      ghi_chu: text(o.ghi_chu, 300),
    };
    const miss: string[] = [];
    if (!ngay) miss.push('ngày');
    if (!gio) miss.push('giờ chạy');
    if (!tuyen) miss.push('tuyến');
    if (!ghe) miss.push('số ghế');
    if (!st) miss.push('trạng thái thanh toán');
    if (miss.length) {
      issues.push(`Thiếu ${miss.join(', ')}${ghe ? ` (ghế ${ghe})` : ''}`);
      continue;
    }
    rows.push(r);
  }
  return { rows, issues };
}

export function normStatus(v: unknown): TicketStatus | null {
  const s = String(v ?? '').trim().toLowerCase().normalize('NFC');
  if (!s) return null;
  if (/^(da_tt|da thanh toan|đã thanh toán|thanh toan|da thu tien|đã thu tiền|tt|paid)$/.test(s)) return 'da_tt';
  if (/^(coc|đã cọc|dat coc|đặt cọc|deposit)$/.test(s)) return 'coc';
  if (/^(giu_cho|giữ chỗ|giu cho|giu|giữ|cho|chưa thanh toán|chua thanh toan|dat cho|đặt chỗ)$/.test(s)) return 'giu_cho';
  return null;
}

/** Chuẩn hóa danh sách lịch chạy. Thiếu ngày / giờ / tuyến thì báo lại, KHÔNG đoán; xe và lái xe không nhận từ AI. */
export function normSchedules(raw: unknown, today = vnToday()): { rows: ScheduleRow[]; issues: string[] } {
  const issues: string[] = [];
  if (!Array.isArray(raw)) return { rows: [], issues };
  const rows: ScheduleRow[] = [];
  for (const item of raw.slice(0, MAX_ROWS)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const ngay = normDate(o.ngay, today);
    const gio = normTime(o.gio);
    const tuyen = text(o.tuyen, 120) ?? '';
    const miss: string[] = [];
    if (!ngay) miss.push('ngày');
    if (!gio) miss.push('giờ chạy');
    if (!tuyen) miss.push('tuyến');
    if (miss.length) {
      issues.push(`Lịch chạy thiếu ${miss.join(', ')}${gio ? ` (${gio})` : ''}`);
      continue;
    }
    rows.push({ ngay: ngay!, tuyen, gio: gio!, direction: normDirection(o.direction), loai_xe: text(o.loai_xe, 80) });
  }
  return { rows, issues };
}

/** Đọc kết quả AI: đúng khuôn → ParsedMessage. `kind` do AI chọn nhưng máy chủ tự suy lại từ dữ liệu. */
export function parseAiResult(raw: Record<string, unknown>, provider: string, today = vnToday(), attempts: Attempt[] = []): ParsedMessage {
  const t = normTickets(raw.tickets, today);
  const s = normSchedules(raw.schedules, today);
  const warnings = [
    ...(Array.isArray(raw.warnings) ? raw.warnings.map((w) => String(w).trim()).filter(Boolean).slice(0, 10) : []),
    ...t.issues,
    ...s.issues,
  ];
  const kindRaw = String(raw.kind ?? '').trim().toLowerCase();
  const hasData = t.rows.length + s.rows.length > 0;
  const kind: ParsedMessage['kind'] =
    hasData ? (t.rows.length > 0 && s.rows.length > 0 ? 'ca_hai' : t.rows.length > 0 ? 've' : 'lich')
      : kindRaw === 'khong_co' ? 'khong_co' : 'hoi_lai';
  const question = text(raw.question, 160);
  return {
    kind,
    question: kind === 'hoi_lai' ? (question ?? 'Cho mình biết ngày chạy và tuyến của vé này?') : null,
    tickets: t.rows,
    schedules: s.rows,
    warnings,
    provider,
    attempts,
  };
}

function statusReason(status: number, body: string): string {
  if (status === 401 || status === 403) return `khóa API không hợp lệ hoặc bị từ chối (${status})`;
  if (status === 429) return 'hết lượt gọi hoặc vượt hạn mức (429)';
  if (status === 404) return 'model không tồn tại hoặc đã ngừng hỗ trợ (404)';
  if (status === 503 || status === 502 || status === 504) return `máy chủ AI đang bận (${status})`;
  try {
    const j = JSON.parse(body) as { error?: { message?: string } };
    const m = j?.error?.message?.replace(/AIza[0-9A-Za-z_-]{10,}|sk-[0-9A-Za-z_-]{10,}/g, '***').slice(0, 140);
    if (m) return `HTTP ${status}: ${m}`;
  } catch { /* bỏ qua */ }
  return `HTTP ${status}`;
}

async function callJson(
  p: Provider,
  message: string,
  timeoutMs: number,
  fetchFn: FetchFn,
): Promise<string> {
  const key = nextKey(p);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const model = p.model === 'auto' ? 'gemini-flash-latest' : p.model;
  try {
    if (p.type === 'gemini') {
      const base = (p.base_url ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
      const res = await fetchFn(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: message }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            maxOutputTokens: 4096,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      });
      const body = await res.text();
      if (!res.ok) {
        if (res.status === 404) markDeadModel(model);
        throw new Error(statusReason(res.status, body));
      }
      const j = JSON.parse(body);
      return (j?.candidates?.[0]?.content?.parts ?? [])
        .filter((x: { thought?: boolean }) => !x.thought)
        .map((x: { text?: string }) => x.text ?? '')
        .join('');
    }
    if (p.type === 'claude') {
      const res = await fetchFn(`${(p.base_url ?? 'https://api.anthropic.com/v1').replace(/\/$/, '')}/messages`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: p.model,
          max_tokens: 4096,
          temperature: 0,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: message }],
        }),
      });
      const body = await res.text();
      if (!res.ok) throw new Error(statusReason(res.status, body));
      const j = JSON.parse(body);
      return (j?.content ?? []).map((x: { text?: string }) => x.text ?? '').join('');
    }
    const res = await fetchFn(`${(p.base_url ?? 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: p.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: message }],
      }),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(statusReason(res.status, body));
    const j = JSON.parse(body);
    return String(j?.choices?.[0]?.message?.content ?? '');
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error(`quá ${Math.round(timeoutMs / 1000)} giây`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Mã quyền từ kết quả public.my_permissions() (mỗi dòng có permission_code) */
export function permissionCodes(data: unknown): Set<string> {
  const rows = Array.isArray(data) ? data : [];
  return new Set(rows
    .map((x: unknown) => (x && typeof x === 'object' ? (x as { permission_code?: unknown }).permission_code : x))
    .filter((x): x is string => typeof x === 'string' && x !== ''));
}

/** Quyền cần cho khung nhắn tin AI: bán vé, điều hành, ghi lịch chạy */
export function aiTicketPerms(data: unknown) {
  const codes = permissionCodes(data);
  return {
    ticketSell: codes.has('sell.add'),
    tripManage: codes.has('trip.edit'),
    orderAdd: codes.has('order.add') || codes.has('trip.edit'),
    tripEdit: codes.has('trip.edit'),
  };
}

/** Danh sách AI dùng lần lượt: GEMINI_API_KEY trước, rồi các mục trong AI_PROVIDERS (gemini / openai / claude). */
export function resolveProviders(env: ChatEnv): Provider[] {
  const out: Provider[] = [];
  const keys = String(env.geminiApiKey ?? '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
  if (keys.length) {
    out.push({ type: 'gemini', name: `gemini:${(env.geminiModel ?? '').trim() || 'auto'}`, model: (env.geminiModel ?? '').trim() || 'auto',
      base_url: (env.geminiBaseUrl ?? '').trim() || undefined, keys });
  }
  try {
    out.push(...parseProviders(env.aiProviders));
  } catch { /* cấu hình sai: bỏ qua, dùng khóa riêng */ }
  const seen = new Set<string>();
  return out.filter((p) => {
    const sig = `${p.type}|${p.base_url ?? ''}|${p.model}|${p.keys.join(',')}`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

export interface ReadEnv extends ChatEnv {
  aiTimeoutMs?: number;
}

/**
 * Đọc nội dung dán: thử lần lượt từng AI, mỗi AI tối đa 10 giây (quá giờ / lỗi thì chuyển AI sau, KHÔNG chạy song song).
 * Trả dữ liệu đã chuẩn hóa; hết AI mà không AI nào trả đúng khuôn thì báo lỗi rõ ràng.
 */
export async function readTicketMessage(
  message: string,
  env: ReadEnv,
  fetchFn: FetchFn = (u, i) => fetch(u, i),
): Promise<ParsedMessage> {
  const txt = String(message ?? '').trim();
  if (!txt) throw new ReaderError(400, 'Vui lòng dán nội dung vé hoặc lịch chạy');
  if (txt.length > MAX_TICKET_TEXT) throw new ReaderError(413, `Nội dung quá dài (tối đa ${MAX_TICKET_TEXT} ký tự)`);
  const providers = resolveProviders(env);
  if (!providers.length) {
    throw new ReaderError(503, 'Chưa cấu hình khóa AI trên máy chủ (đặt secret GEMINI_API_KEY hoặc AI_PROVIDERS trên Supabase).');
  }
  const timeoutMs = Math.min(20_000, Math.max(2_000, Number(env.aiTimeoutMs ?? 0) || AI_TURN_TIMEOUT_MS));
  const attempts: Attempt[] = [];
  const today = vnToday();
  const queue: Provider[] = [];
  for (const p of providers) {
    if (p.type === 'gemini') {
      // Model "auto" (tên chung) → hỏi Google các model Flash còn hoạt động.
      // Model đã cấu hình → dùng đúng model đó; nếu Google báo đã khóa (404) thì chuyển model Flash khác ngay sau đó.
      if (p.model === 'auto') {
        const list = await geminiModels(p, fetchFn);
        queue.push(...(list.length ? list : ['gemini-flash-latest']).slice(0, 3).map((m) => ({ ...p, model: m, name: `gemini:${m}` })));
      } else queue.push({ ...p, name: `gemini:${p.model}` });
    } else queue.push({ ...p, name: p.name ?? `${p.type}:${p.model}` });
  }

  const errs: string[] = [];
  let turns = 0;
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i];
    if (turns >= MAX_TURNS) break;
    turns++;
    const t0 = Date.now();
    try {
      const out = await callJson(p, txt, timeoutMs, fetchFn);
      const parsed = parseAiResult(extractObject(out), p.name!, today, attempts);
      const ok = parsed.kind !== 'hoi_lai' || !!parsed.question;
      attempts.push({ provider: p.name!, ok, ms: Date.now() - t0 });
      if (!ok) {
        errs.push(`${p.name}: AI không trả về dữ liệu đọc được`);
        continue;
      }
      return { ...parsed, attempts };
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).replace(/AIza[0-9A-Za-z_-]{10,}|sk-[0-9A-Za-z_-]{10,}/g, '***');
      attempts.push({ provider: p.name!, ok: false, ms: Date.now() - t0, error: msg });
      errs.push(`${p.name}: ${msg}`);
      // Model Gemini đã bị Google khóa (404): thử ngay các model Flash còn hoạt động (không chạy song song)
      if (p.type === 'gemini' && p.model !== 'auto' && msg.includes('(404)')) {
        const alts = (await geminiModels(p, fetchFn)).filter((m) => m !== p.model && !queue.some((q) => q.type === 'gemini' && q.model === m));
        queue.splice(i + 1, 0, ...alts.slice(0, 3).map((m) => ({ ...p, model: m, name: `gemini:${m}` })));
      }
    }
  }
  throw new ReaderError(502, `Các AI đều chưa đọc được nội dung này (${errs.slice(0, 3).join(' · ')})`, attempts);
}

/** Câu hỏi lại của AI chỉ được là một câu ngắn: bỏ xuống dòng, cắt 120 ký tự. */
export function oneQuestion(q: string | null): string {
  const s = String(q ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Cho mình biết ngày chạy và tuyến của vé này?';
  const cut = s.slice(0, 120);
  return /[?.!]$/.test(cut) ? cut : `${cut}?`;
}
