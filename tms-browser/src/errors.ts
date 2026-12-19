// Mã lỗi thống nhất của TMS Browser. Mỗi lỗi có nguyên nhân dễ hiểu và hướng xử lý.
export const ERROR_CODES = {
  AUTH_INVALID: 'AUTH_INVALID',
  AUTH_REPLAY: 'AUTH_REPLAY',
  AUTH_EXPIRED_TIMESTAMP: 'AUTH_EXPIRED_TIMESTAMP',
  ORIGIN_FORBIDDEN: 'ORIGIN_FORBIDDEN',
  DEVICE_REVOKED: 'DEVICE_REVOKED',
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
  BROWSER_CRASHED: 'BROWSER_CRASHED',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const ERROR_GUIDE: Record<ErrorCode, { message: string; action: string }> = {
  AUTH_INVALID: {
    message: 'Chữ ký lệnh không hợp lệ hoặc thiết bị chưa được ghép nối.',
    action: 'Ghép nối lại TMS Browser với TMS trong màn hình cài đặt.',
  },
  AUTH_REPLAY: {
    message: 'Lệnh đã được gửi trước đó (phát lại).',
    action: 'Gửi lại lệnh mới từ TMS.',
  },
  AUTH_EXPIRED_TIMESTAMP: {
    message: 'Đồng hồ máy lệch quá 60 giây so với lệnh.',
    action: 'Bật đồng bộ thời gian Windows (Set time automatically) rồi thử lại.',
  },
  ORIGIN_FORBIDDEN: {
    message: 'Nguồn gọi không nằm trong danh sách TMS được phép.',
    action: 'Chỉ dùng TMS chính thức; kiểm tra cấu hình TMS_ALLOWED_ORIGINS.',
  },
  DEVICE_REVOKED: {
    message: 'Máy này đã bị thu hồi quyền truy cập.',
    action: 'Liên hệ chủ nhà xe để ghép nối lại nếu cần.',
  },
  BAD_REQUEST: {
    message: 'Yêu cầu không đúng định dạng.',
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
    action: 'Chụp chẩn đoán DOM (đính kèm nhật ký) và cập nhật bộ chọn trong vexereAdapter.',
  },
  VEXERE_DATE_NOT_SELECTED: {
    message: 'Không chọn được ngày yêu cầu trên VeXeRe.',
    action: 'Kiểm tra thủ công ngày trên VeXeRe; không đồng bộ khi chưa chọn đúng ngày.',
  },
  VEXERE_DATE_MISMATCH: {
    message: 'VeXeRe đang hiển thị ngày khác ngày yêu cầu. Đã dừng, không lấy dữ liệu.',
    action: 'Thử đọc lại; nếu lặp lại, kiểm tra bộ chọn ngày.',
  },
  VEXERE_DATA_NOT_LOADED: {
    message: 'Ngày đã chọn nhưng dữ liệu lịch chưa tải xong trong thời gian chờ.',
    action: 'Thử đọc lại sau ít phút.',
  },
  VEXERE_TABLE_NOT_FOUND: {
    message: 'Không tìm thấy bảng lịch trên trang VeXeRe.',
    action: 'Kiểm tra trang đang mở đúng Điều hành xe; nếu đúng, cập nhật bộ chọn bảng.',
  },
  SNAPSHOT_INCOMPLETE: {
    message: 'Dữ liệu đọc được không đầy đủ hoặc thiếu trường bắt buộc. Đã không đồng bộ.',
    action: 'Đọc lại; nếu lặp lại, kiểm tra cấu trúc bảng VeXeRe.',
  },
  SNAPSHOT_DUPLICATE: {
    message: 'Dữ liệu có chuyến trùng mã. Đã không đồng bộ.',
    action: 'Kiểm tra lịch trên VeXeRe trước khi đọc lại.',
  },
  BROWSER_CRASHED: {
    message: 'Chromium bị đóng hoặc treo.',
    action: 'TMS Browser sẽ tự khởi động lại; nếu vẫn lỗi, mở lại ứng dụng.',
  },
  INTERNAL: {
    message: 'Lỗi nội bộ của TMS Browser.',
    action: 'Xem nhật ký trong ứng dụng và báo kỹ thuật.',
  },
};

export class AgentError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, string | number | boolean | null>;

  constructor(code: ErrorCode, detail?: string, details?: Record<string, string | number | boolean | null>) {
    super(detail ?? ERROR_GUIDE[code].message);
    this.name = 'AgentError';
    this.code = code;
    this.details = details;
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
