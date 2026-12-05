// Đồng bộ lịch từ bảng Vexere đọc được trên tab (dùng chung cho chat trên web và tiện ích trên máy văn phòng).
// Lịch Vexere là chuẩn cho các chuyến KHÔNG có vé:
//  - chuyến mới trên Vexere: thêm; nếu chuyến đã hủy tự động khớp lại thì mở lại;
//  - chuyến đang mở khớp Vexere: cập nhật xe / lái theo Vexere (giữ xe / lái hiện có nếu Vexere để trống hoặc không có trong app);
//  - chuyến trong tuyến đã đọc mà Vexere không còn (đổi giờ, bị hủy): hủy;
//  - chuyến đã có vé giữ / đặt / đã thanh toán: không đổi, chỉ báo lại.
// Không tạo tuyến / xe / lái mới. Ghi dữ liệu qua đúng các hàm đã có: add_extra_trip, reopen_trip, cancel_trip, import_schedule.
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
/** Lý do của bản tiện ích cũ (trước khi đổi chữ): vẫn nhận diện để ẩn các chuyến đã hủy tự động từ trước */
export const HUY_TU_VEXERE_CU = 'Không có tài xế trên lịch Vexere';
/** Chuyến đã hủy tự động theo lịch Vexere (kể cả lý do của bản cũ): Điều hành không hiện */
export const isHuyTuVexere = (t: { status: string; cancel_reason?: string | null }) => {
  const lyDo = t.cancel_reason ?? '';
  return t.status === 'huy' && (lyDo.startsWith('Không có trong lịch Vexere') || lyDo.startsWith(HUY_TU_VEXERE_CU));
};

export interface TabImportResult {
  ngay: string;
  khong_huy?: boolean;  // đọc ngày khác hôm nay: không tự hủy chuyến nào
  moi: number;          // chuyến mới đã tạo
  mo_lai: number;       // chuyến đã hủy tự động nhưng Vexere lại có: đã mở lại
  da_co: number;        // chuyến đã có, khớp hoàn toàn: bỏ qua
  bo_sung: number;      // chuyến đã có, còn trống xe / lái: đã điền theo Vexere
  cap_nhat: number;     // chuyến đã có, xe / lái khác Vexere: đã cập nhật theo Vexere (chưa có vé)
  can_sua: string[];    // chuyến đã có vé mà Vexere khác, hoặc đã hủy có vé: chỉ báo, không đổi
  khong_khop: string[]; // dòng không khớp tuyến / xe / lái trong app: nhập tay
  loi: string[];        // lỗi khi ghi dữ liệu
  huy: string[];        // chuyến không còn trên Vexere, chưa có vé: đã hủy
  giu_ve: string[];     // chuyến không còn trên Vexere nhưng đã có vé: giữ nguyên
}

interface Route { id: string; name: string; name_ve: string | null }
interface Trip { id: string; route_id: string; direction: Dir; depart_at: string; vehicle_id: string | null; status: string; departed_at?: string | null }
interface Veh { id: string; plate: string }
interface Staff { id: string; full_name: string; position: string }
interface Crew { trip_id: string; staff_id: string }
interface Opt { id: string; dir: Dir; k: string }
interface PlanRow { trip_id: string; vehicle_id: string | null; driver1: string | null; label: string; kind: 'hit' | 'mo_lai' | 'them'; overwrite: boolean }

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd */
export const todayVn = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

/**
 * today: ngày cần ghi khi dòng Vexere không có ngày (ngày đang đọc).
 * huyChuyenCon: mặc định true (Vexere là chuẩn cho mọi ngày). Chuyến đã xuất bến không bị đổi hay hủy.
 */
