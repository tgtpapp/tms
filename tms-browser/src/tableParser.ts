// Chuyển bảng lịch (tiêu đề + các dòng văn bản ô) thành TripRow. Thuần, không phụ thuộc trình duyệt.
// Ánh xạ cột theo từ khóa tiếng Việt, không theo vị trí cố định. Thiếu cột bắt buộc → lỗi, không đoán.
import { AgentError, ERROR_CODES } from './errors.js';
import type { TripRow } from './snapshot.js';

const COLUMN_KEYS: Record<keyof Omit<TripRow, 'status'> | 'status', RegExp> = {
  tripCode: /mã\s*chuyến|ma\s*chuyen|mã\s*cuốc|trip\s*(id|code)/i,
  route: /tuyến|tuyen|route/i,
  departure: /giờ\s*(chạy|xuất|khởi|đi)|gio\s*chay|departure|khởi hành/i,
  vehicle: /biển\s*số|bien\s*so|số\s*xe|so\s*xe|plate|vehicle\s*(number|no|id)/i,
  driver: /lái\s*xe|lai\s*xe|tài\s*xế|driver/i,
  status: /trạng\s*thái|trang\s*thai|status/i,
};

const REQUIRED: (keyof typeof COLUMN_KEYS)[] = ['tripCode', 'route', 'departure'];

export interface ColumnMap {
  [key: string]: number | undefined;
}

export function mapColumns(headers: string[]): ColumnMap {
  const map: ColumnMap = {};
  for (const key of Object.keys(COLUMN_KEYS) as (keyof typeof COLUMN_KEYS)[]) {
    let idx = headers.findIndex((h) => COLUMN_KEYS[key].test(h));
    // "xe" đứng riêng là cột xe hợp lệ; không dùng từ khóa rộng trong "lái xe"/"loại xe"
    // vì có thể lấy nhầm tên tài xế hoặc loại phương tiện thay cho biển số.
    if (key === 'vehicle' && idx < 0) {
      idx = headers.findIndex((h) => h.trim().toLocaleLowerCase('vi') === 'xe');
    }
    if (idx >= 0) map[key] = idx;
  }
  const missing = REQUIRED.filter((k) => map[k] === undefined);
  if (missing.length > 0) {
    throw new AgentError(
      ERROR_CODES.SNAPSHOT_INCOMPLETE,
      `Thiếu cột bắt buộc trên bảng VeXeRe: ${missing.join(', ')}.`,
    );
  }
  return map;
}

function clean(v: string | undefined): string {
  return (v ?? '').replace(/\s+/g, ' ').trim();
}

// Dòng trống hoặc dòng tổng kết ("Tổng", "Không có dữ liệu") bị bỏ qua và được đếm.
export function parseRows(headers: string[], rows: string[][]): { trips: TripRow[]; skipped: number } {
  const map = mapColumns(headers);
  const trips: TripRow[] = [];
  let skipped = 0;
  for (const cells of rows) {
    const code = clean(cells[map.tripCode!]);
    const route = clean(cells[map.route!]);
    const departure = clean(cells[map.departure!]).slice(0, 5);
    if (!code && !route && !departure) {
      skipped += 1;
      continue;
    }
    if (/^tổng|không có dữ liệu/i.test(code || route)) {
      skipped += 1;
      continue;
    }
    trips.push({
      tripCode: code,
      route,
      departure,
      vehicle: map.vehicle !== undefined ? clean(cells[map.vehicle]) || null : null,
      driver: map.driver !== undefined ? clean(cells[map.driver]) || null : null,
      status: map.status !== undefined ? clean(cells[map.status]) || null : null,
    });
  }
  return { trips, skipped };
}
