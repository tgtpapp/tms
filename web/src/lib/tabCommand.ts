// Lệnh "lấy lịch từ tab Vexere" từ khung Hỏi AI: đưa vào hàng đợi extension_commands, rồi chờ kết quả.
// Tiện ích trên máy văn phòng (đã đăng nhập) nghe hàng đợi qua realtime, đọc tab Vexere đang mở, nhập chuyến mới
// và ghi kết quả vào chính dòng đó. Không cần mở TMS trên máy văn phòng. Không dùng AI cho bước này.
import { supabase } from './supabase';

export const TAB_WAIT_MS = 30_000;
const POLL_MS = 3_000;
const LATE_WATCH_MS = 10 * 60_000;

export type TabCmdStatus = 'cho' | 'dang_xu_ly' | 'xong' | 'loi';

export interface TabCmdResult {
  ngay: string;
  moi: number;
  da_co: number;
  bo_sung?: number;
  cap_nhat?: number;
  mo_lai?: number;
  huy?: string[];
  giu_ve?: string[];
  can_sua: string[];
  khong_khop: string[];
  loi: string[];
}

interface CmdRow { id: string; status: TabCmdStatus; result: TabCmdResult | null; error: string | null }

/** Nhận diện câu nhắn yêu cầu đọc lịch / vé trên tab Vexere (không phân biệt dấu) */
export function isVexereTabRequest(text: string): boolean {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  const nguon = /(vexere|ve xe|tab|dieu hanh|lich ve|lich chay)/.test(t);
  // "lịch xe … điền/nhập vào app" (ví dụ: lấy lịch xe hôm nay điền vào app)
  const lich_xe = /lich/.test(t) && /(xe|chuyen)/.test(t) && /(dien|nhap)/.test(t) && /app/.test(t);
  const hanh_dong = /(lay|doc|nhap|dien|luu|cap nhat|dong bo|keo)/.test(t);
  return hanh_dong && (nguon || lich_xe);
}

/** Câu trạng thái ngắn cho khung chat */
export function tabCmdStatusText(s: TabCmdStatus): string {
  if (s === 'dang_xu_ly') return 'Máy văn phòng đã nhận lệnh, đang đọc tab Vexere…';
  return 'Đã đưa lệnh vào hàng đợi, đang chờ máy văn phòng…';
}

export function tabCmdResultText(r: TabCmdResult): string {
  const d = r.ngay.split('-');
  const lines = [`Lịch ngày ${d[2]}/${d[1]}/${d[0]}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có.`];
  if (r.mo_lai) lines.push(`Đã mở lại ${r.mo_lai} chuyến Vexere có lại.`);
  if (r.bo_sung) lines.push(`Đã điền xe / lái cho ${r.bo_sung} chuyến chưa xếp.`);
  if (r.cap_nhat) lines.push(`Đã cập nhật xe / lái theo Vexere cho ${r.cap_nhat} chuyến.`);
  if (r.huy?.length) lines.push(`Đã hủy ${r.huy.length} chuyến không còn trên Vexere (chưa có vé): ${r.huy.join('; ')}.`);
  if (r.giu_ve?.length) lines.push(`${r.giu_ve.length} chuyến không còn trên Vexere nhưng đã có vé, giữ nguyên: ${r.giu_ve.join('; ')}.`);
  if (r.can_sua.length) lines.push(`Cần sửa tay (chưa thay đổi): ${r.can_sua.join('; ')}.`);
  if (r.khong_khop.length) lines.push(`Không khớp tuyến trong app, cần nhập tay: ${r.khong_khop.join('; ')}.`);
  if (r.loi.length) lines.push(`Lỗi: ${r.loi.join('; ')}.`);
  return lines.join('\n');
}

/** Lỗi khi đưa lệnh vào hàng đợi: thiếu quyền Điều hành thì nói rõ quyền cần có */
export function lenhLoi(raw?: string): string {
  if (/row-level security|42501/i.test(raw ?? '')) {
    return 'Tài khoản đang dùng chưa có quyền Điều hành. Nhờ quản trị kiểm tra quyền "Điều hành" (Thêm chuyến) trong Phân quyền rồi thử lại.';
  }
  return raw || 'Không đưa được lệnh vào hàng đợi.';
}

export const TAB_TIMEOUT_TEXT =
  'Chưa nhận được phản hồi sau 30 giây. Hãy kiểm tra máy tính văn phòng: Chrome đã mở chưa, tiện ích "TMS - Đọc lịch từ tab khác" đã bật và đã đăng nhập chưa, và tab Vexere đang mở đúng trang Điều hành xe chưa.';

/**
 * Xếp lệnh và chờ kết quả. onStatus báo khi đổi trạng thái.
 * Trả về kết quả hoặc thông điệp lỗi / hết giờ. Sau khi hết 30 giây vẫn theo dõi tiếp để báo kết quả muộn qua onLate.
 */
export function runTabCommand(
  hint: string,
  onStatus: (s: TabCmdStatus) => void,
  onLate: (text: string) => void,
): Promise<{ ok: true; result: TabCmdResult } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const stop = () => {
      if (poll) clearInterval(poll);
      if (timer) clearTimeout(timer);
      if (channel) void supabase.removeChannel(channel);
    };
    const finish = (row: CmdRow) => {
      if (row.status === 'xong' && row.result) {
        const ok = { ok: true as const, result: row.result };
        if (!done) { done = true; stop(); resolve(ok); } else { onLate(tabCmdResultText(row.result)); stop(); }
        return true;
      }
      if (row.status === 'loi') {
        const text = row.error || 'Máy văn phòng không đọc được tab Vexere.';
        if (!done) { done = true; stop(); resolve({ ok: false, error: text }); } else { onLate(text); stop(); }
        return true;
      }
      return false;
    };

    void (async () => {
      const { data, error } = await supabase
        .from('extension_commands')
        .insert({ kind: 'doc_lich_tab', hint, status: 'cho' })
        .select('id, status, result, error')
        .single();
      if (error || !data) {
        done = true;
        resolve({ ok: false, error: lenhLoi(error?.message) });
        return;
      }
      const id = (data as CmdRow).id;
      onStatus('cho');

      const handle = (row: CmdRow) => {
        if (finish(row)) return;
        if (row.status === 'dang_xu_ly') onStatus('dang_xu_ly');
      };

      channel = supabase
        .channel(`ext-cmd-${id}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'extension_commands', filter: `id=eq.${id}` },
          (p) => handle(p.new as CmdRow))
        .subscribe();

      // Dự phòng khi realtime chậm hoặc tạm rớt
      poll = setInterval(async () => {
        const { data: row } = await supabase.from('extension_commands').select('id, status, result, error').eq('id', id).maybeSingle();
        if (row) handle(row as CmdRow);
      }, POLL_MS);

      timer = setTimeout(() => {
        if (!done) { done = true; resolve({ ok: false, error: TAB_TIMEOUT_TEXT }); }
        // Theo dõi thêm để báo kết quả muộn, rồi tự dừng
        timer = setTimeout(stop, LATE_WATCH_MS);
      }, TAB_WAIT_MS);
    })();
  });
}
