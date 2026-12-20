// Fanpage: AI viết bài tuần từ dữ liệu thật của nhà xe (giá vé, giờ chạy, loại xe, hotline).
// - AI chỉ nhận danh sách dữ liệu đã nạp; đầu ra bị kiểm tra: không có số (≥2 chữ số) nào ngoài dữ liệu,
//   có hotline nếu nhà xe có, không có đường link / email / markdown. Không đạt thì thử AI kế tiếp.
// - Hết AI hoặc hết thời gian: trả null, bên gọi dùng bài mẫu cố định (weeklyPostText).
// - Bài luôn vào hàng chờ, người duyệt đọc và sửa trước khi đăng (không tự đăng).
// Không phụ thuộc Deno.env: fetch được truyền vào để kiểm thử bằng fetch giả.

import { geminiModels, markDeadModel, nextKey, type Provider } from './doc_reader.ts';
import { money, MAX_TEXT, type RouteFare, type RouteTimes } from './fanpage.ts';

type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export interface PostFacts {
  company: string;
  routes: RouteFare[];
  times: RouteTimes[];
  vehicleTypes: string[];
  hotline: string | null;
}

const STYLES = [
  'thân thiện, gần gũi, xưng "nhà xe" và "quý khách"',
  'ngắn gọn, rõ ràng, đi thẳng vào giá vé và giờ chạy',
  'ấm áp, nhắc đến chuyến đi cuối tuần và việc đặt vé sớm',
];

/** Dữ liệu thật dưới dạng văn bản để đưa cho AI (chỉ những gì có trong app). */
export function postFacts(f: PostFacts): string {
  const out: string[] = [`Nhà xe: ${f.company}`];
  if (f.routes.length) {
    out.push('Giá vé (đồng, ghi đúng như dưới đây):');
    for (const r of f.routes.slice(0, 6)) out.push(`- ${r.name}: ${money(r.price)}`);
  }
  if (f.times.length) {
    out.push('Giờ xe chạy (giờ đi):');
    for (const t of f.times.slice(0, 6)) out.push(`- ${t.name}: ${t.times.slice(0, 6).join(', ')}`);
  }
  if (f.vehicleTypes.length) out.push(`Loại xe: ${f.vehicleTypes.slice(0, 4).join(', ')}`);
  if (f.hotline) out.push(`Hotline đặt vé: ${f.hotline}`);
  return out.join('\n');
}

export function postPrompt(facts: string, style: number): string {
  return [
    'Bạn là nhân viên chăm sóc khách của nhà xe, viết bài đăng Fanpage Facebook bằng tiếng Việt.',
    `Văn phong: ${STYLES[Math.abs(style) % STYLES.length]}.`,
    'Chỉ dùng THÔNG TIN dưới đây. Không thêm giá, khuyến mãi, số điện thoại, địa chỉ, đường link hay cam kết nào khác.',
    'Bài ngắn, tối đa 900 ký tự, chỉ là văn bản thuần: không markdown, không dấu **, không hashtag, tối đa 3 emoji.',
    'Gồm: lời chào ngắn, giá vé các tuyến, giờ chạy và loại xe (nếu có trong thông tin), dòng cuối mời nhắn tin hoặc gọi hotline để đặt vé.',
    'Chỉ trả về nội dung bài đăng, không giải thích.',
    '',
    'THÔNG TIN:',
    facts,
  ].join('\n');
}

/** Các dãy chữ số có từ 2 chữ số trở lên (số tiền, giờ, hotline). Số 1 chữ số (ví dụ "2 chuyến") không kiểm. */
export function digitRuns(s: string): string[] {
  return [...s.matchAll(/\d{2,}/g)].map((m) => m[0]);
}

