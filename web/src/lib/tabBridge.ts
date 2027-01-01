// Đọc bảng lịch / vé trên tab khác qua Chrome Extension "TMS - Đọc lịch từ tab khác" (extension/vexere-tab-reader).
// Chữ đọc được đưa vào ô dán của Nhập điều hành, rồi đi qua đúng bộ đọc có sẵn (không thêm bước AI).
// ID cố định theo `key` trong manifest.json của extension. Đổi ID thì phải đổi ở đây.

export const TAB_EXT_ID = 'ellhlfoiegcfiacmjpdnhjkacpnplinc';
/** Bản tiện ích tối thiểu được dùng. Bản cũ hơn không báo lỗi chi tiết và có thể còn lỗi đã sửa: báo cài lại. Đổi cùng lúc với manifest.json. */
export const TAB_EXT_MIN_VERSION = '1.2.47';

/** So sánh số phiên bản dạng a.b.c; không có số thì coi là cũ */
export function tabExtTooOld(version: string | undefined | null, min = TAB_EXT_MIN_VERSION): boolean {
  if (!version) return true;
  const a = version.split('.').map((x) => parseInt(x, 10) || 0);
  const b = min.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

export type TabReadErr = 'no_extension' | 'no_tab' | 'internal_page' | 'no_table' | 'denied' | 'timeout' | 'failed' | 'login' | 'date_failed' | 'route_failed' | 'outdated' | 'incomplete';

/** Địa chỉ tải bản tiện ích mới nhất (tệp zip đóng gói tự động khi đưa giao diện lên) */
export const TAB_EXT_DOWNLOAD = '/tms-doc-lich-tab.zip';

const MSG: Record<TabReadErr, string> = {
  no_extension: `Chưa bật extension đọc tab. Tải bản tiện ích tại ${TAB_EXT_DOWNLOAD}, giải nén, rồi mở chrome://extensions → bật Chế độ nhà phát triển → Tải tiện ích đã giải nén và chọn thư mục vừa giải nén. Sau đó tải lại trang.`,
  no_tab: 'Không tìm thấy tab khác đang mở. Mở trang Vexere ở tab bên cạnh rồi thử lại.',
  internal_page: 'Tab kia là trang nội bộ của trình duyệt (chrome://…) nên không đọc được. Chuyển sang tab trang Vexere rồi thử lại.',
  no_table: 'Không tìm thấy bảng lịch trên tab kia. Mở đúng trang Điều hành xe (có bảng lịch) rồi thử lại.',
  denied: 'Trình duyệt không cho đọc trang này (trang PDF, cửa hàng tiện ích…).',
  timeout: 'Hết thời gian chờ extension đọc tab. Thử lại sau.',
  failed: 'Không đọc được tab kia.',
  outdated: `Tiện ích đọc tab trên máy này là bản cũ. Tải bản ${TAB_EXT_MIN_VERSION} tại ${TAB_EXT_DOWNLOAD}, giải nén, rồi vào chrome://extensions bấm làm mới tiện ích (hoặc gỡ rồi Tải tiện ích đã giải nén và chọn thư mục mới), sau đó tải lại TMS.`,
  login: 'Phiên đăng nhập Vexere đã hết. Đăng nhập lại Vexere trên máy văn phòng rồi thử lại.',
  date_failed: 'Không đổi được ngày trên Vexere sang hôm nay. Chọn ngày hôm nay trên trang rồi thử lại.',
  route_failed: 'Không đổi được bộ lọc tuyến sang "Tất cả tuyến". Chọn "Tất cả" trên trang Vexere rồi thử lại.',
  incomplete: 'Lịch Vexere chưa xác minh đủ trang hoặc chưa xác minh đúng ngày/tất cả tuyến; TMS không nhận dữ liệu này.',
};

export class TabReadError extends Error {
  code: TabReadErr;
  constructor(code: TabReadErr, message?: string) {
    super(message || MSG[code]);
    this.code = code;
  }
}

interface ChromeRuntime {
  sendMessage: (id: string, msg: unknown, cb: (r: unknown) => void) => void;
  lastError?: { message?: string };
}

// Giới hạn cứng ở phía giao diện để thao tác không treo nhiều phút nếu tab/extension không phản hồi.
// Extension tự giới hạn thời gian đọc phân trang thấp hơn mức này.
const TIMEOUT_MS = 90000;

/** Gửi lệnh đọc tab sang extension. Không gợi ý thì extension tự chọn tab Vexere, hoặc tab dùng gần nhất. */
export function readOtherTab(hint = '', date?: string): Promise<{ text: string; title: string; url: string; pageDate: string | null; complete: boolean; allRoutesVerified: boolean }> {
  const runtime = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;
  if (!runtime?.sendMessage) return Promise.reject(new TabReadError('no_extension'));
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: (value?: any) => void, value?: any) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      fn(value);
    };
    const timer = window.setTimeout(() => finish(reject, new TabReadError('timeout')), TIMEOUT_MS);
    try {
      runtime.sendMessage(TAB_EXT_ID, { type: 'read', hint, date }, (r) => {
        if (settled) return; // Bỏ phản hồi đến muộn sau khi giao diện đã báo timeout.
        const le = runtime.lastError;
        if (le) {
          // Không có extension nào mang mã này: Chrome báo "Receiving end does not exist"
          const code: TabReadErr = /Receiving end|Could not establish|not exist/i.test(le.message ?? '') ? 'no_extension' : 'failed';
          finish(reject, new TabReadError(code));
          return;
        }
        const res = r as { ok?: boolean; version?: string; error?: string; message?: string; text?: string; title?: string; url?: string; pageDate?: string | null; complete?: boolean; allRoutesVerified?: boolean } | undefined;
        // Bản cũ (không có số phiên bản hoặc thấp hơn bản tối thiểu): báo cài lại, không tin kết quả của bản cũ
        if (tabExtTooOld(res?.version)) { finish(reject, new TabReadError('outdated')); return; }
        if (!res?.ok || !res.text) {
          const code: TabReadErr = res?.error && res.error in MSG ? (res.error as TabReadErr) : 'failed';
          finish(reject, new TabReadError(code, res?.message || undefined));
          return;
        }
        // Ràng buộc ngày ở cả hai đầu: extension đã kiểm tra DOM, TMS kiểm tra lại trước parser/auto-apply.
        if (date && (res.pageDate !== date || res.complete !== true || res.allRoutesVerified !== true)) {
          finish(reject, new TabReadError(res.pageDate !== date ? 'date_failed' : 'incomplete'));
          return;
        }
        finish(resolve, { text: res.text, title: res.title ?? '', url: res.url ?? '', pageDate: res.pageDate ?? null, complete: res.complete === true, allRoutesVerified: res.allRoutesVerified === true });
      });
    } catch {
      finish(reject, new TabReadError('no_extension'));
    }
  });
}
