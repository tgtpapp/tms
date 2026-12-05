// Nhập chuyến mới từ bảng lịch Vexere đọc được trên tab (dùng chung cho chat trên web và tiện ích trên máy văn phòng).
// Chỉ THÊM chuyến mới. Chuyến đã có (khớp tuyến, giờ) mà còn TRỐNG xe hoặc lái thì điền xe / lái đọc được;
// xe / lái đã có mà khác thì chỉ báo lại. Không đổi giá trị đã có, không xóa, chuyến đã hủy chỉ báo lại.
// Không tạo tuyến / xe / lái mới: dòng không khớp thì báo để nhập tay. Ghi dữ liệu qua đúng các hàm đã có: add_extra_trip, import_schedule.
// File này không dùng DOM hay supabase-js nên tiện ích đóng gói lại được: npm run build:ext (xem extension/vexere-tab-reader/README.md).

import { parseVexere, plateKey, norm, routeKey } from './scheduleImport';
import { dirName, type Dir } from './routes';

/** Adapter dữ liệu: web dùng supabase-js, tiện ích dùng REST với token đăng nhập. */
export interface TabImportDb {
  select<T>(table: string, cols: string, eq: Record<string, string | number | boolean>): Promise<T[]>;
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
}

/** Lý do ghi khi hủy tự động chuyến không có trong lịch Vexere (để nhận diện và ẩn khỏi Điều hành) */
export const HUY_TU_VEXERE = 'Không có trong lịch Vexere (tự hủy khi đọc lịch: không có xe, lái, chưa bán vé)';
/** Chuyến đã hủy tự động theo lịch Vexere: Điều hành không hiện */
export const isHuyTuVexere = (t: { status: string; cancel_reason?: string | null }) =>
  t.status === 'huy' && (t.cancel_reason ?? '').startsWith('Không có trong lịch Vexere');

export interface TabImportResult {
  ngay: string;
  moi: number;          // chuyến mới đã tạo
  da_co: number;        // chuyến đã có, khớp: bỏ qua
  bo_sung: number;      // chuyến đã có nhưng chưa xếp xe / lái: đã điền xe / lái đọc được
  can_sua: string[];    // chuyến đã có nhưng xe / lái khác app, hoặc đã hủy: chỉ báo
  khong_khop: string[]; // dòng không khớp tuyến trong app: nhập tay
  loi: string[];        // lỗi khi tạo chuyến / xếp xe
  huy: string[];        // chuyến không có trong lịch Vexere, không xe, không lái, chưa bán vé: đã hủy
  giu_ve: string[];     // chuyến không có trong lịch Vexere, không xe, không lái nhưng đã có vé: giữ nguyên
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
  const out: TabImportResult = { ngay, moi: 0, da_co: 0, bo_sung: 0, can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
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
  const seenRoutes = new Set<string>();   // tuyến có trong lịch Vexere vừa đọc
  const matched = new Set<string>();      // chuyến đã khớp với một dòng Vexere
  // Chuyến đã có, còn trống xe hoặc lái: điền thêm. Giá trị đã có được truyền lại nguyên vẹn (import_schedule xóa rồi ghi lại cả lô)
  const fill: { trip_id: string; vehicle_id: string | null; driver1: string | null; label: string }[] = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    seenRoutes.add(route.id);
    const hit = trips.find((t) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
    if (hit) matched.add(hit.id);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (hit) {
      if (hit.status !== 'mo') { out.can_sua.push(`${label} (chuyến đã hủy)`); continue; }
      const curDrv = crew.find((c) => c.trip_id === hit.id)?.staff_id ?? null;
      const khacXe = !!v && !!hit.vehicle_id && hit.vehicle_id !== v.id;
      const khacLai = !!e && !!curDrv && curDrv !== e.id;
      if (khacXe || khacLai) { out.can_sua.push(`${label} (${[khacXe && 'khác xe', khacLai && 'khác lái xe'].filter(Boolean).join(', ')})`); continue; }
      const themXe = !hit.vehicle_id && !!v;
      const themLai = !curDrv && !!e;
      if (!themXe && !themLai) { out.da_co++; continue; }
      fill.push({ trip_id: hit.id, vehicle_id: hit.vehicle_id ?? (themXe ? v!.id : null), driver1: curDrv ?? (themLai ? e!.id : null), label });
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

  // Xếp xe / lái cho chuyến vừa tạo và chuyến đã có còn trống (chỉ khi khớp đúng xe hoặc lái trong app)
  const assign = [...plan, ...fill].filter((p) => p.vehicle_id || p.driver1);
  if (assign.length) {
    try {
      const res = await db.rpc<{ trip_id: string; ok: boolean; error?: string }[]>('import_schedule', {
        p_rows: assign.map(({ trip_id, vehicle_id, driver1 }) => ({ trip_id, vehicle_id, driver1 })),
        p_src: 'Tab Vexere',
      });
      for (const x of res) {
        const p = assign.find((a) => a.trip_id === x.trip_id);
        if (!x.ok) out.loi.push(`${p?.label ?? 'chuyến'}: ${x.error ?? 'lỗi'}`);
        else if (fill.some((f) => f.trip_id === x.trip_id)) out.bo_sung++;
      }
    } catch (err) {
      out.loi.push(`Xếp xe / lái: ${msg(err)}`);
    }
  }
  // Hủy chuyến không có trong lịch Vexere: chỉ các tuyến có trong lịch vừa đọc; chuyến không xe, không lái (lái xe 1), chưa có vé giữ/đặt/đã thanh toán
  const huyDuoc = trips.filter((t) => t.status === 'mo' && seenRoutes.has(t.route_id) && !matched.has(t.id)
    && !t.vehicle_id && !crew.some((c) => c.trip_id === t.id));
  for (const t of huyDuoc) {
    const r = routes.find((x) => x.id === t.route_id);
    const label = `${hhmm(t.depart_at)} ${dirName(r, t.direction)}`;
    try {
      const ve = await db.select<{ status: string }>('seat_inventory', 'status', { trip_id: t.id });
      if (ve.some((x) => ['giu', 'dat', 'da_tt'].includes(x.status))) { out.giu_ve.push(label); continue; }
      await db.rpc('cancel_trip', { p_trip_id: t.id, p_reason: HUY_TU_VEXERE });
      out.huy.push(label);
    } catch (err) {
      out.loi.push(`Hủy ${label}: ${msg(err)}`);
    }
  }
  return out;
}

/** Tóm tắt một dòng để báo trong khung chat / thông báo trên điện thoại */
export function summarizeImport(r: TabImportResult): string {
  const d = r.ngay.split('-');
  const parts = [`Lịch ngày ${d[2]}/${d[1]}/${d[0]}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có`];
  if (r.bo_sung) parts.push(`điền xe / lái cho ${r.bo_sung} chuyến chưa xếp`);
  if (r.huy.length) parts.push(`hủy ${r.huy.length} chuyến không có trong Vexere (không xe, lái, chưa bán vé): ${r.huy.slice(0, 5).join('; ')}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuyến không có trong Vexere nhưng đã có vé, giữ nguyên: ${r.giu_ve.slice(0, 5).join('; ')}`);
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuyến cần sửa tay (chưa thay đổi): ${r.can_sua.slice(0, 5).join('; ')}`);
  if (r.khong_khop.length) parts.push(`${r.khong_khop.length} dòng không khớp tuyến trong app: ${r.khong_khop.slice(0, 5).join('; ')}`);
  if (r.loi.length) parts.push(`${r.loi.length} lỗi: ${r.loi.slice(0, 3).join('; ')}`);
  return parts.join('. ') + '.';
}