export async function importNewTrips(text: string, db: TabImportDb, today: string, tuyChon: { huyChuyenCon?: boolean } = {}): Promise<TabImportResult> {
  const huyChuyenCon = tuyChon.huyChuyenCon ?? true;
  const P = parseVexere(text);
  if (!P.items.length) {
    // Tạm thời (chẩn đoán): kèm đoạn đầu chữ đã đọc để biết tiện ích thấy gì trên trang
    const mau = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    throw new Error(`Không nhận ra lịch Vexere trong nội dung đọc được. Mở đúng trang Điều hành xe rồi thử lại. [Đã đọc: ${mau || 'trống'}]`);
  }
  const ngay = P.ngay || today;
  const out: TabImportResult = { ngay, khong_huy: !huyChuyenCon, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);
  if (!items.length) return out;

  const [routes, trips, vehicles, staff, crew] = await Promise.all([
    db.select<Route>('routes', 'id, name, name_ve', { is_active: true }),
    db.select<Trip>('trips', 'id, route_id, direction, depart_at, vehicle_id, status, departed_at', { service_date: ngay }),
    db.select<Veh>('vehicles', 'id, plate', { is_active: true }),
    db.select<Staff>('staff_members', 'id, full_name, position', { is_active: true }),
    db.select<Crew>('trip_crew', 'trip_id, staff_id', { role: 'lai_xe_1', active: true }),
  ]);
  const opts: Opt[] = routes.flatMap((r) => (['di', 've'] as Dir[]).map((d) => ({ id: r.id, dir: d, k: routeKey(dirName(r, d)) })));
  const findRoute = (t: string) => opts.find((o) => o.k === routeKey(t)) ?? null;
  const findVeh = (bks: string) => (bks ? vehicles.find((v) => plateKey(v.plate) === plateKey(bks)) ?? null : null);
  const findEmp = (n: string) => {
    if (!n) return null;
    const c = staff.filter((s) => norm(s.full_name) === norm(n));
    const drivers = c.filter((s) => s.position === 'lai_xe');
    return drivers.length === 1 ? drivers[0]! : c.length === 1 ? c[0]! : null;
  };
  const lai1 = (tripId: string) => crew.find((c) => c.trip_id === tripId)?.staff_id ?? null;
  const routeName = (routeId: string, d: Dir) => dirName(routes.find((x) => x.id === routeId), d);

  // Chuyến có vé giữ / đặt / đã thanh toán: không đổi, không hủy
  const coVeCache = new Map<string, boolean>();
  const coVe = async (tripId: string) => {
    if (!coVeCache.has(tripId)) {
      const ve = await db.select<{ status: string }>('seat_inventory', 'status', { trip_id: tripId });
      coVeCache.set(tripId, ve.some((x) => ['giu', 'dat', 'da_tt'].includes(x.status)));
    }
    return coVeCache.get(tripId)!;
  };

  // Bước 1: đối chiếu từng dòng Vexere với app (chưa ghi gì)
  const seenRoutes = new Set<string>();  // tuyến có trong lịch Vexere vừa đọc
  const matched = new Set<string>();     // chuyến đang mở đã khớp với một dòng Vexere
  const hits: { trip: Trip; veh: string | null; drv: string | null; label: string }[] = [];
  const reopens: { trip: Trip; veh: string | null; drv: string | null; label: string }[] = [];
  const adds: { route: Opt; time: string; veh: string | null; drv: string | null; label: string }[] = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    seenRoutes.add(route.id);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) out.khong_khop.push(`${label}: xe ${it.bks} chưa có trong app, giữ xe hiện có`);
    if (it.lai && !e) out.khong_khop.push(`${label}: lái ${it.lai} chưa có trong app hoặc trùng tên, giữ lái hiện có`);
    const cung = (t: Trip) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio;
    const mo = trips.find((t) => cung(t) && t.status === 'mo');
    if (mo) { matched.add(mo.id); hits.push({ trip: mo, veh: v?.id ?? null, drv: e?.id ?? null, label }); continue; }
    const huy = trips.find((t) => cung(t) && t.status === 'huy');
    if (huy) { reopens.push({ trip: huy, veh: v?.id ?? null, drv: e?.id ?? null, label }); continue; }
    adds.push({ route, time: it.gio, veh: v?.id ?? null, drv: e?.id ?? null, label });
  }

  // Bước 2: hủy chuyến không còn trên Vexere (trước, để giải phóng xe và lái)
  const khongCon = huyChuyenCon ? trips.filter((t) => t.status === 'mo' && seenRoutes.has(t.route_id) && !matched.has(t.id)) : [];
  for (const t of khongCon) {
    const label = `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`;
    if (t.departed_at) { out.can_sua.push(`${label} (đã xuất bến: khóa, không hủy)`); continue; }
    try {
      if (await coVe(t.id)) { out.giu_ve.push(label); continue; }
      await db.rpc('cancel_trip', { p_trip_id: t.id, p_reason: HUY_TU_VEXERE });
      out.huy.push(label);
    } catch (err) {
      out.loi.push(`Hủy ${label}: ${msg(err)}`);
    }
  }

  const plan: PlanRow[] = [];

  // Bước 3: chuyến đang mở khớp Vexere: cập nhật xe / lái theo Vexere (giữ giá trị hiện có nếu Vexere để trống / không có trong app)
  for (const h of hits) {
    // Đã xuất bến: khóa, không đổi xe / lái theo Vexere nữa
    if (h.trip.departed_at) { out.can_sua.push(`${h.label} (đã xuất bến: khóa, không đổi)`); continue; }
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh ?? curV;
    const newD = h.drv ?? curD;
    if (newV === curV && newD === curD) { out.da_co++; continue; }
    if (await coVe(h.trip.id)) { out.can_sua.push(`${h.label} (đã có vé: giữ xe / lái hiện có, Vexere khác)`); continue; }
    const overwrite = (!!curV && newV !== curV) || (!!curD && newD !== curD);
    plan.push({ trip_id: h.trip.id, vehicle_id: newV, driver1: newD, label: h.label, kind: 'hit', overwrite });
  }

  // Bước 4: chuyến đã hủy tự động mà Vexere lại có: mở lại (không có vé mới được mở lại)
  for (const r of reopens) {
    try {
      if (await coVe(r.trip.id)) { out.can_sua.push(`${r.label} (đã hủy và có vé: không mở lại)`); continue; }
      await db.rpc('reopen_trip', { p_trip_id: r.trip.id });
      out.mo_lai++;
      if (r.veh || r.drv) plan.push({ trip_id: r.trip.id, vehicle_id: r.veh, driver1: r.drv, label: r.label, kind: 'mo_lai', overwrite: false });
    } catch (err) {
      out.loi.push(`Mở lại ${r.label}: ${msg(err)}`);
    }
  }

  // Bước 5: chuyến mới trên Vexere
  for (const a of adds) {
    try {
      const tripId = await db.rpc<string>('add_extra_trip', { p_route_id: a.route.id, p_direction: a.route.dir, p_date: ngay, p_time: a.time, p_note: null });
      out.moi++;
      if (a.veh || a.drv) plan.push({ trip_id: tripId, vehicle_id: a.veh, driver1: a.drv, label: a.label, kind: 'them', overwrite: false });
    } catch (err) {
      out.loi.push(`${a.label}: ${msg(err)}`);
    }
  }

  // Bước 6: xếp xe / lái cả lô trong một lần (import_schedule xóa rồi ghi lại xe / lái của các chuyến trong lô)
  const rows = plan.filter((p) => p.vehicle_id || p.driver1);
  if (rows.length) {
    try {
      const res = await db.rpc<{ trip_id: string; ok: boolean; error?: string }[]>('import_schedule', {
        p_rows: rows.map(({ trip_id, vehicle_id, driver1 }) => ({ trip_id, vehicle_id, driver1 })),
        p_src: 'Tab Vexere',
      });
      for (const x of res) {
        const p = rows.find((a) => a.trip_id === x.trip_id);
        if (!x.ok) { out.loi.push(`${p?.label ?? 'chuyến'}: ${x.error ?? 'lỗi'}`); continue; }
        if (p?.kind === 'hit') { if (p.overwrite) out.cap_nhat++; else out.bo_sung++; }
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
  if (r.mo_lai) parts.push(`mở lại ${r.mo_lai} chuyến Vexere có lại`);
  if (r.bo_sung) parts.push(`điền xe / lái cho ${r.bo_sung} chuyến chưa xếp`);
  if (r.cap_nhat) parts.push(`cập nhật xe / lái theo Vexere cho ${r.cap_nhat} chuyến`);
  if (r.huy.length) parts.push(`hủy ${r.huy.length} chuyến không còn trên Vexere (chưa có vé): ${r.huy.slice(0, 5).join('; ')}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuyến không còn trên Vexere nhưng đã có vé, giữ nguyên: ${r.giu_ve.slice(0, 5).join('; ')}`);
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuyến cần sửa tay (chưa thay đổi): ${r.can_sua.slice(0, 5).join('; ')}`);
  if (r.khong_khop.length) parts.push(`${r.khong_khop.length} dòng không khớp trong app: ${r.khong_khop.slice(0, 5).join('; ')}`);
  if (r.loi.length) parts.push(`${r.loi.length} lỗi: ${r.loi.slice(0, 3).join('; ')}`);
  return parts.join('. ') + '.';
}
