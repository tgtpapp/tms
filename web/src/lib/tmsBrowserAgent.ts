// Client trình duyệt gọi TMS Browser Local Agent (chạy trên máy Windows của văn phòng).
// Luồng: health (không cần token) → ghép nối POST /v1/session (người dùng bấm Chấp thuận trên máy)
// → lệnh POST /v1/command với Bearer token. Token chỉ giữ trong bộ nhớ, không lưu localStorage/log.
// Không import từ tms-browser/ (gói khác); mọi hằng số trùng khớp với agent đều ghi chú bên dưới.

/** Địa chỉ mặc định của agent. Phải khớp AGENT_PORT trong tms-browser/src/config.ts và CSP trong web/vite.config.ts. */
export const TMS_AGENT_DEFAULT_URL = 'http://127.0.0.1:47821';
/** Header bắt buộc trên các lệnh (chống CSRF đơn giản: form/redirect không gửi được header này). */
export const TMS_CLIENT_HEADER = 'X-TMS-Client';
export const TMS_CLIENT_VALUE = 'web';

export type AgentLinkState = 'not_connected' | 'connecting' | 'ready' | 'error';

export interface AgentFailure {
  code: string;
  message: string;
  action: string;
}

/** Thông báo tiếng Việt theo mã lỗi của agent (bản rút gọn của ERROR_GUIDE trong tms-browser/src/errors.ts). */
const GUIDE: Record<string, { message: string; action: string }> = {
  AUTH_INVALID: { message: 'Phiên kết nối không hợp lệ hoặc đã bị thay thế.', action: 'Bấm "Kết nối lại" để ghép nối lại.' },
  SESSION_EXPIRED: { message: 'Phiên kết nối đã hết hạn (sau 15 phút).', action: 'Bấm "Kết nối lại"; TMS Browser sẽ hỏi chấp thuận lại.' },
  ORIGIN_FORBIDDEN: { message: 'Trang TMS này không nằm trong danh sách được phép trên TMS Browser.', action: 'Dùng đúng địa chỉ TMS chính thức đã cấu hình.' },
  CONSENT_DENIED: { message: 'Chưa chấp thuận kết nối trên máy TMS Browser.', action: 'Bấm "Kết nối lại" và chọn Chấp thuận trên hộp thoại của TMS Browser.' },
  CONSENT_BUSY: { message: 'TMS Browser đang chờ một yêu cầu chấp thuận khác.', action: 'Xử lý hộp thoại đang mở trên máy rồi thử lại.' },
  CONSENT_RATE_LIMITED: { message: 'Quá nhiều yêu cầu kết nối trong thời gian ngắn.', action: 'Chờ một phút rồi thử lại.' },
  TENANT_MISMATCH: { message: 'TMS Browser đang cấu hình cho nhà xe khác.', action: 'Liên hệ quản trị để cấu hình lại TMS Browser đúng nhà xe.' },
  BAD_REQUEST: { message: 'Lệnh không hợp lệ.', action: 'Tải lại trang TMS rồi thử lại.' },
  BAD_DATE: { message: 'Ngày không hợp lệ.', action: 'Chọn lại ngày (định dạng năm-tháng-ngày).' },
  BROWSER_NOT_READY: { message: 'Trình duyệt của TMS Browser chưa sẵn sàng.', action: 'Mở TMS Browser từ khay hệ thống và thử lại.' },
  VEXERE_NOT_OPEN: { message: 'Chưa mở trang VeXeRe trong TMS Browser.', action: 'Bấm "Mở VeXeRe" và đăng nhập VeXeRe trên cửa sổ đó.' },
  VEXERE_SESSION_EXPIRED: { message: 'Phiên đăng nhập VeXeRe đã hết.', action: 'Đăng nhập lại VeXeRe trực tiếp trên cửa sổ TMS Browser (không nhập qua TMS).' },
  VEXERE_DATE_PICKER_NOT_FOUND: { message: 'Không tìm thấy ô chọn ngày trên VeXeRe (có thể VeXeRe đã đổi giao diện).', action: 'Báo kỹ thuật, xuất nhật ký chẩn đoán.' },
  VEXERE_DATE_NOT_SELECTED: { message: 'Đã gửi chọn ngày nhưng VeXeRe chưa đổi sang ngày yêu cầu.', action: 'Thử lại; nếu vẫn lỗi, xuất nhật ký chẩn đoán.' },
  VEXERE_DATE_MISMATCH: { message: 'Ngày đang hiển thị trên VeXeRe khác ngày yêu cầu, không đọc dữ liệu.', action: 'Thử lại. Dữ liệu chưa được ghi nhận.' },
  VEXERE_DATA_NOT_LOADED: { message: 'VeXeRe chưa tải xong dữ liệu của ngày này.', action: 'Chờ VeXeRe tải xong rồi thử lại.' },
  VEXERE_TABLE_NOT_FOUND: { message: 'Không tìm thấy bảng lịch trên VeXeRe.', action: 'Kiểm tra đã ở đúng trang Điều hành xe; xuất nhật ký chẩn đoán.' },
  SNAPSHOT_INCOMPLETE: { message: 'Dữ liệu lịch chưa đầy đủ: có thể thiếu bộ lọc Tất cả tuyến, còn trang chưa đọc hoặc thiếu cột bắt buộc.', action: 'Không sử dụng kết quả này. Kiểm tra bộ lọc và phân trang; nếu vẫn lỗi, xuất nhật ký chẩn đoán để kỹ thuật kiểm tra.' },
  SNAPSHOT_DUPLICATE: { message: 'Dữ liệu có chuyến trùng mã, không đọc được.', action: 'Báo kỹ thuật, xuất nhật ký chẩn đoán.' },
  INTERNAL: { message: 'TMS Browser gặp lỗi nội bộ.', action: 'Xuất nhật ký chẩn đoán và báo kỹ thuật.' },
};

