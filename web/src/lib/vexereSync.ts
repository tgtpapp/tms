// Quy tắc "Vé xe rẻ (Vexere) là chuẩn": ghép lịch Vexere với chuyến trong TMS và tạo payload
// gửi lên hàm import_schedule. Logic thuần (không DOM, không supabase-js) nên kiểm thử được bằng Node.
//
// Vì sao tách riêng: trước đây màn "Nhập lịch Vexere / Excel" chỉ gửi xe + lái, KHÔNG gửi giờ mới và
// không gửi phạm vi tuyến, nên chuyến đã qua giờ / đã khóa sửa vẫn giữ giờ cũ, và không gỡ được
// xe / lái đang chồng giờ ở chuyến khác. Module này là nguồn duy nhất cho cả hai đường nhập lịch
// (màn Nhập lịch và tiện ích đọc tab Vexere dùng cùng quy tắc).

/** Một dòng lịch đọc được từ Vexere (hoặc Excel có cùng cột). */
export interface SyncItem {
  ngay: string;    // yyyy-mm-dd
  tuyen: string;   // tên tuyến đọc được
  gio: string;     // HH:MM theo giờ Việt Nam
  bks: string;     // biển số
  lai: string;     // tên lái xe
  cho: number;     // số chỗ (0 = không rõ)
}

/** Chuyến đang có trong TMS. */
export interface SyncTrip {
  id: string;
  route_id: string;
  direction: 'di' | 've';
  service_date: string;
  depart_at: string;        // ISO
  arrive_at: string;        // ISO
  vehicle_id: string | null;
  status: 'mo' | 'huy';
  departed_at?: string | null;      // đã xuất bến
  edit_unlocked_at?: string | null; // quản trị đã mở khóa
}

export interface SyncCrew {
  trip_id: string;
  role: 'lai_xe_1' | 'lai_xe_2' | 'phu_xe';
  staff_id: string;
  active: boolean;
}

/** Một dòng gửi lên import_schedule. */
export interface SyncRow {
  trip_id: string;
  vehicle_id: string | null;
  driver1: string | null;
  depart_at?: string;  // chỉ dùng khi có định danh chuyến ổn định được xác minh
  arrive_at?: string;
}

export interface SyncPlanRow extends SyncRow {
  label: string;
  gio: string;               // giờ Vexere
  gio_cu: string;            // giờ đang có trong TMS
  doi_gio: boolean;
  khoa: boolean;             // chuyến đã xuất bến và chưa mở khóa
}

export interface SyncPlan {
  rows: SyncPlanRow[];
  scope: string[];           // tuyến có trong lịch Vexere → cho phép gỡ xe / lái chồng giờ ở chuyến khác cùng tuyến
  khong_khop: string[];      // dòng chưa thể định danh duy nhất: bắt buộc xử lý thủ công, không tự tạo/ghép
  doi_gio: number;
}

const TZ = 'Asia/Ho_Chi_Minh';
/** "2026-12-12T16:00:00+07:00" → "16:00" theo giờ Việt Nam */
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
/** Giờ Vexere + ngày → thời điểm ISO giờ Việt Nam (không có giờ mùa hè) */
export const vnIso = (ngay: string, gio: string) => `${ngay}T${gio}:00+07:00`;

/**
 * Helper tính giờ đến nếu sau này có mã định danh chuyến ổn định và được xác minh.
 * Không được dùng để tự ghép chuyến chỉ dựa trên thời gian.
 */
export function moveTimes(trip: Pick<SyncTrip, 'depart_at' | 'arrive_at'>, ngay: string, gio: string): { depart_at: string; arrive_at: string } {
  const depart = vnIso(ngay, gio);
  const duration = Date.parse(trip.arrive_at) - Date.parse(trip.depart_at);
  return { depart_at: depart, arrive_at: new Date(Date.parse(depart) + duration).toISOString() };
}

/**
 * Ghép các dòng Vexere chưa có chuyến đúng giờ với các chuyến TMS còn lại của cùng tuyến / chiều
 * để DỜI GIỜ (Vexere đổi giờ). Chỉ ghép khi số dòng và số chuyến còn lại bằng nhau — lệch số lượng
 * thì không đoán (dòng đó để đường tạo mới / xử lý tay).
 *
 * @returns Map<chỉ số dòng trong items, chuyến sẽ được dời giờ>
 */
export function pairTimeChanges(input: {
  items: readonly SyncItem[];
  trips: readonly SyncTrip[];
  resolveRoute: (tuyen: string) => { id: string | null; dir: 'di' | 've' } | null;
  /** chuyến đã được ghép đúng giờ (không được dời nữa) */
  exactTripIds?: ReadonlySet<string>;
}): Map<number, SyncTrip> {
  // VeXeRe snapshot hiện không cung cấp khóa định danh chuyến ổn định.
  // Ghép theo thứ tự giờ hoặc theo số lượng bằng nhau vẫn có thể đổi nhầm
  // hai chuyến cùng tuyến/chiều. Fail closed: chỉ ghép khi có giờ chính xác
  // ở planScheduleSync; mọi trường hợp lệch giờ phải được xử lý thủ công.
  void input;
  return new Map<number, SyncTrip>();
}

