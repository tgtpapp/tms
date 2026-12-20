// Mã lỗi thống nhất của TMS Browser. Mỗi lỗi có nguyên nhân dễ hiểu và hướng xử lý.
export const ERROR_CODES = {
  AUTH_INVALID: 'AUTH_INVALID',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  ORIGIN_FORBIDDEN: 'ORIGIN_FORBIDDEN',
  CONSENT_DENIED: 'CONSENT_DENIED',
  CONSENT_BUSY: 'CONSENT_BUSY',
  CONSENT_RATE_LIMITED: 'CONSENT_RATE_LIMITED',
  TENANT_MISMATCH: 'TENANT_MISMATCH',
  BAD_REQUEST: 'BAD_REQUEST',
  BAD_DATE: 'BAD_DATE',
  BROWSER_NOT_READY: 'BROWSER_NOT_READY',
  VEXERE_NOT_OPEN: 'VEXERE_NOT_OPEN',
  VEXERE_SESSION_EXPIRED: 'VEXERE_SESSION_EXPIRED',
  VEXERE_DATE_PICKER_NOT_FOUND: 'VEXERE_DATE_PICKER_NOT_FOUND',
  VEXERE_DATE_NOT_SELECTED: 'VEXERE_DATE_NOT_SELECTED',
  VEXERE_DATE_MISMATCH: 'VEXERE_DATE_MISMATCH',
  VEXERE_DATA_NOT_LOADED: 'VEXERE_DATA_NOT_LOADED',
  VEXERE_TABLE_NOT_FOUND: 'VEXERE_TABLE_NOT_FOUND',
  SNAPSHOT_INCOMPLETE: 'SNAPSHOT_INCOMPLETE',
  SNAPSHOT_DUPLICATE: 'SNAPSHOT_DUPLICATE',
  PORT_IN_USE: 'PORT_IN_USE',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const ERROR_GUIDE: Record<ErrorCode, { message: string; action: string }> = {
  AUTH_INVALID: {
    message: 'Phiên kết nối không hợp lệ hoặc đã bị thay thế.',
    action: 'Tải lại trang TMS để kết nối lại với TMS Browser.',
  },
  SESSION_EXPIRED: {
    message: 'Phiên kết nối đã hết hạn (sau 15 phút).',
    action: 'Tải lại trang TMS; TMS Browser sẽ hỏi chấp thuận lại.',
  },
  ORIGIN_FORBIDDEN: {
    message: 'Trang gọi không nằm trong danh sách TMS được phép.',
    action: 'Chỉ dùng TMS chính thức ở địa chỉ đã cấu hình.',
  },
  CONSENT_DENIED: {
    message: 'Người dùng trên máy văn phòng đã từ chối, hoặc không phản hồi trong 60 giây.',
    action: 'Bấm kết nối lại và chọn Cho phép trên TMS Browser.',
  },
  CONSENT_BUSY: {
    message: 'TMS Browser đang chờ người dùng trả lời một yêu cầu khác.',
    action: 'Trả lời hộp thoại đang hiện trên máy văn phòng rồi thử lại.',
  },
  CONSENT_RATE_LIMITED: {
    message: 'Quá nhiều yêu cầu kết nối trong một phút.',
    action: 'Đợi một phút rồi thử lại.',
  },
  TENANT_MISMATCH: {
    message: 'TMS Browser này được cấu hình cho nhà xe khác.',
    action: 'Kiểm tra cấu hình nhà xe trong TMS Browser.',
  },
  BAD_REQUEST: {
    message: 'Yêu cầu không đúng định dạng hoặc lệnh không được hỗ trợ.',
    action: 'Kiểm tra lại nội dung lệnh.',
  },
  BAD_DATE: {
    message: 'Ngày yêu cầu không hợp lệ (cần dạng YYYY-MM-DD).',
    action: 'Chọn lại ngày trong TMS.',
  },
  BROWSER_NOT_READY: {
    message: 'Trình duyệt TMS chưa sẵn sàng.',
    action: 'Đợi vài giây hoặc khởi động lại TMS Browser.',
  },
  VEXERE_NOT_OPEN: {
    message: 'Chưa mở trang Điều hành xe VeXeRe.',
    action: 'Bấm "Mở VeXeRe" trong TMS Browser rồi đăng nhập.',
  },
  VEXERE_SESSION_EXPIRED: {
    message: 'Phiên đăng nhập VeXeRe đã hết hạn.',
    action: 'Đăng nhập lại VeXeRe trong cửa sổ TMS Browser (người dùng thao tác trực tiếp).',
  },
  VEXERE_DATE_PICKER_NOT_FOUND: {
    message: 'Không tìm thấy bộ chọn ngày trên trang VeXeRe. Giao diện có thể đã thay đổi.',
    action: 'Xuất nhật ký chẩn đoán và gửi cho kỹ thuật.',
  },
  VEXERE_DATE_NOT_SELECTED: {
    message: 'Không chọn được ngày yêu cầu trên VeXeRe.',
    action: 'Kiểm tra thủ công ngày trên VeXeRe; không đồng bộ khi chưa chọn đúng ngày.',
  },
  VEXERE_DATE_MISMATCH: {
    message: 'VeXeRe đang hiển thị ngày khác ngày yêu cầu. Đã dừng, không lấy dữ liệu.',
    action: 'Thử đọc lại; nếu lặp lại, xuất nhật ký chẩn đoán.',
  },
  VEXERE_DATA_NOT_LOADED: {
    message: 'Ngày đã chọn nhưng dữ liệu lịch chưa tải xong trong thời gian chờ.',
    action: 'Thử đọc lại sau ít phút.',
  },
  VEXERE_TABLE_NOT_FOUND: {
    message: 'Không tìm thấy bảng lịch trên trang VeXeRe.',
    action: 'Kiểm tra trang đang mở đúng Điều hành xe; nếu đúng, xuất nhật ký chẩn đoán.',
  },
  SNAPSHOT_INCOMPLETE: {
    message: 'Dữ liệu lịch chưa đầy đủ: có thể thiếu bộ lọc Tất cả tuyến, còn trang chưa đọc hoặc thiếu cột bắt buộc. Đã dừng, không đồng bộ.',
    action: 'Không sử dụng kết quả này. Kiểm tra bộ lọc và phân trang; nếu vẫn lỗi, xuất nhật ký chẩn đoán để kỹ thuật kiểm tra.',
  },
  SNAPSHOT_DUPLICATE: {
    message: 'Dữ liệu có chuyến trùng mã. Đã không đồng bộ.',
    action: 'Kiểm tra lịch trên VeXeRe trước khi đọc lại.',
  },
  PORT_IN_USE: {
    message: 'Cổng 47821 đang được chương trình khác dùng.',
    action: 'Đóng chương trình đang dùng cổng hoặc đổi cổng trong cấu hình TMS Browser.',
  },
  INTERNAL: {
    message: 'Lỗi nội bộ của TMS Browser.',
    action: 'Xuất nhật ký chẩn đoán và gửi cho kỹ thuật.',
  },
};

export class AgentError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, detail?: string) {
    super(detail ?? ERROR_GUIDE[code].message);
    this.name = 'AgentError';
    this.code = code;
  }
}

export function toPublicError(err: unknown): { code: ErrorCode; message: string; action: string } {
  if (err instanceof AgentError) {
    const guide = ERROR_GUIDE[err.code];
    return { code: err.code, message: err.message || guide.message, action: guide.action };
  }
  const guide = ERROR_GUIDE.INTERNAL;
  return { code: 'INTERNAL', message: guide.message, action: guide.action };
}
