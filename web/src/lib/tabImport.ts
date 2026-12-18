// Đồng bộ lịch từ bảng Vexere đọc được trên tab (dùng chung cho chat trên web và tiện ích trên máy văn phòng).
// VeXeRe là nguồn lịch chuẩn; chỉ áp dụng khi định danh và dữ liệu đã được xác minh đầy đủ:
//  - chuyến mới trên Vexere: thêm; nếu chuyến đã hủy tự động khớp lại thì mở lại;
//  - chuyến đang mở khớp chính xác tuyến / chiều / giờ: cập nhật xe / lái khi ánh xạ duy nhất; xung đột vé thì dừng;
//  - chuyến nguồn thiếu xe hoặc lái: giữ trạng thái 'mo', gỡ xe và phân công để phản ánh đúng
//    việc thiếu phân công theo nguồn; không hủy mềm / ẩn (chuyến mới thiếu phân công được tạo 'mo');
//  - chuyến đổi giờ: chỉ ghép khi có khóa nghiệp vụ xác định (cùng xe hoặc cùng lái xe duy nhất
//    trong tuyến/chiều); không dùng remap giờ gần nhất; không xác định được thì dừng;
//  - nếu xe / lái bị xung đột với chuyến khác: báo lỗi, không gỡ phân công ngoài lô đồng bộ;
//  - chuyến dư (không còn trong nguồn, ngày hôm nay / quá khứ): hủy sau preflight; có vé hoặc đã xuất bến thì dừng.
// Không tạo tuyến / xe / lái mới. Mọi thao tác ghi của một ngày đi qua duy nhất RPC sync_vexere_day để rollback nguyên ngày khi có lỗi.
// File này không dùng DOM hay supabase-js nên tiện ích đóng gói lại được: npm run build:ext (xem extension/vexere-tab-reader/README.md).

import { parseVexere, plateKey, norm, routeKey } from './scheduleImport';
import { dirName, type Dir } from './routes';

/** Adapter dữ liệu: web dùng supabase-js, tiện ích dùng REST với token đăng nhập. */
export interface TabImportDb {
  select<T>(table: string, cols: string, eq: Record<string, string | number | boolean | string[]>): Promise<T[]>;
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
}

/** Lý do ghi khi hủy chuyến không còn trong lịch Vexere (để nhận diện và ẩn khỏi Điều hành) */
export const HUY_TU_VEXERE = 'Không có trong lịch Vexere (không còn trong nguồn; đồng bộ nguồn chuẩn)';
/** Lý do của bản tiện ích cũ (trước khi đổi chữ): vẫn nhận diện để ẩn các chuyến đã hủy tự động từ trước */
export const HUY_TU_VEXERE_CU = 'Không có tài xế trên lịch Vexere';
/** Chuyến đã hủy tự động theo lịch Vexere (kể cả lý do của bản cũ): Điều hành không hiện */
export const isHuyTuVexere = (t: { status: string; cancel_reason?: string | null }) => {
  const lyDo = t.cancel_reason ?? '';
  return t.status === 'huy' && (lyDo.startsWith('Không có trong lịch Vexere') || lyDo.startsWith(HUY_TU_VEXERE_CU));
};

export interface TabImportResult {
  ngay: string;
  khong_huy?: boolean;  // ngày tương lai: không hủy chuyến vắng khỏi snapshot
  moi: number;          // chuyến mới đã tạo (kể cả chuyến mới thiếu phân công được giữ mở)
  mo_lai: number;       // chuyến đã hủy tự động nhưng Vexere lại có: đã mở lại
  da_co: number;        // chuyến đã có, khớp hoàn toàn: bỏ qua
  bo_sung: number;      // chuyến đã có, còn trống xe / lái: đã điền theo Vexere
  cap_nhat: number;     // chuyến đã có, xe / lái khác Vexere: đã cập nhật theo Vexere
  doi_gio: number;      // chuyến đổi giờ theo Vexere (giữ vé, giữ lịch sử)
  thieu: string[];      // chuyến nguồn thiếu xe/lái: giữ mở, gỡ phân công theo nguồn
  can_sua: string[];    // chuyến đã hủy có vé mà Vexere có lại, hoặc chuyến không đổi được: chỉ báo
  khong_khop: string[]; // dòng không khớp tuyến / xe / lái trong app: nhập tay
  loi: string[];        // lỗi khi ghi dữ liệu
  huy: string[];        // chuyến không còn trên Vexere, chưa có vé: đã hủy
  giu_ve: string[];     // chuyến không còn trên Vexere nhưng đã có vé: giữ nguyên
}