/** Trả về lý do nếu bài không đạt, null nếu đạt. */
export function checkAiPost(text: string, facts: PostFacts): string | null {
  const t = text.replace(/\*\*/g, '').trim();
  if (t.length < 40) return 'bài quá ngắn';
  if (t.length > MAX_TEXT) return 'bài quá dài';
  if (/https?:\/\/|www\.|\S+@\S+|bit\.ly/i.test(t)) return 'có đường link hoặc email';
  if (/[#*]/.test(t)) return 'còn ký hiệu markdown';
  const allowed = new Set(digitRuns(postFacts(facts)));
  const bad = digitRuns(t).find((d) => !allowed.has(d));
  if (bad) return `có số không có trong dữ liệu (${bad})`;
  if (facts.hotline && !t.includes(facts.hotline)) return 'thiếu hotline';
  return null;
}

async function askText(p: Provider, prompt: string, timeoutMs: number, fetchFn: FetchFn): Promise<string> {
  const key = nextKey(p);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res: Response;
    if (p.type === 'gemini') {
      res = await fetchFn(`${p.base_url ?? 'https://generativelanguage.googleapis.com/v1beta'}/models/${encodeURIComponent(p.model)}:generateContent`, {
        method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.6, maxOutputTokens: 1024 } }),
      });
    } else if (p.type === 'claude') {
      res = await fetchFn(`${(p.base_url ?? 'https://api.anthropic.com/v1').replace(/\/$/, '')}/messages`, {
        method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: p.model, max_tokens: 1024, temperature: 0.6, messages: [{ role: 'user', content: prompt }] }),
      });
    } else {
      res = await fetchFn(`${(p.base_url ?? 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: p.model, temperature: 0.6, messages: [{ role: 'user', content: prompt }] }),
      });
    }
    const body = await res.text();
    if (!res.ok) {
      if (res.status === 404 && p.type === 'gemini') markDeadModel(p.model);
      throw new Error(res.status === 429 ? 'hết lượt (429)' : `HTTP ${res.status}`);
    }
    const j = JSON.parse(body);
    const text: string = p.type === 'gemini'
      ? (j?.candidates?.[0]?.content?.parts ?? []).filter((x: { thought?: boolean }) => !x.thought).map((x: { text?: string }) => x.text ?? '').join('')
      : p.type === 'claude' ? (j?.content ?? []).map((x: { text?: string }) => x.text ?? '').join('')
      : (j?.choices?.[0]?.message?.content ?? '');
    return text.replace(/```[a-z]*/gi, '').trim();
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error(`quá ${Math.round(timeoutMs / 1000)} giây`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Viết một bài tuần bằng AI. Trả về null nếu không AI nào đạt (bên gọi dùng bài mẫu). */
export async function writeAiPost(
  providers: Provider[], facts: PostFacts, style: number,
  opts: {
    timeoutMs?: number;
    budgetMs?: number;
    fetchFn?: FetchFn;
    now?: () => number;
    /** Model Gemini miễn phí đã được Super Admin duyệt; rỗng = chưa cấu hình registry. */
    approvedModels?: readonly string[];
  } = {},
): Promise<{ text: string; provider: string } | null> {
  const fetchFn: FetchFn = opts.fetchFn ?? ((u, i) => fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 25_000;
  const budgetMs = opts.budgetMs ?? 50_000;
  const now = opts.now ?? Date.now;
  const t0 = now();
  const prompt = postPrompt(postFacts(facts), style);
  for (const p0 of providers) {
    // Gemini: thử lần lượt vài model còn dùng được, nhanh trước
    const list: Provider[] = p0.type === 'gemini'
      ? (await geminiModels(p0, fetchFn, opts.approvedModels)).slice(0, 3).map((m) => ({
        ...p0,
        model: m,
        name: `gemini:${m}`,
      }))
      : [p0];
    for (const p of list) {
      if (now() - t0 > budgetMs) return null;
      try {
        const text = await askText(p, prompt, timeoutMs, fetchFn);
        if (checkAiPost(text, facts) === null) return { text: text.replace(/\*\*/g, '').trim(), provider: p.name ?? p.model };
      } catch {
        // thử AI / model kế tiếp
      }
    }
  }
  return null;
}
