// Lệnh "lấy lịch từ tab Vexere" từ khung Hỏi AI: đưa vào hàng đợi extension_commands, rồi chờ kết quả.
// Tiện ích trên máy văn phòng (đã đăng nhập) nghe hàng đợi qua realtime, đọc tab Vexere đang mở, nhập chuyến mới
// và ghi kết quả vào chính dòng đó. Không cần mở TMS trên máy văn phòng. Không dùng AI cho bước này.
import { supabase } from './supabase';

export const TAB_WAIT_MS = 30_000;
const POLL_MS = 3_000;
const LATE_WATCH_MS = 10 * 60_000;
/** Bắn khi lệnh Vexere xong: màn Điều hành nạp lại chuyến, xe, lái ngay (không cần đổi ngày) */
export const LICH_DOI_EVENT = 'tms-lich-doi';

export type TabCmdStatus = 'cho' | 'dang_xu_ly' | 'xong' | 'loi';

export interface TabCmdResult {
  ngay: string;
  ngay_den?: string;        // khi đọc nhiều ngày: ngày cuối
  so_ngay?: number;         // số ngày đã đọc
  ngay_chua?: string[];     // các ngày Vexere chưa xếp lịch (đã bỏ qua)
  khong_huy?: boolean;
  chua_co_lich?: boolean;   // ngày sau hôm nay mà Vexere chưa xếp lịch: bỏ qua
  moi: number;
  da_co: number;
  bo_sung?: number;
  cap_nhat?: number;
  doi_gio?: number;
  mo_lai?: number;
  huy?: string[];
  giu_ve?: string[];
  can_sua: string[];
  khong_khop: string[];
  loi: string[];
  ve?: {                    // vé của các chuyến trong ngày (tab Hành khách)
    moi: number; cap_nhat: number; huy: number; giu_nguyen: number; bo_qua_xuat_ben: number;
    khong_khop: string[]; loi: string[];
  };
}

interface CmdRow { id: string; status: TabCmdStatus; result: TabCmdResult | null; error: string | null }

const bo_dau = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const TZ = 'Asia/Ho_Chi_Minh';
const homNayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