interface Route { id: string; name: string; name_ve: string | null }
interface Trip { id: string; route_id: string; direction: Dir; depart_at: string; arrive_at: string; vehicle_id: string | null; status: string; cancel_reason?: string | null; departed_at?: string | null; edit_unlocked_at?: string | null }
interface Veh { id: string; plate: string }
interface Staff { id: string; full_name: string; position: string }
interface Crew { trip_id: string; staff_id: string }
interface Opt { id: string; dir: Dir; k: string }
interface PlanRow { trip_id: string; vehicle_id: string | null; driver1: string | null; depart_at?: string; arrive_at?: string; label: string; kind: 'hit' | 'mo_lai' | 'them' | 'doi_gio'; overwrite: boolean; unchanged?: boolean }

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd */
export const todayVn = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

/**
 * today: ngày cần ghi khi dòng Vexere không có ngày (ngày đang đọc).
 * huyChuyenCon: mặc định true (Vexere là chuẩn cho mọi ngày). Chuyến đã xuất bến không bị đổi hay hủy.
 */
export async function importNewTrips(text: string, db: TabImportDb, today: string, tuyChon: { huyChuyenCon?: boolean; requireDateMatch?: boolean; verifiedDate?: string } = {}): Promise<TabImportResult> {
  const huyChuyenCon = tuyChon.huyChuyenCon ?? true;
  const P = parseVexere(text);
  const canCoLich = P.items.length > 0 || (P.kind === 'vexere' && P.routeNames.length > 0);
  if (!canCoLich) {
    const mau = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    throw new Error(`Không nhận ra lịch Vexere trong nội dung đọc được. Mở đúng trang Điều hành xe rồi thử lại. [Đã đọc: ${mau || 'trống'}]`);
  }
  // Fail closed: không ghi dữ liệu nếu số chuyến đọc được không khớp số liệu Vexere.
  const parseWarnings = P.warn.filter((w) => !w.startsWith('Không thấy ngày trong nội dung dán'));
  if (parseWarnings.length) throw new Error(`Dữ liệu Vexere chưa đầy đủ; dừng đồng bộ để tránh cập nhật/hủy nhầm: ${parseWarnings.join(' | ')}`);
  if (tuyChon.requireDateMatch && P.ngay !== today && tuyChon.verifiedDate !== today) throw new Error(`Không xác minh được ngày trên snapshot VeXeRe; ngày yêu cầu ${today}. Dừng trước khi ghi TMS.`);
  const ngay = P.ngay || today;
  if (P.ngay && P.ngay !== today) throw new Error(`Ngày Vexere ${P.ngay} không khớp ngày yêu cầu ${today}.`);
  const out: TabImportResult = { ngay, khong_huy: !huyChuyenCon, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, doi_gio: 0, thieu: [], can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);

  const [routes, trips, vehicles, staff] = await Promise.all([
    db.select<Route>('routes', 'id, name, name_ve', { is_active: true }),
    db.select<Trip>('trips', 'id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at, edit_unlocked_at', { service_date: ngay }),
    db.select<Veh>('vehicles', 'id, plate', { is_active: true }),
    db.select<Staff>('staff_members', 'id, full_name, position', { is_active: true }),
  ]);
  // Một truy vấn IN lấy tổ lái của đúng các chuyến thuộc ngày đang đồng bộ.
  // Giữ adapter REST của tiện ích 1.2.37 tương thích: RLS tenant giới hạn dữ liệu nhà xe hiện tại.
  const crew = await db.select<Crew>('trip_crew', 'trip_id, staff_id', { role: 'lai_xe_1', active: true });
  const opts: Opt[] = routes.flatMap((r) => (['di', 've'] as Dir[]).map((d) => ({ id: r.id, dir: d, k: routeKey(dirName(r, d)) })));
  const findRoute = (t: string) => {
    const found = opts.filter((o) => o.k === routeKey(t));
    if (found.length > 1) throw new Error(`Tuyến ${t} khớp nhiều tuyến/chiều trong TMS; dừng đồng bộ để tránh ghép nhầm.`);
    return found[0] ?? null;
  };
  const keys = new Set<string>();
  for (const it of items) {
    const route = findRoute(it.tuyen);
    if (!route) continue;
    const key = `${route.id}|${route.dir}|${it.gio}`;
    if (keys.has(key)) throw new Error(`Lịch Vexere có chuyến trùng tuyến/chiều/giờ: ${it.gio} ${it.tuyen}. Chưa ghi dữ liệu.`);
    keys.add(key);
  }
  if (!items.length && !P.nHuy && !P.routeNames.length) return out;
  const findVeh = (bks: string) => {
    if (!bks) return null;
    const matches = vehicles.filter((v) => plateKey(v.plate) === plateKey(bks));
    return matches.length === 1 ? matches[0]! : null;
  };
  const findEmp = (n: string) => {
    if (!n) return null;
    const c = staff.filter((s) => norm(s.full_name) === norm(n));
    const drivers = c.filter((s) => s.position === 'lai_xe');
    return drivers.length === 1 ? drivers[0]! : null;
  };
  const lai1 = (tripId: string) => crew.find((c) => c.trip_id === tripId)?.staff_id ?? null;
  const routeName = (routeId: string, d: Dir) => dirName(routes.find((x) => x.id === routeId), d);

  // Vé hiện hữu được giữ nguyên; dữ liệu lịch VeXeRe vẫn được phép cập nhật chuyến.
  const coVeCache = new Map<string, boolean>();
  const coVe = async (tripId: string) => {
    if (!coVeCache.has(tripId)) {
      const ve = await db.select<{ status: string }>('seat_inventory', 'status', { trip_id: tripId });
      coVeCache.set(tripId, ve.some((x) => ['giu', 'dat', 'da_tt', 'cho_xep'].includes(x.status)));
    }
    return coVeCache.get(tripId)!;
  };

  // Bước 1: chỉ đồng bộ các tuyến ánh xạ được; tuyến chưa cấu hình không được làm
  // chặn các tuyến hợp lệ khác và tuyệt đối không bị dùng để hủy chuyến TMS.
  const unknownRoutes = new Set<string>();
  for (const name of [...P.routeNames, ...items.map((x) => x.tuyen)]) {
    if (!findRoute(name)) unknownRoutes.add(name);
  }
  if (unknownRoutes.size) {
    throw new Error(`Có tuyến VeXeRe chưa ánh xạ trong TMS: ${[...unknownRoutes].join(', ')}. Dừng toàn bộ lượt đồng bộ ngày ${ngay} trước khi ghi bất kỳ dữ liệu nào.`);
  }
  const seenRoutes = new Set<string>();  // tuyến có trong lịch Vexere vừa đọc, kể cả tuyến chỉ còn chuyến hủy
  for (const name of [...P.routeNames, ...items.map((x) => x.tuyen)]) {
    const route = findRoute(name);
    if (route) seenRoutes.add(`${route.id}|${route.dir}`);
  }
  const matched = new Set<string>();     // chuyến đang mở đã khớp với một dòng Vexere có phân công
  const unassignedIds = new Set<string>(); // chuyến nguồn thiếu phân công: giữ mở, gỡ xe/lái
  const sourceUnassignedKeys = new Set<string>(); // khóa tuyến/chiều/giờ của nguồn thiếu phân công (không phải chuyến dư)
  const hits: { trip: Trip; veh: string | null; drv: string | null; label: string }[] = [];
  const reopens: { trip: Trip; veh: string | null; drv: string | null; label: string }[] = [];
  const adds: { route: Opt; time: string; veh: string | null; drv: string | null; label: string }[] = [];
  const pendingAdds: { gio: string; tuyen: string; route: Opt; v: string | null; e: string | null; label: string }[] = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    seenRoutes.add(`${route.id}|${route.dir}`);
    // Thiếu xe HOẶC thiếu lái là chuyến không đủ điều kiện khai thác theo nguồn.
    // Chỉ coi là xác nhận thiếu khi snapshot VeXeRe hiển thị nhãn "Chưa xếp/Chưa có".
    const hasVehicle = !!it.bks.trim();
    const hasDriver = !!it.lai.trim();
    if (!hasVehicle && it.xacNhanChuaXe !== true) throw new Error(`${label}: không có biển số nhưng VeXeRe chưa xác nhận "Chưa xếp xe". Dừng toàn bộ ngày.`);
    // Đã xác nhận "Chưa xếp xe" thì chuyến không thể chạy dù ô lái trống, là "-" hay có tên:
    // thiếu xe đã đủ để giữ chuyến mở theo nguồn, không cần thêm nhãn "Chưa xếp lái".
    if (!hasDriver && it.xacNhanChuaLai !== true && it.xacNhanChuaXe !== true) throw new Error(`${label}: không có lái xe nhưng VeXeRe chưa xác nhận "Chưa xếp lái". Dừng toàn bộ ngày.`);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    if (it.lai && !e) throw new Error(`${label}: lái xe ${it.lai} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    const thieuPhanCong = !v || !e;
    const cung = (t: Trip) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio;
    const moMatches = trips.filter((t) => cung(t) && t.status === 'mo');
    const huyMatches = trips.filter((t) => cung(t) && t.status === 'huy');
    if (moMatches.length + huyMatches.length > 1) throw new Error(`${label}: TMS có nhiều chuyến trùng giờ; dừng đồng bộ để tránh ghép/hủy nhầm.`);
    const mo = moMatches[0];
    if (mo) {
      if (thieuPhanCong) {
        sourceUnassignedKeys.add(`${route.id}|${route.dir}|${it.gio}`);
        // Nguồn xác nhận thiếu phân công: luôn báo chuyến để giữ mở ('mo'),
        // kể cả khi chuyến đã đúng trạng thái đó (RPC idempotent, báo lại không gây hại).
        unassignedIds.add(mo.id);
        continue;
      }
      matched.add(mo.id);
      hits.push({ trip: mo, veh: v!.id, drv: e!.id, label });
      continue;
    }
    const huy = huyMatches[0];
    if (huy) {
      if (thieuPhanCong) { sourceUnassignedKeys.add(`${route.id}|${route.dir}|${it.gio}`); unassignedIds.add(huy.id); continue; }
      reopens.push({ trip: huy, veh: v!.id, drv: e!.id, label });
      matched.add(huy.id);
      continue;
    }
    if (thieuPhanCong) {
      // Chuyến mới thiếu phân công được tạo và giữ mở ('mo'), phản ánh đúng nguồn.
      adds.push({ route, time: it.gio, veh: null, drv: null, label });
    } else {
      // Nguồn chưa khớp giờ:暂存 để bước 2 thử ghép đổi giờ;
      // chỉ tạo mới nếu không ghép được.
      pendingAdds.push({ gio: it.gio, tuyen: it.tuyen, route, v: v?.id ?? null, e: e?.id ?? null, label });
    }
  }

  // Bước 2: ghép đổi giờ theo khóa nghiệp vụ xác định (cùng xe hoặc cùng lái xe
  // duy nhất trong tuyến/chiều). Không dùng remap giờ gần nhất; không xác định
  // được thì dừng an toàn.
  const hasExactTime = (it: { tuyen: string; gio: string }) => {
    const route = findRoute(it.tuyen);
    if (!route) return false;
    return trips.some((t) => t.route_id === route.id && t.direction === route.dir
      && hhmm(t.depart_at) === it.gio && (t.status === 'mo' || t.status === 'huy'));
  };
  /** Chuyến TMS cùng tuyến/chiều chưa được xử lý (không matched / unassigned). */
  const leftPoolOf = (route: Opt) => trips.filter((t) =>
    (t.status === 'mo' || t.status === 'huy') && !matched.has(t.id) && !unassignedIds.has(t.id)
    && t.route_id === route.id && t.direction === route.dir);
  const unmatchedSources = items.filter((it) => {
    if (!it.bks || !it.lai || hasExactTime(it)) return false;
    const route = findRoute(it.tuyen);
    if (!route) return false;
    // Chuyến nguồn chỉ có thể là đổi giờ khi TMS còn chuyến cùng tuyến/chiều
    // chưa xử lý; nếu không còn chuyến nào, đó là chuyến mới.
    return leftPoolOf(route).length > 0;
  });
  const unmatchedTrips = trips.filter((t) =>
    t.status === 'mo' && seenRoutes.has(`${t.route_id}|${t.direction}`) && !matched.has(t.id) && !unassignedIds.has(t.id));
  const doiGioPlan: PlanRow[] = [];
  const usedSources = new Set<string>();
  {
    const usedTrips = new Set<string>();
    // Ghép theo xe trước (khóa mạnh hơn), sau đó theo lái xe.
    for (const pass of ['vehicle', 'driver'] as const) {
      for (const it of unmatchedSources) {
        if (usedSources.has(`${it.gio}|${it.tuyen}`)) continue;
        const route = findRoute(it.tuyen);
        if (!route) continue;
        const v = findVeh(it.bks);
        const e = findEmp(it.lai);
        const want = pass === 'vehicle' ? v?.id ?? null : e?.id ?? null;
        if (!want) continue;
        const cand = unmatchedTrips.filter((t) => !usedTrips.has(t.id)
          && t.route_id === route.id && t.direction === route.dir
          && (pass === 'vehicle' ? t.vehicle_id === want : lai1(t.id) === want));
        if (cand.length !== 1) continue;
        const trip = cand[0]!;
        // Chuyến đã xuất bến chưa được quản trị mở khóa không được đổi giờ.
        if (trip.departed_at && !trip.edit_unlocked_at) continue;
        // Thời lượng chuyến giữ nguyên; giờ mới theo nguồn.
        const oldDuration = new Date(trip.arrive_at).getTime() - new Date(trip.depart_at).getTime();
        const depart = new Date(`${ngay}T${it.gio}:00+07:00`);
        const arrive = new Date(depart.getTime() + oldDuration);
        doiGioPlan.push({
          trip_id: trip.id,
          vehicle_id: v?.id ?? null,
          driver1: e?.id ?? null,
          depart_at: depart.toISOString(),
          arrive_at: arrive.toISOString(),
          label: `${it.gio} ${it.tuyen}`,
          kind: 'doi_gio',
          overwrite: true,
        });
        matched.add(trip.id);
        usedTrips.add(trip.id);
        usedSources.add(`${it.gio}|${it.tuyen}`);
        out.doi_gio++;
      }
    }
    // Các chuyến nguồn chưa ghép được: nếu còn chuyến TMS chưa ghép cùng
    // tuyến/chiều mà không có khóa xác định, dừng an toàn.
    for (const it of unmatchedSources) {
      if (usedSources.has(`${it.gio}|${it.tuyen}`)) continue;
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const leftTrips = trips.filter((t) => !usedTrips.has(t.id) && t.route_id === route.id && t.direction === route.dir
        && (t.status === 'mo' || t.status === 'huy') && !matched.has(t.id) && !unassignedIds.has(t.id));
      if (leftTrips.length > 0) {
        const daXuatBen = leftTrips.some((t) => t.departed_at);
        throw new Error(`Không xác định được danh tính chuyến ở tuyến/chiều ${it.tuyen}: nguồn có chuyến ${it.gio} chưa khớp giờ và TMS còn ${leftTrips.length} chuyến chưa khớp${daXuatBen ? ' (có thể là chuyến đã xuất bến chưa mở khóa)' : ''}. Không có khóa chuyến ổn định (cùng xe/lái) để xác nhận đổi giờ; đã dừng trước khi ghi dữ liệu.`);
      }
    }
  }
  // Nguồn chưa ghép đổi giờ: tạo chuyến mới.
  for (const p of pendingAdds) {
    if (usedSources.has(`${p.gio}|${p.tuyen}`)) continue;
    adds.push({ route: p.route, time: p.gio, veh: p.v, drv: p.e, label: p.label });
  }

  // Nhóm chuyến còn dư sau khi khớp chính xác tuyến/chiều/giờ.
  const nhom = new Map<string, { trips: Trip[]; adds: typeof adds }>();
  for (const t of trips) {
    if (t.status !== 'mo' || matched.has(t.id) || unassignedIds.has(t.id) || !seenRoutes.has(`${t.route_id}|${t.direction}`)) continue;
    const k = `${t.route_id}|${t.direction}`;
    const g = nhom.get(k) ?? { trips: [], adds: [] };
    g.trips.push(t);
    nhom.set(k, g);
  }
  for (const a of adds) nhom.get(`${a.route.id}|${a.route.dir}`)?.adds.push(a);

  // VeXeRe không cung cấp khóa định danh chuyến ổn định trong snapshot hiện tại.
  // Nếu còn chuyến TMS và chuyến VeXeRe mới (có phân công) lệch giờ trong cùng
  // nhóm mà không có khóa xác định, không thể biết đó là đổi giờ hay chuyến mới:
  // dừng toàn bộ ngày, tuyệt đối không ghép gần nhất.
  const protectedLeftoverIds = new Set<string>();
  const protectedLeftoverKeys = new Set<string>();
  for (const [groupKey, g] of nhom) {
    if (g.trips.length === 0 || g.adds.length === 0) continue;
    const coPhanCong = g.adds.filter((a) => a.veh && a.drv);
    if (coPhanCong.length > 0) {
      const [routeId, direction] = groupKey.split('|');
      const routeLabel = routeName(routeId, direction as Dir);
      throw new Error(`Không xác định được danh tính chuyến ở tuyến/chiều ${routeLabel}: TMS còn ${g.trips.length} chuyến chưa khớp giờ và VeXeRe có ${g.adds.length} chuyến chưa khớp. Không có mã chuyến ổn định để xác nhận đổi giờ hay chuyến mới; đã dừng trước khi ghi dữ liệu.`);
    }
    // Nhóm chỉ có chuyến VeXeRe thiếu phân công: giữ chuyến TMS còn lại, không hủy.
    for (const t of g.trips) {
      protectedLeftoverIds.add(t.id);
      protectedLeftoverKeys.add(`${t.route_id}|${t.direction}|${hhmm(t.depart_at)}`);
      out.can_sua.push(`${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)} (VeXeRe có chuyến thiếu xe/lái ở giờ khác; giữ nguyên chuyến này để không bỏ sót vé, cần đối chiếu tay)`);
    }
  }

  // VeXeRe là nguồn chuẩn. Chuyến chưa xuất bến không còn trong snapshot đầy đủ
  // được hủy mềm/ẩn; vé/ghế/thanh toán/giao dịch vẫn giữ nguyên. Chuyến đã
  // xuất bến không bị reset. Chuyến hủy có vé hoặc đã xuất bến không tự mở lại.
  const protectedAssignmentKeys = new Set<string>();
  const missingCandidates = trips.filter((t) =>
    t.status === 'mo' && seenRoutes.has(`${t.route_id}|${t.direction}`) && !matched.has(t.id)
      && !unassignedIds.has(t.id)
      && !sourceUnassignedKeys.has(`${t.route_id}|${t.direction}|${hhmm(t.depart_at)}`)
      && !protectedLeftoverIds.has(t.id)
      && (huyChuyenCon || unassignedIds.has(t.id)));
  const missing: Trip[] = [];
  for (const t of missingCandidates) {
    const label = `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`;
    if (t.departed_at) { out.can_sua.push(`${label} (đã xuất bến; giữ nguyên lịch sử và phân công)`); protectedAssignmentKeys.add(`${t.route_id}|${t.direction}|${hhmm(t.depart_at)}`); continue; }
    missing.push(t);
  }

  const plan: PlanRow[] = [];

  // Không tự hồi sinh chuyến đã xuất bến hoặc còn vé nhưng đang mang trạng thái hủy:
  // giữ nguyên lịch sử/vé; các chuyến đang mở vẫn được VeXeRe cập nhật theo nguồn chuẩn.
  const reopenEligible: typeof reopens = [];
  const protectedReopenKeys = new Set<string>();
  for (const r of reopens) {
    if (r.trip.departed_at) {
      protectedReopenKeys.add(`${r.trip.route_id}|${r.trip.direction}|${hhmm(r.trip.depart_at)}`);
      out.can_sua.push(`${r.label} (đã xuất bến, không tự mở lại lịch sử)`);
      continue;
    }
    if (await coVe(r.trip.id)) {
      out.giu_ve.push(r.label);
      protectedReopenKeys.add(`${r.trip.route_id}|${r.trip.direction}|${hhmm(r.trip.depart_at)}`);
      continue;
    }
    reopenEligible.push(r);
  }

  // Bước 3: gửi toàn bộ chuyến được phân công trong snapshot vào cùng batch.
  // Trigger DB kiểm tra tương thích sơ đồ ghế khi đổi xe có vé; nếu không an toàn, transaction rollback.
  for (const h of hits) {
    if (h.trip.departed_at && !h.trip.edit_unlocked_at) {
      out.can_sua.push(`${h.label} (đã xuất bến; giữ nguyên lịch sử và phân công)`);
      protectedAssignmentKeys.add(`${h.trip.route_id}|${h.trip.direction}|${hhmm(h.trip.depart_at)}`);
      continue;
    }
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh ?? curV;
    const newD = h.drv ?? curD;
    const unchanged = newV === curV && newD === curD;
    if (unchanged) out.da_co++;
    const overwrite = (!!curV && newV !== curV) || (!!curD && newD !== curD);
    plan.push({ trip_id: h.trip.id, vehicle_id: newV, driver1: newD, label: h.label, kind: 'hit', overwrite, unchanged });
  }

  // Đổi giờ theo khóa xác định: giữ vé, giữ thời lượng; chuyến đã xuất bến
  // chưa mở khóa không được gửi đổi giờ.
  for (const d of doiGioPlan) {
    plan.push(d);
  }

  // Chuẩn bị toàn bộ thao tác; không ghi từng RPC riêng lẻ.
  const reopenIds = reopenEligible.map((r) => r.trip.id);
  for (const r of reopenEligible) {
    if (r.veh || r.drv) {
      plan.push({ trip_id: r.trip.id, vehicle_id: r.veh, driver1: r.drv, label: r.label, kind: 'mo_lai', overwrite: false });
    }
  }
  const addPayload = adds.map((a) => ({
    route_id: a.route.id,
    direction: a.route.dir,
    depart_time: a.time,
    vehicle_id: a.veh,
    driver1: a.drv,
    note: null,
  }));
  const rows = plan.filter((p) => p.vehicle_id || p.driver1);
  const unassignedIdsArr = [...unassignedIds];
  const cancelIds = missing.map((t) => t.id);

  // Một RPC = một transaction DB cho toàn bộ ngày. Bất kỳ lỗi nào phải rollback mọi thao tác.
  try {
    const result = await db.rpc<{
      service_date: string;
      created_trip_ids: string[];
      reopened_trip_ids: string[];
      cancelled_trip_ids: string[];
      unassigned_trip_ids: string[];
      assignment_results: { trip_id: string; ok: boolean; warnings?: string[]; error?: string }[];
      atomic: boolean;
    }>('sync_vexere_day', {
      p_service_date: ngay,
      p_reopen_ids: reopenIds,
      p_adds: addPayload,
      p_rows: rows.map(({ trip_id, vehicle_id, driver1, depart_at, arrive_at }) => ({
        trip_id, vehicle_id, driver1,
        ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      })),
      p_cancel_ids: cancelIds,
      p_unassigned_ids: unassignedIdsArr,
    });
    if (!result?.atomic || result.service_date !== ngay) {
      throw new Error('RPC không xác nhận đúng ngày hoặc không xác nhận tính nguyên tử.');
    }
    out.mo_lai = result.reopened_trip_ids?.length ?? 0;
    const cancelledIds = new Set(result.cancelled_trip_ids ?? []);
    const unassignedIdsSet = new Set(result.unassigned_trip_ids ?? []);
    out.moi = (result.created_trip_ids ?? []).filter((id) => !cancelledIds.has(id)).length;
    out.huy = missing.filter((t) => cancelledIds.has(t.id)).map((t) => `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`);
    out.thieu = unassignedIdsArr
      .filter((id) => unassignedIdsSet.has(id))
      .map((id) => {
        const t = trips.find((x) => x.id === id);
        return t ? `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}` : '';
      })
      .filter(Boolean) as string[];
    for (const assigned of result.assignment_results ?? []) {
      if (!assigned.ok) throw new Error(`RPC trả về dòng xếp xe/lái lỗi: ${assigned.error ?? assigned.trip_id}`);
      const p = rows.find((a) => a.trip_id === assigned.trip_id);
      const planRow = plan.find((a) => a.trip_id === assigned.trip_id);
      if (p?.kind === 'hit' && planRow && !planRow.unchanged) {
        if (planRow.overwrite) out.cap_nhat++;
        else out.bo_sung++;
      }
    }
  } catch (err) {
    // Lỗi mạng hoặc phản hồi không hợp lệ có thể xảy ra sau khi DB đã commit.
    // Không khẳng định rollback; yêu cầu kiểm tra dữ liệu trước khi thử lại.
    out.loi.push(`Không xác nhận được kết quả đồng bộ ngày ${ngay}: ${msg(err)}. Hãy tải lại dữ liệu và kiểm tra trước khi thử lại; giao dịch có thể đã được ghi.`);
  }

  // Đọc lại dữ liệu TMS sau khi áp dụng để xác minh lịch thực tế, không suy ra thành công từ RPC.
  try {
    const readBackTrips = await db.select<Trip>('trips', 'id, route_id, direction, depart_at, arrive_at, vehicle_id, status, cancel_reason, departed_at', { service_date: ngay });
    // Một truy vấn IN đọc lại tổ lái, giới hạn trong các chuyến của ngày này.
    const readBackCrew = await db.select<Crew>('trip_crew', 'trip_id, staff_id', { role: 'lai_xe_1', active: true });
    const sourceKeys = new Set<string>();
    const parityErrors: string[] = [];
    for (const it of items) {
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const key = `${route.id}|${route.dir}|${it.gio}`;
      sourceKeys.add(key);
      if (protectedReopenKeys.has(key) || protectedAssignmentKeys.has(key)) continue;
      const matches = readBackTrips.filter((t) => t.route_id === route.id
        && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
      if (matches.length !== 1) {
        parityErrors.push(`${it.gio} ${it.tuyen}: TMS có ${matches.length} chuyến, yêu cầu đúng 1`);
        continue;
      }
      const trip = matches[0]!;
      if (!it.bks || !it.lai) {
        // Nguồn thiếu phân công: chuyến phải giữ mở, không bị hủy/ẩn.
        if (trip.status !== 'mo') parityErrors.push(`${it.gio} ${it.tuyen}: thiếu xe/lái nhưng chuyến không giữ trạng thái mở`);
        if (trip.vehicle_id !== null) parityErrors.push(`${it.gio} ${it.tuyen}: chuyến thiếu phân công nhưng vẫn giữ xe`);
        if (readBackCrew.some((x) => x.trip_id === trip.id)) parityErrors.push(`${it.gio} ${it.tuyen}: chuyến thiếu phân công nhưng vẫn còn lái xe hoạt động`);
        continue;
      }
      if (trip.status !== 'mo') {
        parityErrors.push(`${it.gio} ${it.tuyen}: chuyến đủ xe/lái nhưng TMS chưa mở`);
        continue;
      }
      const vehicle = findVeh(it.bks);
      const driver = findEmp(it.lai);
      if (vehicle && trip.vehicle_id !== vehicle.id) parityErrors.push(`${it.gio} ${it.tuyen}: sai xe sau khi ghi`);
      if (driver && !readBackCrew.some((x) => x.trip_id === trip.id && x.staff_id === driver.id)) {
        parityErrors.push(`${it.gio} ${it.tuyen}: sai tài xế sau khi ghi`);
      }
    }
    // "Chuyến thừa" chỉ là lỗi khi đồng bộ đầy đủ cả ngày (hôm nay / quá khứ):
    // VeXeRe là nguồn chuẩn cho toàn bộ ngày đó. Ngày tương lai (khong_huy) cố tình
    // giữ lại các chuyến vắng khỏi snapshot (chưa đăng đủ lịch) nên không đối chiếu mục này.
    if (huyChuyenCon) {
      for (const trip of readBackTrips.filter((t) => t.status === 'mo' && !t.departed_at && seenRoutes.has(`${t.route_id}|${t.direction}`))) {
        const key = `${trip.route_id}|${trip.direction}|${hhmm(trip.depart_at)}`;
        if (protectedLeftoverKeys.has(key)) continue;   // chuyến giữ lại có chủ đích, không phải chuyến thừa
        if (!sourceKeys.has(key)) parityErrors.push(`TMS còn chuyến thừa ${hhmm(trip.depart_at)} ${routeName(trip.route_id, trip.direction)}`);
      }
    }
    if (parityErrors.length) out.loi.push(`Đối chiếu lại sau đồng bộ không đạt: ${parityErrors.slice(0, 20).join(' | ')}`);
  } catch (err) {
    out.loi.push(`Không đọc xác minh lại được lịch TMS sau đồng bộ: ${msg(err)}`);
  }

  return out;
}

/** Tóm tắt một dòng để báo trong khung chat / thông báo trên điện thoại */
export function summarizeImport(r: TabImportResult): string {
  const d = r.ngay.split('-');
  // Có lỗi thì phải nói chưa hoàn tất ngay từ đầu: không được báo cập nhật thành công
  // khi dữ liệu thực tế chưa chắc đã ghi vào TMS.
  const parts = r.loi.length
    ? [`Đồng bộ lịch ngày ${d[2]}/${d[1]}/${d[0]} CHƯA HOÀN TẤT, không tính là đã cập nhật theo Vexere`]
    : [`Lịch ngày ${d[2]}/${d[1]}/${d[0]}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có`];
  if (r.mo_lai) parts.push(`mở lại ${r.mo_lai} chuyến Vexere có lại`);
  if (r.bo_sung) parts.push(`điền xe / lái cho ${r.bo_sung} chuyến chưa xếp`);
  if (r.cap_nhat) parts.push(`cập nhật xe / lái theo Vexere cho ${r.cap_nhat} chuyến`);
  if (r.doi_gio) parts.push(`đổi giờ ${r.doi_gio} chuyến theo Vexere (giữ vé)`);
  if (r.thieu.length) parts.push(`giữ mở ${r.thieu.length} chuyến thiếu xe/lái theo Vexere (đã gỡ phân công, không ẩn): ${r.thieu.slice(0, 5).join('; ')}`);
  if (r.huy.length) parts.push(`hủy mềm và ẩn ${r.huy.length} chuyến không còn trên Vexere; vé và dữ liệu giao dịch vẫn được giữ: ${r.huy.slice(0, 5).join('; ')}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuyến không còn trên Vexere nhưng đã có vé, giữ nguyên: ${r.giu_ve.slice(0, 5).join('; ')}`);
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuyến cần sửa tay (chưa thay đổi): ${r.can_sua.slice(0, 5).join('; ')}`);
  if (r.khong_khop.length) parts.push(`${r.khong_khop.length} dòng không khớp trong app: ${r.khong_khop.slice(0, 5).join('; ')}`);
  if (r.loi.length) parts.push(`${r.loi.length} lỗi: ${r.loi.slice(0, 3).join('; ')}`);
  return parts.join('. ') + '.';
}