const NETWORK_FAILURE: AgentFailure = {
  code: 'AGENT_UNREACHABLE',
  message: 'Không kết nối được TMS Browser trên máy này.',
  action: 'Mở ứng dụng TMS Browser (biểu tượng khay hệ thống). Nếu trình duyệt hỏi quyền truy cập mạng cục bộ, bấm Cho phép.',
};

export function explainFailure(code: string, serverMessage?: string): AgentFailure {
  const g = GUIDE[code];
  if (g) return { code, message: g.message, action: g.action };
  return { code: code || 'UNKNOWN', message: serverMessage || 'Lỗi không xác định từ TMS Browser.', action: 'Xuất nhật ký chẩn đoán và báo kỹ thuật.' };
}

/** Chỉ chấp nhận http://127.0.0.1:<cổng>. Mọi giá trị khác (kể cả localhost, IP khác) bị thay bằng mặc định. */
export function normalizeAgentUrl(raw: string | undefined | null): string {
  if (!raw) return TMS_AGENT_DEFAULT_URL;
  try {
    const u = new URL(raw);
    const port = Number(u.port);
    if (
      u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || u.username || u.password ||
      (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash ||
      !u.port || !Number.isInteger(port) || port < 1024 || port > 65535
    ) return TMS_AGENT_DEFAULT_URL;
    return `http://127.0.0.1:${port}`;
  } catch {
    return TMS_AGENT_DEFAULT_URL;
  }
}

export interface AgentClientOptions {
  baseUrl: string;
  tenantId: string;
  fetchImpl?: typeof fetch;
  /** Thời gian chờ tối đa cho mỗi lệnh (ms). Đọc lịch có thể lâu nên mặc định 150 giây. */
  commandTimeoutMs?: number;
}

const HEALTH_TIMEOUT_MS = 3000;
const PAIR_TIMEOUT_MS = 90_000; // người dùng có 60 giây để bấm Chấp thuận trên máy

export class TmsBrowserAgent {
  private token: string | null = null;
  private expiresAt: string | null = null;
  private readonly baseUrl: string;
  private readonly tenantId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly commandTimeoutMs: number;

  constructor(opts: AgentClientOptions) {
    this.baseUrl = normalizeAgentUrl(opts.baseUrl);
    this.tenantId = opts.tenantId.toLowerCase();
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.commandTimeoutMs = opts.commandTimeoutMs ?? 150_000;
  }

  get isPaired(): boolean {
    if (!this.token) return false;
    const expiry = this.expiresAt ? Date.parse(this.expiresAt) : Number.NaN;
    if (Number.isFinite(expiry) && expiry <= Date.now()) {
      this.token = null;
      this.expiresAt = null;
      return false;
    }
    return true;
  }

  get sessionExpiresAt(): string | null {
    return this.expiresAt;
  }

  /** Kiểm tra agent có đang chạy. Không cần token, không lộ dữ liệu. */
  async health(): Promise<{ version: string }> {
    const body = await this.request('GET', '/v1/health', undefined, {}, HEALTH_TIMEOUT_MS);
    return { version: String(body.version ?? '') };
  }

  /** Ghép nối: agent hiện hộp thoại chấp thuận trên máy; trả về token ngắn hạn. */
  async pair(): Promise<void> {
    // Ghép nối lại phải thu hồi phiên cũ trước; nếu người dùng từ chối lần mới,
    // giao diện không được tiếp tục giữ token cũ như thể lần ghép nối đã thành công.
    await this.disconnect();
    const body = await this.request('POST', '/v1/session', { tenantId: this.tenantId }, { [TMS_CLIENT_HEADER]: TMS_CLIENT_VALUE }, PAIR_TIMEOUT_MS);
    const expiresAt = typeof body.expiresAt === 'string' ? body.expiresAt : '';
    const expiry = Date.parse(expiresAt);
    if (typeof body.token !== 'string' || !body.token || !Number.isFinite(expiry) || expiry <= Date.now()) {
      // Không giữ token nếu phản hồi ghép nối thiếu hạn dùng hợp lệ; tránh phiên "sống mãi"
      // ở phía giao diện khi server trả dữ liệu sai cấu trúc.
      this.token = null;
      this.expiresAt = null;
      throw explainFailure('INTERNAL');
    }
    this.token = body.token;
    this.expiresAt = expiresAt;
  }

  /** Hủy phiên ở agent và xóa token khỏi bộ nhớ. */
  async disconnect(): Promise<void> {
    const token = this.token;
    this.token = null;
    this.expiresAt = null;
    if (!token) return;
    try {
      await this.request('DELETE', '/v1/session', undefined, { [TMS_CLIENT_HEADER]: TMS_CLIENT_VALUE, Authorization: `Bearer ${token}` }, HEALTH_TIMEOUT_MS);
    } catch {
      // Phiên sẽ tự hết hạn sau 15 phút; không cần báo lỗi khi ngắt.
    }
  }

  /** Gửi một lệnh đã duyệt. Lệnh gửi đi ≠ thành công: chỉ coi là xong khi agent trả ok:true. */
  async command<T extends Record<string, unknown>>(type: 'status' | 'open_vexere' | 'read_calendar' | 'diagnose', payload: Record<string, unknown> = {}): Promise<T> {
    if (!this.token) throw explainFailure('AUTH_INVALID');
    const body = await this.request('POST', '/v1/command', { type, payload: { ...payload, tenantId: this.tenantId } }, { [TMS_CLIENT_HEADER]: TMS_CLIENT_VALUE, Authorization: `Bearer ${this.token}` }, this.commandTimeoutMs);
    if (body.ok !== true) throw explainFailure('INTERNAL');
    return body as T;
  }

  private async request(method: string, path: string, json: unknown, headers: Record<string, string>, timeoutMs: number): Promise<Record<string, unknown>> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res: Response;
    let data: Record<string, unknown> = {};
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method,
        headers: json === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
        body: json === undefined ? undefined : JSON.stringify(json),
        signal: ctl.signal,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      try {
        data = (await res.json()) as Record<string, unknown>;
      } catch {
        // Giữ lỗi HTTP có cấu trúc; nhưng nếu AbortController đã hết hạn trong lúc đọc body,
        // phải báo timeout thay vì coi response rỗng là một lỗi nghiệp vụ bình thường.
        if (ctl.signal.aborted) throw new Error('request timeout');
        data = {};
      }
    } catch {
      // Bao gồm cả timeout khi chờ headers lẫn timeout khi đọc response body.
      throw NETWORK_FAILURE;
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401 || data.code === 'SESSION_EXPIRED' || data.code === 'AUTH_INVALID') {
      this.token = null;
      this.expiresAt = null;
    }
    if (!res.ok || data.ok === false) {
      throw explainFailure(typeof data.code === 'string' ? data.code : 'INTERNAL', typeof data.message === 'string' ? data.message : undefined);
    }
    return data;
  }
}

/** Ngày YYYY-MM-DD theo múi giờ máy người dùng (không dùng toISOString để tránh lệch ngày ở VN). */
export function localIsoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Kiểm tra ngày nhập có dạng YYYY-MM-DD thật sự (không chấp nhận 2026-02-31). */
export function isValidIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export interface CalendarTripRow {
  tripCode: string;
  route: string;
  departure: string;
  vehicle: string | null;
  driver: string | null;
  status: string | null;
}

export interface CalendarResult {
  date: string;
  skipped: number;
  snapshot: { tenantId: string; date: string; readAt: string; allRoutes: boolean; pagesRead: number; trips: CalendarTripRow[] };
}

/** Đối chiếu kết quả đọc với ngày đã yêu cầu. Trả lỗi nếu không khớp (không hiển thị dữ liệu sai ngày). */
export function verifyCalendarDate(result: CalendarResult, requestedDate: string): AgentFailure | null {
  if (result.date !== requestedDate || result.snapshot.date !== requestedDate) {
    return explainFailure('VEXERE_DATE_MISMATCH');
  }
  return null;
}
