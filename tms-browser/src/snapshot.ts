// Snapshot lịch VeXeRe: kiểm tra đầy đủ, chống trùng, và so khớp với lịch TMS để tạo bản xem trước.
// Đây là lớp tính toán thuần: không ghi dữ liệu. Ghi chỉ xảy ra sau khi người có quyền xác nhận (phía TMS).
import { AgentError, ERROR_CODES } from './errors.js';

export interface TripRow {
  tripCode: string; // mã chuyến ổn định trên VeXeRe (bắt buộc)
  route: string; // tuyến
  departure: string; // giờ khởi hành HH:mm
  vehicle: string | null; // biển số / số xe, null nếu VeXeRe chưa gán
  driver: string | null; // lái xe, null nếu chưa gán
  status: string | null;
}

export interface Snapshot {
  tenantId: string;
  date: string; // YYYY-MM-DD đã xác minh trên giao diện
  readAt: string; // ISO thời điểm đọc
  source: { host: string; path: string }; // không có query/cookie
  allRoutes: boolean; // đã xác minh chế độ "Tất cả tuyến"
  pagesRead: number;
  trips: TripRow[];
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateSnapshot(snap: Snapshot, expectedTenantId: string, expectedDate: string): void {
  if (snap.tenantId !== expectedTenantId) throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Snapshot không thuộc nhà xe đang yêu cầu.');
  if (snap.date !== expectedDate) throw new AgentError(ERROR_CODES.VEXERE_DATE_MISMATCH);
  if (!snap.allRoutes) throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Chưa xác minh chế độ Tất cả tuyến.');
  const seen = new Set<string>();
  for (const t of snap.trips) {
    if (!t.tripCode || !t.route || !TIME_RE.test(t.departure)) {
      throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Có dòng thiếu mã chuyến, tuyến hoặc giờ hợp lệ.');
    }
    const key = t.tripCode;
    if (seen.has(key)) throw new AgentError(ERROR_CODES.SNAPSHOT_DUPLICATE, `Trùng mã chuyến ${key}.`);
    seen.add(key);
  }
}

// Lịch TMS hiện có của đúng ngày (đã được lọc theo tenant trước khi đưa vào).
export interface TmsTrip {
  tripCode: string;
  route: string;
  departure: string;
  vehicle: string | null;
  driver: string | null;
}

export type DiffKind = 'new' | 'changed' | 'missing_on_source' | 'unchanged';

export interface DiffItem {
  kind: DiffKind;
  tripCode: string;
  route: string;
  departure: string;
  before?: Partial<TmsTrip>;
  after?: Partial<TripRow>;
}

export interface DiffSummary {
  items: DiffItem[];
  counts: { new: number; changed: number; missing_on_source: number; unchanged: number; total: number };
}

// Đối chiếu: chuyến mới, chuyến đổi xe/lái/giờ, chuyến TMS có mà VeXeRe không còn.
// Chuyến không còn trên nguồn chỉ được ĐÁNH DẤU để người duyệt quyết định; không tự hủy.
export function diffAgainstTms(snap: Snapshot, tms: TmsTrip[]): DiffSummary {
  const tmsByCode = new Map(tms.map((t) => [t.tripCode, t]));
  const items: DiffItem[] = [];
  const sourceCodes = new Set<string>();

  for (const s of snap.trips) {
    sourceCodes.add(s.tripCode);
    const t = tmsByCode.get(s.tripCode);
    if (!t) {
      items.push({ kind: 'new', tripCode: s.tripCode, route: s.route, departure: s.departure, after: s });
      continue;
    }
    const changedFields = (t.vehicle ?? null) !== (s.vehicle ?? null)
      || (t.driver ?? null) !== (s.driver ?? null)
      || t.departure !== s.departure
      || t.route !== s.route;
    items.push({
      kind: changedFields ? 'changed' : 'unchanged',
      tripCode: s.tripCode,
      route: s.route,
      departure: s.departure,
      before: { vehicle: t.vehicle, driver: t.driver, departure: t.departure, route: t.route },
      after: s,
    });
  }
  for (const t of tms) {
    if (!sourceCodes.has(t.tripCode)) {
      items.push({ kind: 'missing_on_source', tripCode: t.tripCode, route: t.route, departure: t.departure, before: t });
    }
  }
  const counts = { new: 0, changed: 0, missing_on_source: 0, unchanged: 0, total: items.length };
  for (const it of items) counts[it.kind] += 1;
  return { items, counts };
}