/**
 * Tạo payload đúng quy tắc "Vexere là chuẩn" cho các chuyến đã có trong TMS:
 *   - chỉ ghép chuyến có khóa tuyến + chiều + ngày + giờ chính xác và duy nhất;
 *   - không tự ghép chuyến lệch giờ khi snapshot không có mã định danh ổn định;
 *   - cập nhật xe / lái cho chuyến đã ghép chính xác (giữ xe / lái hiện có nếu Vexere để trống),
 *   - gửi p_scope = các tuyến có trong lịch để hàm SQL gỡ xe / lái đang chồng giờ ở chuyến khác.
 */
export function planScheduleSync(input: {
  items: readonly SyncItem[];
  trips: readonly SyncTrip[];
  crew: readonly SyncCrew[];
  resolveRoute: (tuyen: string) => { id: string | null; dir: 'di' | 've' } | null;
  findVehicle: (bks: string) => string | null;
  findDriver: (lai: string) => string | null;
}): SyncPlan {
  const { items, trips, crew, resolveRoute, findVehicle, findDriver } = input;
  const lai1 = (tripId: string) => crew.find((c) => c.trip_id === tripId && c.role === 'lai_xe_1' && c.active)?.staff_id ?? null;
  const scope = new Set<string>();
  const khong_khop: string[] = [];

  // Bước 1: chỉ ghép khi khóa tuyến + chiều + ngày + giờ là duy nhất ở cả hai nguồn.
  const exact = new Map<number, SyncTrip>();
  const sourceKeyCounts = new Map<string, number>();
  for (const it of items) {
    const route = resolveRoute(it.tuyen);
    if (route?.id) {
      const key = `${route.id}|${route.dir}|${it.ngay}|${it.gio}`;
      sourceKeyCounts.set(key, (sourceKeyCounts.get(key) ?? 0) + 1);
    }
  }
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const route = resolveRoute(it.tuyen);
    if (!route?.id) { khong_khop.push(`${it.gio} ${it.tuyen}: tuyến chưa có trong app`); continue; }
    scope.add(route.id);
    const key = `${route.id}|${route.dir}|${it.ngay}|${it.gio}`;
    if ((sourceKeyCounts.get(key) ?? 0) > 1) {
      khong_khop.push(`${it.gio} ${it.tuyen}: VeXeRe có dòng trùng khóa ngày/giờ/tuyến/chiều`);
      continue;
    }
    const matches = trips.filter((x) => x.status === 'mo' && x.route_id === route.id && x.direction === route.dir
      && x.service_date === it.ngay && hhmm(x.depart_at) === it.gio);
    if (matches.length > 1) {
      khong_khop.push(`${it.gio} ${it.tuyen}: TMS có nhiều chuyến trùng khóa ngày/giờ/tuyến/chiều`);
      continue;
    }
    if (matches.length === 1) exact.set(i, matches[0]!);
  }

  // Bước 2: dòng Vexere đổi giờ → ghép chuyến cũ cùng tuyến / chiều
  const doi = pairTimeChanges({ items, trips, resolveRoute, exactTripIds: new Set([...exact.values()].map((t) => t.id)) });

  // Bước 3: tạo payload
  const rows: SyncPlanRow[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const trip = exact.get(i) ?? doi.get(i);
    const label = `${it.gio} ${it.tuyen}`;
    if (!trip) { if (!khong_khop.some((x) => x.startsWith(label))) khong_khop.push(`${label}: chưa định danh được chuyến duy nhất; không tự tạo mới hoặc ghép giờ, cần xử lý thủ công`); continue; }
    const curV = trip.vehicle_id;
    const curD = lai1(trip.id);
    const newV = findVehicle(it.bks) ?? curV;
    const newD = findDriver(it.lai) ?? curD;
    const gio_cu = hhmm(trip.depart_at);
    const doi_gio = gio_cu !== it.gio;
    const khoa = !!trip.departed_at && !trip.edit_unlocked_at;
    const row: SyncPlanRow = { trip_id: trip.id, vehicle_id: newV, driver1: newD, label, gio: it.gio, gio_cu, doi_gio, khoa };
    if (doi_gio) Object.assign(row, moveTimes(trip, it.ngay, it.gio));
    if (!doi_gio && newV === curV && newD === curD) continue;   // không có gì đổi: không ghi
    rows.push(row);
  }
  return { rows, scope: [...scope], khong_khop, doi_gio: rows.filter((r) => r.doi_gio).length };
}

/** Payload gửi RPC: chỉ các trường import_schedule hiểu (không gửi nhãn / cờ giao diện). */
export function toRpcRows(rows: readonly SyncPlanRow[]): SyncRow[] {
  return rows.map((r) => ({
    trip_id: r.trip_id,
    vehicle_id: r.vehicle_id,
    driver1: r.driver1,
    ...(r.doi_gio && r.depart_at && r.arrive_at ? { depart_at: r.depart_at, arrive_at: r.arrive_at } : {}),
  }));
}

/** Thông báo nêu rõ chuyến bị đổi giờ khi đã qua giờ / đã khóa (đổi theo Vexere nhưng phải kiểm lại sổ sách). */
export function describeTimeChanges(rows: readonly SyncPlanRow[]): string[] {
  return rows.filter((r) => r.doi_gio).map((r) => {
    const dau = `Đổi giờ ${r.label}: ${r.gio_cu} → ${r.gio}`;
    return r.khoa ? `${dau} (chuyến đã xuất bến: đổi theo Vexere, kiểm tra lại vé / lệnh đã in)` : dau;
  });
}
