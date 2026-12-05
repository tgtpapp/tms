// Đọc bảng lịch / vé trên tab khác qua Chrome Extension "TMS - Đọc lịch từ tab khác" (extension/vexere-tab-reader).
// Chữ đọc được đưa vào ô dán của Nhập điều hành, rồi đi qua đúng bộ đọc có sẵn (không thêm bước AI).
// ID cố định theo `key` trong manifest.json của extension. Đổi ID thì phải đổi ở đây.

export const TAB_EXT_ID = 'ellhlfoiegcfiacmjpdnhjkacpnplinc';

export type TabReadErr = 'no_extension' | 'no_tab' | 'internal_page' | 'no_table' | 'denied' | 'timeout' | 'failed' | 'login' | 'date_failed' | 'route_failed';

const MSG: Record<TabReadErr, string> = {
  no_extension: 'Chưa bật extension đọc tab. Cài "TMS - Đọc lịch từ tab khác" (chrome://extensions → Chế độ nhà phát triển → Tải tiện ích đã giải nén), rồi tải lại trang.',
  no_tab: 'Không tìm thấy tab khác đang mở. Mở trang Vexere ở tab bên cạnh rồi thử lại.',
  internal_page: 'Tab kia là trang nội bộ của trình duyệt (chrome://…) nên không đọc được. Chuyển sang tab trang Vexere rồi thử lại.',
  no_table: 'Không tìm thấy bảng lịch trên tab kia. Mở đúng trang Điều hành xe (có bảng lịch) rồi thử lại.',
  denied: 'Trình duyệt không cho đọc trang này (trang PDF, cửa hàng tiện ích…).',
  timeout: 'Hết thời gian chờ extension đọc tab. Thử lại sau.',
  failed: 'Không đọc được tab kia.',
  login: 'Phiên đăng nhập Vexere đã hết. Đăng nhập lại Vexere trên máy văn phòng rồi thử lại.',
  date_failed: 'Không đổi được ngày trên Vexere sang hôm nay. Chọn ngày hôm nay trên trang rồi thử lại.',
  route_failed: 'Không đổi được bộ lọc tuyến sang "Tất cả tuyến". Chọn "Tất cả" trên trang Vexere rồi thử lại.',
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

const TIMEOUT_MS = 20000;

/** Gửi lệnh đọc tab sang extension. Không gợi ý thì extension tự chọn tab Vexere, hoặc tab dùng gần nhất. */
export function readOtherTab(hint = ''): Promise<{ text: string; title: string; url: string }> {
  const runtime = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;
  if (!runtime?.sendMessage) return Promise.reject(new TabReadError('no_extension'));
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new TabReadError('timeout')), TIMEOUT_MS);
    try {
      runtime.sendMessage(TAB_EXT_ID, { type: 'read', hint }, (r) => {
        window.clearTimeout(timer);
        const le = runtime.lastError;
        if (le) {
          // Không có extension nào mang mã này: Chrome báo "Receiving end does not exist"
          const code: TabReadErr = /Receiving end|Could not establish|not exist/i.test(le.message ?? '') ? 'no_extension' : 'failed';
          reject(new TabReadError(code));
          return;
        }
        const res = r as { ok?: boolean; error?: string; message?: string; text?: string; title?: string; url?: string } | undefined;
        if (!res?.ok || !res.text) {
          const code: TabReadErr = res?.error && res.error in MSG ? (res.error as TabReadErr) : 'failed';
          reject(new TabReadError(code, res?.message || undefined));
          return;
        }
        resolve({ text: res.text, title: res.title ?? '', url: res.url ?? '' });
      });
    } catch {
      window.clearTimeout(timer);
      reject(new TabReadError('no_extension'));
    }
  });
}
