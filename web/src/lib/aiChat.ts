// Kết nối phía giao diện tới Edge Function `ai-chat` (KHÔNG chứa bất kỳ khóa API nào ở trình duyệt).
// - Hoạt động giống nhau trên trình duyệt và PWA độc lập (đọc URL từ config.ts).
// - Chỉ dùng Gemini. Hai tab: "Gemini" (hỏi đáp màn hình) và "Messenger Fanpage" (soạn nháp trả lời tin khách).
// - Hỗ trợ hủy yêu cầu đang chạy (AbortSignal) và lưu tab đã chọn vào localStorage.
import { config } from '../config';
import { supabase } from './supabase';

export type AiModel = 'gemini';
export type AiTab = 'gemini' | 'messenger';

export interface AiTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiStatus {
  gemini: boolean;
  /** Nhà xe đã kết nối Gemini API Key riêng chưa (không phải khóa dùng chung của máy chủ). */
  tenantKey?: boolean;
}

export interface AiReply {
  reply: string;
  model: AiModel;
  provider: string;
}

export const AI_TABS: { id: AiTab; label: string; short: string }[] = [
  { id: 'gemini', label: 'Gemini', short: 'Gemini' },
  { id: 'messenger', label: 'Messenger Fanpage', short: 'Messenger' },
];

const TAB_KEY = 'tms.ai.tab';
const CTX_KEY = 'tms.ai.ctx';

/** Tab đã lưu. Giá trị cũ "gpt" (tab ChatGPT đã gỡ) tự chuyển sang "messenger". */
export function getSavedAiTab(): AiTab {
  try {
    const v = localStorage.getItem(TAB_KEY);
    if (v === 'messenger' || v === 'gpt') return 'messenger';
    return 'gemini';
  } catch {
    return 'gemini';
  }
}

export function setSavedAiTab(tab: AiTab): void {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch { /* bỏ qua trên trình duyệt chặn bộ nhớ */ }
}

export function getSavedSendCtx(): boolean {
  try {
    return localStorage.getItem(CTX_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSavedSendCtx(on: boolean): void {
  try {
    localStorage.setItem(CTX_KEY, on ? '1' : '0');
  } catch { /* bỏ qua */ }
}

/** Rút gọn nội dung văn bản đang hiển thị trên màn hình (chỉ đọc, che số 12 chữ số dạng CCCD, giới hạn 1.800 ký tự). */
export function captureScreenContext(maxChars = 1800): string {
  const root = document.querySelector<HTMLElement>('main.content');
  if (!root) return '';
  const parts: string[] = [];
  const headings = [...root.querySelectorAll('h1, h2, h3')]
    .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 8);
  if (headings.length) parts.push(`Tiêu đề: ${headings.join(' | ')}`);

  const alerts = [...root.querySelectorAll('[role="alert"], .error-text, .warn')]
    .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 5);
  if (alerts.length) parts.push(`Cảnh báo / lỗi: ${alerts.join(' ; ')}`);

  const raw = (root.innerText || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
    // che dãy 12 số (tránh gửi nhầm số CCCD khi tự lấy ngữ cảnh màn hình)
    .replace(/\b\d{12}\b/g, '[đã che]')
    // bỏ chuỗi khóa / token nếu có trên màn hình
    .replace(/AIza[0-9A-Za-z_-]{10,}|sk-[0-9A-Za-z_-]{10,}|eyJhbGciOi[0-9A-Za-z_.-]{20,}/g, '[đã che]');

  if (raw) parts.push(raw);
  const combined = parts.join('\n').trim();
  return combined.length > maxChars ? `${combined.slice(0, maxChars)}…` : combined;
}

const endpoint = () => `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/ai-chat`;

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  return {
    'Content-Type': 'application/json',
    apikey: config.supabasePublishableKey,
    Authorization: `Bearer ${token}`,
  };
}

/** Kiểm tra Gemini đã có khóa trên server chưa (chỉ trả boolean). Lỗi mạng trả null để không làm phiền người dùng. */
export async function checkAiStatus(signal?: AbortSignal): Promise<AiStatus | null> {
  if (!navigator.onLine) return null;
  try {
    const res = await fetch(endpoint(), {
      method: 'POST',
      signal,
      headers: await authHeaders(),
      body: JSON.stringify({ action: 'status' }),
    });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null) as { available?: AiStatus; tenantKey?: boolean } | null;
    if (j?.available && typeof j.available.gemini === 'boolean') {
      return { gemini: j.available.gemini, tenantKey: j.tenantKey === true || j.available.tenantKey === true };
    }
    return null;
  } catch {
    return null;
  }
}