/** Ngày được nhắc trong câu lệnh: "hôm nay", "mai" hoặc dd/mm (có thể kèm /yyyy). Trả về yyyy-mm-dd, hoặc null nếu không nhắc ngày. */
export function ngayTrongCau(text: string): string | null {
  const t = bo_dau(text);
  const hom = homNayIso();
  if (/\bhom nay\b/.test(t)) return hom;
  if (/\bmai\b/.test(t)) {
    const [y, m, d] = hom.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  }
  const x = /\b(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{4}))?\b/.exec(t);
  if (!x) return null;
  const d = Number(x[1]), mo = Number(x[2]);
  let y = x[3] ? Number(x[3]) : Number(hom.slice(0, 4));
  const kiemTra = (yy: number) => {
    const iso = `${yy}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dt = new Date(Date.UTC(yy, mo - 1, d));
    return dt.getUTCDate() === d && dt.getUTCMonth() === mo - 1 ? iso : null;
  };
  let iso = kiemTra(y);
  // Không ghi năm: ngày đã qua của năm nay thì hiểu là năm sau
  if (iso && !x[3] && iso < hom) { y += 1; iso = kiemTra(y); }
  return iso;
}

/** Gợi ý gửi cho tiện ích: "vexere" (hôm nay) hoặc "vexere ngay:yyyy-mm-dd" khi câu lệnh có ngày */
/** Số ngày đọc khi câu lệnh không ghi ngày cụ thể: hôm nay và ngày mai */
export const SO_NGAY_TIEP_THEO = 2;

export function ngayTiepTheo(n: number = SO_NGAY_TIEP_THEO): string[] {
  const [y, m, d] = homNayIso().split('-').map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
}

/** Mỗi lệnh đọc đúng một ngày: có ngày (hôm nay, mai, dd/mm) thì đọc ngày đó; không ghi ngày thì đọc hôm nay. */
export function hintTuCau(text: string): string {
  const ngay = ngayTrongCau(text);
  if (ngay) return `vexere ngay:${ngay}`;
  return 'vexere';
}

/** Nhận diện câu nhắn yêu cầu đọc lịch / vé trên tab Vexere (không phân biệt dấu) */
export function isVexereTabRequest(text: string): boolean {
  const t = bo_dau(text);
  const nguon = /(vexere|ve xe|tab|dieu hanh|lich ve|lich chay)/.test(t);
  // "lịch xe … điền/nhập vào app" (ví dụ: lấy lịch xe hôm nay điền vào app)
  const lich_xe = /lich/.test(t) && /(xe|chuyen)/.test(t) && /(dien|nhap)/.test(t) && /app/.test(t);
  // "cập nhật lịch ngày 06/12", "lấy lịch ngày mai"
  const lich_ngay = /lich/.test(t) && ngayTrongCau(text) !== null;
  const hanh_dong = /(lay|doc|nhap|dien|luu|cap nhat|dong bo|keo)/.test(t);
  return hanh_dong && (nguon || lich_xe || lich_ngay);
}

/** Câu nhắn yêu cầu tải lại tab Vexere (không phân biệt dấu) */
export function isLamMoiRequest(text: string): boolean {
  const t = bo_dau(text);
  return /(lam moi|tai lai|refresh|reload|f5)/.test(t) && /(vexere|tab|trang)/.test(t);
}

/** Câu trạng thái ngắn cho khung chat */
export function tabCmdStatusText(s: TabCmdStatus): string {
  if (s === 'dang_xu_ly') return 'Máy văn phòng đã nhận lệnh, đang đọc tab Vexere…';
  return 'Đã đưa lệnh vào hàng đợi, đang chờ máy văn phòng…';
}

const ngayNgan = (iso: string) => { const d = iso.split('-'); return `${d[2]}/${d[1]}`; };

export function tabCmdResultText(r: TabCmdResult): string {
  if (r.so_ngay && r.so_ngay > 1) {
    const khoang = `${ngayNgan(r.ngay)} đến ${ngayNgan(r.ngay_den ?? r.ngay)}`;
    if (r.chua_co_lich) return `Vexere chưa xếp lịch các ngày từ ${khoang}, bỏ qua.`;
    const dong = [`Lịch ${r.so_ngay} ngày từ ${khoang}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có.`];
    if (r.ngay_chua?.length) dong.push(`Chưa có lịch, bỏ qua: ${r.ngay_chua.map(ngayNgan).join(', ')}.`);
    return [...dong, ...chiTietKetQua(r)].join('\n');
  }
  const d = r.ngay.split('-');
  if (r.chua_co_lich) return `Vexere chưa xếp lịch ngày ${d[2]}/${d[1]}/${d[0]}, bỏ qua.`;
  const dong = [`Lịch ngày ${d[2]}/${d[1]}/${d[0]}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có.`];
  return [...dong, ...chiTietKetQua(r)].join('\n');
}

function chiTietKetQua(r: TabCmdResult): string[] {
  const lines: string[] = [];
  if (r.khong_huy) lines.push('Đọc ngày tương lai: không tự hủy các chuyến chỉ vì vắng khỏi snapshot; riêng chuyến VeXeRe hiển thị rõ nhưng thiếu cả xe lẫn lái vẫn được hủy mềm nếu chưa có vé và chưa xuất bến.');
  if (r.mo_lai) lines.push(`Đã mở lại ${r.mo_lai} chuyến Vexere có lại.`);
  if (r.bo_sung) lines.push(`Đã điền xe / lái cho ${r.bo_sung} chuyến chưa xếp.`);
  if (r.cap_nhat) lines.push(`Đã cập nhật xe / lái theo Vexere cho ${r.cap_nhat} chuyến.`);
  if (r.doi_gio) lines.push(`Đã đổi giờ ${r.doi_gio} chuyến theo Vexere (giữ vé).`);
  if (r.huy?.length) lines.push(`Đã hủy ${r.huy.length} chuyến không còn trên Vexere (chưa có vé): ${r.huy.join('; ')}.`);
  if (r.giu_ve?.length) lines.push(`${r.giu_ve.length} chuyến không còn trên Vexere nhưng đã có vé, giữ nguyên: ${r.giu_ve.join('; ')}.`);
  if (r.can_sua.length) lines.push(`Cần sửa tay (chưa thay đổi): ${r.can_sua.join('; ')}.`);
  if (r.khong_khop.length) lines.push(`Không khớp tuyến trong app, cần nhập tay: ${r.khong_khop.join('; ')}.`);
  if (r.loi.length) lines.push(`Lỗi: ${r.loi.join('; ')}.`);
  if (r.ve) {
    const v = r.ve;
    lines.push(`Vé: thêm ${v.moi}, cập nhật ${v.cap_nhat}, hủy ${v.huy}, giữ nguyên ${v.giu_nguyen}, bỏ qua ${v.bo_qua_xuat_ben} chuyến đã xuất bến.`);
    if (v.khong_khop.length) lines.push(`Vé chưa đồng bộ vì không khớp chuyến: ${v.khong_khop.join('; ')}.`);
    if (v.loi.length) lines.push(`Lỗi vé: ${v.loi.join('; ')}.`);
  }
  return lines;
}

/** Lỗi khi đưa lệnh vào hàng đợi: thiếu quyền Điều hành thì nói rõ quyền cần có */
export function lenhLoi(raw?: string): string {
  if (/row-level security|42501/i.test(raw ?? '')) {
    return 'Tài khoản đang dùng chưa có quyền Điều hành. Nhờ quản trị kiểm tra quyền "Điều hành" (Thêm chuyến) trong Phân quyền rồi thử lại.';
  }
  return raw || 'Không đưa được lệnh vào hàng đợi.';
}

/** Máy văn phòng quá lâu không báo trực thì coi như không có máy nào nhận lệnh được */
export const MAY_TRUC_MS = 90_000;

export interface TrangThaiMay {
  /** Có máy nào báo trực trong 90 giây gần đây không */
  truc: boolean;
  /** Số giây kể từ lần báo trực gần nhất, null khi chưa từng báo */
  giay: number | null;
  /** Lỗi gần nhất của máy đang trực (mất phiên, mất mạng…) — chỉ có khi máy báo trực mà lỗi */
  loi: string | null;
  version: string | null;
}

/**
 * Đọc trạng thái máy văn phòng để biết trước có ai nhận lệnh hay không.
 * Không đọc được (chưa chạy migration) thì trả null và mọi thứ chạy như cũ.
 */
export async function docTrangThaiMay(): Promise<TrangThaiMay | null> {
  const { data, error } = await supabase
    .from('extension_agents')
    .select('last_seen, last_error, version')
    .order('last_seen', { ascending: false, nullsFirst: false })
    .limit(1);
  if (error || !data) return null;
  const row = data[0] as { last_seen: string | null; last_error: string | null; version: string | null } | undefined;
  if (!row?.last_seen) return { truc: false, giay: null, loi: null, version: null };
  const giay = Math.max(0, Math.round((Date.now() - new Date(row.last_seen).getTime()) / 1000));
  return { truc: giay * 1000 <= MAY_TRUC_MS, giay, loi: row.last_error, version: row.version };
}

/** Câu báo khi gửi lệnh mà không có máy văn phòng nào đang trực */
export function mayKhongTrucText(t: TrangThaiMay | null): string {
  const luc = t?.giay == null ? 'chưa lần nào' : t.giay < 120 ? `${t.giay} giây trước` : `${Math.round(t.giay / 60)} phút trước`;
  const dau = t?.giay == null
    ? 'Chưa có máy văn phòng nào bật tiện ích đọc tab Vexere.'
    : `Máy văn phòng báo trực lần cuối ${luc}, hiện không có máy nào nhận lệnh.`;
  const loi = t?.loi ? `\nLỗi gần nhất trên máy đó: ${t.loi}` : '';
  return `${dau}${loi}\nMở Chrome trên máy văn phòng, kiểm tra tiện ích "TMS – Đọc lịch từ tab khác" đã bật và đã đăng nhập (bấm biểu tượng tiện ích để xem), rồi mở tab Vexere ở trang Điều hành xe. Sau đó gửi lại lệnh.`;
}

export const TAB_LAM_MOI_TIMEOUT_TEXT =
  'Chưa nhận được phản hồi sau 30 giây. Máy văn phòng chưa làm mới được tab Vexere: kiểm tra Chrome đang mở, tiện ích đã bật và đã đăng nhập, tab Vexere đang mở.';

export const TAB_TIMEOUT_TEXT =
  'Chưa nhận được phản hồi sau 30 giây. Hãy kiểm tra máy tính văn phòng: Chrome đã mở chưa, tiện ích "TMS - Đọc lịch từ tab khác" đã bật và đã đăng nhập chưa, và tab Vexere đang mở đúng trang Điều hành xe chưa.';

/**
 * Xếp lệnh và chờ kết quả. onStatus báo khi đổi trạng thái.
 * Trả về kết quả hoặc thông điệp lỗi / hết giờ. Sau khi hết 30 giây vẫn theo dõi tiếp để báo kết quả muộn qua onLate.
 */
export type TabCmdKind = 'doc_lich_tab' | 'lam_moi_tab';

export function runTabCommand(
  hint: string,
  onStatus: (s: TabCmdStatus) => void,
  onLate: (text: string) => void,
  kind: TabCmdKind = 'doc_lich_tab',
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
      if (row.status === 'xong' && row.result && kind === 'lam_moi_tab') {
        const r = row.result as unknown as { lam_moi?: number; tab?: string[] };
        const text = `Đã làm mới ${r.lam_moi ?? 0} tab Vexere trên máy văn phòng${r.tab?.length ? `: ${r.tab.join('; ')}` : ''}. Giờ gửi lại lệnh lấy lịch.`;
        const ok = { ok: true as const, result: { ngay: homNayIso(), moi: 0, da_co: 0, can_sua: [], khong_khop: [], loi: [] } as TabCmdResult };
        if (!done) { done = true; stop(); resolve(ok); onLate(text); } else { onLate(text); stop(); }
        return true;
      }
      if (row.status === 'xong' && row.result) {
        const ok = { ok: true as const, result: row.result };
        window.dispatchEvent(new Event(LICH_DOI_EVENT));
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
        .insert({ kind, hint: hint.slice(0, 400), status: 'cho' })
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
