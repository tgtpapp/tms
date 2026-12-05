// Kết nối phía giao diện tới Edge Function `ai-ticket` (KHÔNG chứa khóa AI nào ở trình duyệt).
// - Chỉ gửi nội dung người dùng dán; máy chủ đọc bằng AI, kiểm tra rồi ghi qua RPC cho phép.
// - Vé đọc rõ: máy chủ ghi luôn, trả kết quả (kèm action_id để Hoàn tác).
// - Có lịch chạy: máy chủ trả bảng so sánh; bấm "Cập nhật" gọi action "ghi" (ghi cả lịch chạy lẫn vé một lần).
import { config } from '../config';
import { supabase } from './supabase';

export type AiTicketKind = 've' | 'lich' | 'ca_hai' | 'hoi_lai' | 'khong_co';

export interface AiTicketRow {
  ngay: string;
  tuyen: string;
  gio: string;
  direction: 'di' | 've' | null;
  ten: string | null;
  sdt: string | null;
  ghe: string;
  trang_thai: 'da_tt' | 'coc' | 'giu_cho';
  coc: number | null;
  don: string | null;
  tra: string | null;
  ghi_chu: string | null;
  nghi_ngo?: string[];
}

export interface AiScheduleRow {
  ngay: string;
  tuyen: string;
  gio: string;
  direction: 'di' | 've' | null;
  loai_xe: string | null;
  nghi_ngo?: string[];
}

/** Một dòng trong bảng so sánh lịch chạy (do máy chủ so với lịch đang có trong TMS) */
export interface AiPreviewRow {
  ngay: string;
  tuyen: string;
  gio: string;
  direction?: string;
  route_id?: string;
  trip_id?: string;
  trang_thai: 'moi' | 'co' | 'khac' | 'khoa' | 'thieu';
  ly_do?: string;
}

export interface AiLoi {
  ghe?: string;
  dong?: string;
  loi: string;
}

export interface AiApplied {
  action_id?: string;
  ve?: { saved: number; loi: AiLoi[] };
  lich?: { moi: number; cap_nhat: number; loi: AiLoi[] };
}

export interface AiReadResult {
  kind: AiTicketKind;
  question?: string;
  tickets?: AiTicketRow[];
  schedules?: AiScheduleRow[];
  preview?: AiPreviewRow[];
  applied?: AiApplied;
  warnings?: string[];
  provider?: string;
}

const endpoint = () => `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/ai-ticket`;

async function post(body: Record<string, unknown>, signal?: AbortSignal): Promise<AiReadResult> {
  if (!navigator.onLine) throw new Error('Thiết bị đang mất mạng. Vui lòng kết nối Internet rồi thử lại.');
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  let res: Response;
  try {
    res = await fetch(endpoint(), {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', apikey: config.supabasePublishableKey, Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (signal?.aborted) throw new DOMException('Đã dừng yêu cầu', 'AbortError');
    throw new Error('Không kết nối được máy chủ AI. Kiểm tra mạng hoặc thử lại sau.');
  }
  const data2 = (await res.json().catch(() => null)) as (AiReadResult & { error?: string }) | null;
  if (!res.ok) {
    if (res.status === 404) throw new Error('Máy chủ chưa triển khai hàm ai-ticket.');
    throw new Error(data2?.error || `Máy chủ AI báo lỗi (HTTP ${res.status}).`);
  }
  return data2 ?? { kind: 'khong_co' };
}

/** Gửi nội dung dán: AI đọc, kiểm tra; vé đọc rõ thì ghi luôn, có lịch chạy thì trả bảng so sánh. */
export const readTickets = (text: string, signal?: AbortSignal) => post({ action: 'doc', text }, signal);

/** Bấm "Cập nhật": ghi lịch chạy + vé trong một lần. */
export const applyTickets = (tickets: AiTicketRow[], schedules: AiScheduleRow[], signal?: AbortSignal) =>
  post({ action: 'ghi', tickets, schedules }, signal);

/** Hoàn tác lần ghi gần nhất (không truyền action_id) hoặc đúng lần ghi p_action_id. */
export const undoTickets = (actionId?: string | null, signal?: AbortSignal) =>
  post({ action: 'hoan_tac', action_id: actionId ?? null }, signal);

export const STATUS_TEXT: Record<AiTicketRow['trang_thai'], string> = {
  da_tt: 'Đã thanh toán',
  coc: 'Đã cọc',
  giu_cho: 'Giữ chỗ',
};

export const PREVIEW_TEXT: Record<AiPreviewRow['trang_thai'], string> = {
  moi: 'Mới thêm',
  co: 'Đã có sẵn',
  khac: 'Khác biệt',
  khoa: 'Đã xuất bến',
  thieu: 'Thiếu thông tin',
};

export const money = (n: number) => `${n.toLocaleString('vi-VN')} đ`;