/** Kiểm tra Gemini API Key với Google (qua máy chủ, không gọi Google từ trình duyệt). Ném lỗi có nội dung tiếng Việt. */
export async function verifyGeminiKey(apiKey: string, model: string): Promise<void> {
  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ action: 'verify_key', apiKey, model }),
  });
  const j = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!res.ok || j?.ok !== true) throw new Error(j?.error || 'Không kiểm tra được khóa Gemini.');
}

async function postAiChat(body: Record<string, unknown>, signal?: AbortSignal): Promise<AiReply> {
  if (!navigator.onLine) {
    throw new Error('Thiết bị đang mất mạng. Vui lòng kết nối Internet để hỏi AI.');
  }
  let res: Response;
  try {
    res = await fetch(endpoint(), {
      method: 'POST',
      signal,
      headers: await authHeaders(),
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (signal?.aborted) throw new DOMException('Đã dừng yêu cầu', 'AbortError');
    throw new Error('Không kết nối được máy chủ AI. Kiểm tra mạng hoặc thử lại sau.');
  }

  const data = await res.json().catch(() => null) as { reply?: string; model?: AiModel; provider?: string; error?: string } | null;
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error('Máy chủ chưa triển khai hàm ai-chat. Vui lòng deploy Supabase Edge Function ai-chat.');
    }
    // 502/503/504 = nhà cung cấp AI chưa trả lời được (hết hạn mức, quá giờ, khóa/nhà xe chưa cấu hình):
    // nói rõ đây là lỗi phía nhà cung cấp để người dùng không tưởng phần mềm hỏng.
    if ((res.status === 502 || res.status === 503 || res.status === 504) && data?.error) {
      throw new Error(`${data.error} (lỗi từ nhà cung cấp AI, không phải dữ liệu của nhà xe bị mất)`);
    }
    throw new Error(data?.error || `Máy chủ AI báo lỗi (HTTP ${res.status}).`);
  }
  if (!data?.reply) {
    throw new Error('AI không trả về nội dung. Vui lòng thử lại.');
  }
  return {
    reply: data.reply,
    model: 'gemini',
    provider: data.provider || 'gemini',
  };
}

/** Gửi câu hỏi tới Edge Function `ai-chat` (tab Gemini). */
export async function askAi(params: {
  message: string;
  history: AiTurn[];
  screen: string;
  context?: string;
  tenant?: string;
  signal?: AbortSignal;
}): Promise<AiReply> {
  return postAiChat({
    model: 'gemini',
    mode: 'chat',
    message: params.message,
    history: params.history.slice(-8),
    screen: params.screen,
    context: params.context || undefined,
    tenant: params.tenant || undefined,
  }, params.signal);
}

/** Soạn nháp trả lời tin Messenger từ tin khách (máy chủ tự nạp giá vé / giờ chạy thật của nhà xe). */
export async function draftMessengerReply(params: {
  customerMessage: string;
  tenant?: string;
  signal?: AbortSignal;
}): Promise<AiReply> {
  return postAiChat({
    model: 'gemini',
    mode: 'messenger',
    message: params.customerMessage,
    tenant: params.tenant || undefined,
  }, params.signal);
}
