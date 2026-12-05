// Nhập chuyến mới từ bảng lịch Vexere đọc được trên tab (dùng chung cho chat trên web và tiện ích trên máy văn phòng).
// Chỉ THÊM chuyến mới. Chuyến đã có (khớp tuyến, giờ, xe, lái) thì bỏ qua; chuyến khác xe / lái, đã hủy thì chỉ báo lại, không sửa, không xóa.
// Không tạo tuyến / xe / lái mới: dòng không khớp thì báo để nhập tay. Ghi dữ liệu qua đúng các hàm đã có: add_extra_trip, import_schedule.
// File này không dùng DOM hay supabase-js nên tiện ích đóng gói lại được: npm run build:ext (xem extension/vexere-tab-reader/README.md).

import { parseVexere, plateKey, norm, routeKey } from './scheduleImport';
import { dirName, type Dir } from './routes';

/** Adapter dữ liệu: web dùng supabase-js, tiện ích dùng REST với token đăng nhập. */
export interface TabImportDb {
  select<T>(table: string, cols: string, eq: Record<string, string | number | boolean>): Promise<T[]>;
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
}

export interface TabImportResult {
  ngay: string;
  moi: number;          // chuyến mới đã tạo
  da_co: number;        // chuyến đã có, khớp: bỏ qua
  can_sua: string[];    // chuyến đã có nhưng khác xe / lái / đã hủy: chỉ báo
  khong_khop: string[]; // dòng không khớp tuyến trong app: nhập tay
  loi: string[];        // lỗi khi tạo chuyến / xếp xe
}

interface Route { id: string; name: string; name_ve: string | null }
interface Trip { id: string; route_id: string; direction: Dir; depart_at: string; vehicle_id: string | null; status: string }
interface Veh { id: string; plate: string }
interface Staff { id: string; full_name: string; position: string }
interface Crew { trip_id: string; staff_id: string }

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd */
export const todayVn = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

export async function importNewTrips(text: string, db: TabImportDb, today: string): Promise<TabImportResult> {
  const P = parseVexere(text);
  if (!P.items.length) {
    // Tạm thời (chẩn đoán): kèm đoạn đầu chữ đã đọc để biết tiện ích thấy gì trên trang
    const mau = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    throw new Error(`Không nhận ra lịch Vexere trong nội dung đọc được. Mở đúng trang Điều hành xe rồi thử lại. [Đã đọc: ${mau || 'trống'}]`);
  }
  const ngay = P.ngay || today;
  const out: TabImportResult = { ngay, moi: 0, da_co: 0, can_sua: [], khong_khop: [], loi: [] };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);
  if (!items.length) return out;

  const [routes, trips, vehicles, staff, crew] = await Promise.all([
    db.select<Route>('routes', 'id, name, name_ve', { is_active: true }),
    db.select<Trip>('trips', 'id, route_id, direction, depart_at, vehicle_id, status', { service_date: ngay }),
    db.select<Veh>('vehicles', 'id, plate', { is_active: true }),
    db.select<Staff>('staff_members', 'id, full_name, position', { is_active: true }),
    db.select<Crew>('trip_crew', 'trip_id, staff_id', { role: 'lai_xe_1', active: true }),
  ]);
  const opts = routes.flatMap((r) => (['di', 've'] as Dir[]).map((d) => ({ id: r.id, dir: d, k: routeKey(dirName(r, d)) })));
  const findRoute = (t: string) => opts.find((o) => o.k === routeKey(t)) ?? null;
  const findVeh = (bks: string) => (bks ? vehicles.find((v) => plateKey(v.plate) === plateKey(bks)) ?? null : null);
  const findEmp = (n: string) => {
    if (!n) return null;
    const c = staff.filter((s) => norm(s.full_name) === norm(n));
    const drivers = c.filter((s) => s.position === 'lai_xe');
    return drivers.length === 1 ? drivers[0]! : c.length === 1 ? c[0]! : null;
  };

  const plan: { trip_id: string; vehicle_id: string | null; driver1: string | null; label: string }[] = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    const hit = trips.find((t) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (hit) {
      if (hit.status !== 'mo') { out.can_sua.push(`${label} (chuyến đã hủy)`); continue; }
      const sameVeh = !v || hit.vehicle_id === v.id;
      const sameDrv = !e || crew.find((c) => c.trip_id === hit.id)?.staff_id === e.id;
      if (sameVeh && sameDrv) out.da_co++;
      else out.can_sua.push(`${label} (${[!sameVeh && 'khác xe', !sameDrv && 'khác lái xe'].filter(Boolean).join(', ')})`);
      continue;
    }
    try {
      const tripId = await db.rpc<string>('add_extra_trip', { p_route_id: route.id, p_direction: route.dir, p_date: ngay, p_time: it.gio, p_note: null });
      out.moi++;
      plan.push({ trip_id: tripId, vehicle_id: v?.id ?? null, driver1: e?.id ?? null, label });
    } catch (err) {
      out.loi.push(`${label}: ${msg(err)}`);
    }
  }

  // Xếp xe / lái cho chuyến vừa tạo (chỉ khi khớp đúng xe hoặc lái trong app)
  const assign = plan.filter((p) => p.vehicle_id || p.driver1);
  if (assign.length) {
    try {
      const res = await db.rpc<{ trip_id: string; ok: boolean; error?: string }[]>('import_schedule', {
        p_rows: assign.map(({ trip_id, vehicle_id, driver1 }) => ({ trip_id, vehicle_id, driver1 })),
        p_src: 'Tab Vexere',
      });
      for (const x of res) {
        if (!x.ok) out.loi.push(`${assign.find((p) => p.trip_id === x.trip_id)?.label ?? 'chuyến'}: ${x.error ?? 'lỗi'}`);
      }
    } catch (err) {
      out.loi.push(`Xếp xe / lái: ${msg(err)}`);
    }
  }
  return out;
}

/** Tóm tắt một dòng để báo trong khung chat / thông báo trên điện thoại */
export function summarizeImport(r: TabImportResult): string {
  const d = r.ngay.split('-');
  const parts = [`Lịch ngày ${d[2]}/${d[1]}/${d[0]}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có`];
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuyến cần sửa tay (chưa thay đổi): ${r.can_sua.slice(0, 5).join('; ')}`);
  if (r.khong_khop.length) parts.push(`${r.khong_khop.length} dòng không khớp tuyến trong app: ${r.khong_khop.slice(0, 5).join('; ')}`);
  if (r.loi.length) parts.push(`${r.loi.length} lỗi: ${r.loi.slice(0, 3).join('; ')}`);
  return parts.join('. ') + '.';
}
