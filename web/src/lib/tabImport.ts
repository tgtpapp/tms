// Đồng bộ lịch từ bảng Vexere đọc được trên tab (dùng chung cho chat trên web và tiện ích trên máy văn phòng).
// VeXeRe là nguồn lịch chuẩn; chỉ áp dụng khi định danh và dữ liệu đã được xác minh đầy đủ:
//  - lịch, xe và lái của mọi chuyến khớp duy nhất đều theo Vexere, kể cả chuyến có vé/hàng/đã xuất bến;
//  - "Chưa xếp xe/lái" chỉ gỡ đúng phân công thiếu, KHÔNG đồng nghĩa Hủy chuyến;
//  - chỉ đổi trạng thái chuyến khi snapshot ghi rõ Hủy hoặc chuyến được mở lại rõ ràng;
//  - không suy diễn hủy từ dòng bị thiếu; khi giờ lệch chỉ ghép bằng tổ hợp tuyến + xe/lái xác định duy nhất, không ghép giờ gần nhất;
//  - xung đột sơ đồ ghế thì BLOCKED đổi xe, giữ nguyên vé/ghế và báo rõ.
// Không tạo tuyến / xe / lái mới. Mọi thao tác ghi của một ngày đi qua duy nhất RPC sync_vexere_day để rollback nguyên ngày khi có lỗi.
// File này không dùng DOM hay supabase-js nên tiện ích đóng gói lại được: npm run build:ext (xem extension/vexere-tab-reader/README.md).

import { parseVexere, plateKey, norm, routeKey } from './scheduleImport';
import { dirName, type Dir } from './routes';

/** Adapter dữ liệu: web dùng supabase-js, tiện ích dùng REST với token đăng nhập. */
export interface TabImportDb {
  select<T>(table: string, cols: string, eq: Record<string, string | number | boolean | string[]>): Promise<T[]>;
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
}

/** Lý do soft-cancel khi Vexere xác nhận trạng thái Hủy (để nhận diện và ẩn khỏi Điều hành) */
export const HUY_TU_VEXERE = 'Không có trong lịch Vexere (đồng bộ trạng thái nguồn)';
/** Lý do của bản tiện ích cũ (trước khi đổi chữ): vẫn nhận diện để ẩn các chuyến đã hủy tự động từ trước */
export const HUY_TU_VEXERE_CU = 'Không có tài xế trên lịch Vexere';
/** Chuyến đã hủy tự động theo lịch Vexere (kể cả lý do của bản cũ): Điều hành không hiện */
export const isHuyTuVexere = (t: { status: string; cancel_reason?: string | null }) => {
  const lyDo = t.cancel_reason ?? '';
  return t.status === 'huy' && (lyDo.startsWith('Không có trong lịch Vexere') || lyDo.startsWith(HUY_TU_VEXERE_CU));
};

export interface TabImportResult {
  ngay: string;
  khong_huy?: boolean;  // luôn true: không suy diễn Hủy từ dòng vắng snapshot; chỉ nhận trạng thái Hủy tường minh
  moi: number;          // chuyến mới đã tạo
  mo_lai: number;       // chuyến TMS đã hủy nhưng Vexere mở lại: đã mở lại
  da_co: number;        // chuyến đã có, khớp hoàn toàn: bỏ qua
  bo_sung: number;      // chuyến đã có, còn trống xe / lái: đã điền theo Vexere
  cap_nhat: number;     // chuyến đã có, xe / lái khác Vexere: đã cập nhật theo Vexere
  doi_gio: number;      // chuyến đổi giờ theo Vexere (giữ vé, giữ lịch sử)
  can_sua: string[];    // chuyến bị BLOCKED do định danh hoặc không thể bảo toàn dữ liệu vé/ghế
  canh_bao: string[];   // lịch đã cập nhật theo Vexere nhưng có xung đột vận hành cần xử lý
  khong_khop: string[]; // dòng không khớp tuyến / xe / lái trong app: nhập tay
  loi: string[];        // lỗi khi ghi dữ liệu
  huy: string[];        // chuyến có dòng Hủy tường minh từ Vexere: đã soft-cancel
  giu_ve: string[];     // trường legacy; không dùng vé để chặn cập nhật lịch nguồn
}

interface Route { id: string; name: string; name_ve: string | null }
interface Trip { id: string; route_id: string; direction: Dir; depart_at: string; arrive_at: string; vehicle_id: string | null; status: string; cancel_reason?: string | null; departed_at?: string | null; edit_unlocked_at?: string | null }
interface Veh { id: string; plate: string }
interface Staff { id: string; full_name: string; position: string }
interface Crew { trip_id: string; staff_id: string; active: boolean }
interface Opt { id: string; dir: Dir; k: string }
interface PlanRow { trip_id: string; vehicle_id: string | null; driver1: string | null; depart_at?: string; arrive_at?: string; cancel_after_assignment?: boolean; expected_departed_at?: string | null; label: string; kind: 'hit' | 'mo_lai' | 'them'; overwrite: boolean; unchanged?: boolean; timeChanged?: boolean }

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Giờ Vexere (HH:MM) của ngày ngay → thời điểm ISO giờ Việt Nam (không có giờ mùa hè) */

/** Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd */
export const todayVn = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

/**
 * today: ngày cần ghi khi dòng Vexere không có ngày (ngày đang đọc).
 * huyChuyenCon: tham số legacy giữ tương thích; không còn ảnh hưởng nghiệp vụ. Không dùng dòng vắng snapshot làm lệnh Hủy.
 */
export async function importNewTrips(text: string, db: TabImportDb, today: string, tuyChon: { huyChuyenCon?: boolean; requireDateMatch?: boolean; verifiedDate?: string } = {}): Promise<TabImportResult> {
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
  const out: TabImportResult = { ngay, khong_huy: true, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, doi_gio: 0, can_sua: [], canh_bao: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);


  const [routes, trips, vehicles, staff] = await Promise.all([
    db.select<Route>('routes', 'id, name, name_ve', { is_active: true }),
    db.select<Trip>('trips', 'id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at, edit_unlocked_at', { service_date: ngay }),
    db.select<Veh>('vehicles', 'id, plate', { is_active: true }),
    db.select<Staff>('staff_members', 'id, full_name, position', { is_active: true }),
  ]);
  // Một truy vấn IN lấy tổ lái của đúng các chuyến thuộc ngày đang đồng bộ.
  // Giữ adapter REST của tiện ích 1.2.37 tương thích: RLS tenant giới hạn dữ liệu nhà xe hiện tại.
  const crew = await db.select<Crew>('trip_crew', 'trip_id, staff_id, active', { role: 'lai_xe_1' });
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
  const lai1 = (tripId: string) => crew.find((c) => c.trip_id === tripId && c.active)?.staff_id ?? crew.find((c) => c.trip_id === tripId)?.staff_id ?? null;
  const routeName = (routeId: string, d: Dir) => dirName(routes.find((x) => x.id === routeId), d);

  // Vé/ghế/giao dịch được giữ nguyên; RPC backend chịu trách nhiệm bảo toàn dữ liệu.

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
  const matched = new Set<string>();     // chuyến đã khớp với một dòng nguồn chính xác
  const explicitCancelled = new Set<string>(); // chuyến nguồn ghi rõ trạng thái Hủy
  const hits: { trip: Trip; veh: string | null; drv: string | null; time: string; label: string }[] = [];
  const reopens: { trip: Trip; veh: string | null; drv: string | null; time: string; label: string }[] = [];
  const cancelledRows: { trip: Trip; veh: string | null; drv: string | null; time: string; label: string }[] = [];
  const adds: { route: Opt; time: string; veh: string | null; drv: string | null; label: string }[] = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    seenRoutes.add(`${route.id}|${route.dir}`);
    const cung = (t: Trip) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio;
    const moMatches = trips.filter((t) => cung(t) && t.status === 'mo');
    const huyMatches = trips.filter((t) => cung(t) && t.status === 'huy');
    if (moMatches.length + huyMatches.length > 1) throw new Error(`${label}: TMS có nhiều chuyến trùng giờ; dừng đồng bộ để tránh ghép/hủy nhầm.`);
    const mo = moMatches[0];
    if (it.xacNhanHuy) {
      const v = findVeh(it.bks);
      const e = findEmp(it.lai);
      if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày.`);
      if (it.lai && !e) throw new Error(`${label}: lái xe ${it.lai} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày.`);
      let tripToCancel = mo;
      if (v || e) {
        const sameAssignment = trips.filter((t) => t.status === 'mo' && t.route_id === route.id
          && t.direction === route.dir && !matched.has(t.id) && !!v && !!e
          && t.vehicle_id === v.id && lai1(t.id) === e.id);
        const assignmentMatches = sameAssignment.length ? sameAssignment : trips.filter((t) =>
          t.status === 'mo' && t.route_id === route.id && t.direction === route.dir && !matched.has(t.id)
          && ((!!v && t.vehicle_id === v.id) || (!!e && lai1(t.id) === e.id)));
        if (assignmentMatches.length > 1 || (tripToCancel && assignmentMatches.some((t) => t.id !== tripToCancel!.id))) {
          throw new Error(`${label}: Vexere Hủy nhưng xe/lái khớp nhiều chuyến TMS; cần mã chuyến ổn định, không ghép gần nhất.`);
        }
        if (!tripToCancel && !huyMatches[0] && assignmentMatches.length === 1) tripToCancel = assignmentMatches[0];
      }
      if (tripToCancel) {
        explicitCancelled.add(tripToCancel.id);
        matched.add(tripToCancel.id);
        // Hủy là trạng thái chuyến; vẫn áp dụng giờ/xe/lái từ nguồn trước khi soft-cancel.
        // Trường phân công trống trên dòng Hủy không xóa dấu vết phân công đã có.
        cancelledRows.push({ trip: tripToCancel, veh: v?.id ?? tripToCancel.vehicle_id,
          drv: e?.id ?? lai1(tripToCancel.id), time: it.gio, label });
      } else if (huyMatches[0]) {
        const currentDriver = lai1(huyMatches[0].id);
        if (hhmm(huyMatches[0].depart_at) !== it.gio
          || (!!v && v.id !== huyMatches[0].vehicle_id)
          || (!!e && e.id !== currentDriver)) {
          throw new Error(`${label}: chuyến đã Hủy trong TMS nhưng giờ/xe/lái khác snapshot Vexere; cần Vexere mở lại hoặc mã chuyến ổn định để đồng bộ đúng. Dừng toàn bộ ngày, không bỏ qua xung đột.`);
        }
        matched.add(huyMatches[0].id);
      } else {
        throw new Error(`${label}: Vexere ghi Hủy nhưng TMS không có chuyến trùng giờ/xe/lái duy nhất; cần mã chuyến ổn định. Dừng toàn bộ ngày, không ghép gần nhất.`);
      }
      continue;
    }
    // Chỉ coi là chưa phân công khi snapshot Vexere có nhãn xác nhận rõ.
    // Nếu chỉ thiếu một trong hai, không tự hủy và không tự thay đổi phân công còn lại.
    const hasVehicle = !!it.bks.trim();
    const hasDriver = !!it.lai.trim();
    if (!hasVehicle && it.xacNhanChuaXe !== true) throw new Error(`${label}: không có biển số nhưng VeXeRe chưa xác nhận "Chưa xếp xe". Dừng toàn bộ ngày.`);
    if (!hasDriver && it.xacNhanChuaLai !== true) throw new Error(`${label}: không có lái xe nhưng VeXeRe chưa xác nhận "Chưa xếp lái". Dừng toàn bộ ngày.`);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    if (it.lai && !e) throw new Error(`${label}: lái xe ${it.lai} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    // Khi giờ Vexere thay đổi, chỉ được nhận diện lại chuyến bằng phân công nguồn
    // (xe hoặc lái) nếu đúng duy nhất một chuyến cùng tuyến/ngày. Không dùng giờ gần nhất.
    const sameAssignment = trips.filter((t) => (t.status === 'mo' || t.status === 'huy')
      && t.route_id === route.id && t.direction === route.dir && !matched.has(t.id)
      && !!v && !!e && t.vehicle_id === v.id && lai1(t.id) === e.id);
    const assignmentMatches = sameAssignment.length ? sameAssignment : trips.filter((t) => (t.status === 'mo' || t.status === 'huy')
      && t.route_id === route.id && t.direction === route.dir && !matched.has(t.id)
      && ((!!v && t.vehicle_id === v.id) || (!!e && lai1(t.id) === e.id)));
    if (mo) {
      if (sameAssignment.some((t) => t.id !== mo.id)) {
        throw new Error(`${label}: giờ khớp một chuyến nhưng xe/lái lại khớp chuyến khác; định danh mơ hồ, dừng toàn bộ ngày.`);
      }
      matched.add(mo.id);
      hits.push({ trip: mo, veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      continue;
    }
    if (huyMatches[0]) {
      if (assignmentMatches.some((t) => t.id !== huyMatches[0].id)) throw new Error(`${label}: có chuyến Hủy đúng giờ và chuyến khác khớp xe/lái; không thể xác định duy nhất.`);
      matched.add(huyMatches[0].id);
      reopens.push({ trip: huyMatches[0], veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      continue;
    }
    if (assignmentMatches.length > 1) {
      throw new Error(`${label}: giờ đã đổi nhưng xe/lái khớp ${assignmentMatches.length} chuyến TMS; cần mã chuyến ổn định, không ghép gần nhất.`);
    }
    if (assignmentMatches.length === 1) {
      const trip = assignmentMatches[0];
      matched.add(trip.id);
      if (trip.status === 'huy') reopens.push({ trip, veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      else hits.push({ trip, veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      continue;
    }
    adds.push({ route, time: it.gio, veh: v?.id ?? null, drv: e?.id ?? null, label });
  }
  // Nhóm chuyến còn dư sau khi khớp chính xác tuyến/chiều/giờ.
  const nhom = new Map<string, { trips: Trip[]; adds: typeof adds }>();
  for (const t of trips) {
    // Dòng thiếu phân công đã khớp chính xác giờ, không phải chuyến dư
    // cần suy đoán danh tính khi nguồn đồng thời có thêm chuyến mới.
    if ((t.status !== 'mo' && t.status !== 'huy') || matched.has(t.id) || !seenRoutes.has(`${t.route_id}|${t.direction}`)) continue;
    const k = `${t.route_id}|${t.direction}`;
    const g = nhom.get(k) ?? { trips: [], adds: [] };
    g.trips.push(t);
    nhom.set(k, g);
  }
  for (const a of adds) nhom.get(`${a.route.id}|${a.route.dir}`)?.adds.push(a);

  // VeXeRe không cung cấp khóa định danh chuyến ổn định trong snapshot hiện tại.
  // Vì vậy chỉ được ghép theo khóa chính xác tuyến/chiều/giờ ở phần trên.
  // Nếu còn chuyến TMS và chuyến VeXeRe lệch giờ trong cùng nhóm, không thể biết
  // đó là đổi giờ hay chuyến mới: dừng toàn bộ ngày, tuyệt đối không ghép gần nhất.
  for (const [groupKey, g] of nhom) {
    if (g.trips.length > 0 && g.adds.length > 0) {
      const [routeId, direction] = groupKey.split('|');
      const routeLabel = routeName(routeId, direction as Dir);
      throw new Error(`Không xác định được danh tính chuyến ở tuyến/chiều ${routeLabel}: TMS còn ${g.trips.length} chuyến chưa khớp giờ và VeXeRe có ${g.adds.length} chuyến chưa khớp. Không có mã chuyến ổn định để xác nhận đổi giờ hay chuyến mới; đã dừng trước khi ghi dữ liệu.`);
    }
  }

  // Chỉ trạng thái Hủy tường minh từ Vexere mới được đưa vào danh sách hủy.
  // Chuyến vắng khỏi snapshot không được suy diễn thành hủy.
  const missingCandidates = trips.filter((t) =>
    t.status === 'mo' && explicitCancelled.has(t.id));
  const missing: Trip[] = [];
  for (const t of missingCandidates) {
    const label = `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`;
    // Đây là chỉ thị rõ ràng từ Vexere; cập nhật trạng thái kể cả chuyến có vé/hàng/xuất bến.
    // Backend giữ nguyên vé, ghế, thanh toán, phiếu gửi và lịch sử.
    missing.push(t);
  }

  const plan: PlanRow[] = [];

  // Vexere xác nhận chuyến đã hủy nay hoạt động: mở lại cùng trip_id,
  // không xóa vé/phiếu gửi/lịch sử; backend kiểm soát quyền và giữ nguyên bản ghi.
  const reopenEligible: typeof reopens = [...reopens];

  // Bước 3: mọi chuyến khớp duy nhất theo khóa tuyến/chiều/giờ đều theo lịch Vexere,
  // kể cả chuyến có vé/phiếu gửi hoặc đã xuất bến; DB giữ nguyên các bản ghi liên quan.
  for (const h of hits) {
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh;
    const newD = h.drv;
    const timeChanged = hhmm(h.trip.depart_at) !== h.time;
    let depart_at: string | undefined, arrive_at: string | undefined;
    if (timeChanged) {
      const sourceDepart = new Date(`${ngay}T${h.time}:00+07:00`);
      const durationMs = Date.parse(h.trip.arrive_at) - Date.parse(h.trip.depart_at);
      if (!Number.isFinite(sourceDepart.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`${h.label}: không xác định được thời lượng chuyến cũ để cập nhật giờ an toàn; dừng toàn bộ ngày.`);
      }
      depart_at = sourceDepart.toISOString();
      arrive_at = new Date(sourceDepart.getTime() + durationMs).toISOString();
    }
    const unchanged = newV === curV && newD === curD && !timeChanged;
    if (unchanged) out.da_co++;
    const overwrite = newV !== curV || newD !== curD;
    plan.push({ trip_id: h.trip.id, vehicle_id: newV, driver1: newD, ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      expected_departed_at: h.trip.departed_at ?? null,
      label: h.label, kind: 'hit', overwrite, unchanged, timeChanged });
  }

  // Chuẩn bị toàn bộ thao tác; không ghi từng RPC riêng lẻ.
  const reopenIds = reopenEligible.map((r) => r.trip.id);
  for (const r of reopenEligible) {
    const timeChanged = hhmm(r.trip.depart_at) !== r.time;
    let depart_at: string | undefined, arrive_at: string | undefined;
    if (timeChanged) {
      const sourceDepart = new Date(`${ngay}T${r.time}:00+07:00`);
      const durationMs = Date.parse(r.trip.arrive_at) - Date.parse(r.trip.depart_at);
      if (!Number.isFinite(sourceDepart.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`${r.label}: không xác định được thời lượng chuyến đã hủy để mở lại an toàn; dừng toàn bộ ngày.`);
      }
      depart_at = sourceDepart.toISOString();
      arrive_at = new Date(sourceDepart.getTime() + durationMs).toISOString();
    }
    plan.push({ trip_id: r.trip.id, vehicle_id: r.veh, driver1: r.drv,
      ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      expected_departed_at: r.trip.departed_at ?? null,
      label: r.label, kind: 'mo_lai', overwrite: false, timeChanged });
  }
  const addPayload = adds.map((a) => ({
    route_id: a.route.id,
    direction: a.route.dir,
    depart_time: a.time,
    vehicle_id: a.veh,
    driver1: a.drv,
    note: null,
  }));
  // Gửi cả dòng null/null: Vexere có thể gỡ cả xe và lái nhưng vẫn giữ chuyến hoạt động.
  for (const r of cancelledRows) {
    const timeChanged = hhmm(r.trip.depart_at) !== r.time;
    let depart_at: string | undefined, arrive_at: string | undefined;
    if (timeChanged) {
      const sourceDepart = new Date(`${ngay}T${r.time}:00+07:00`);
      const durationMs = Date.parse(r.trip.arrive_at) - Date.parse(r.trip.depart_at);
      if (!Number.isFinite(sourceDepart.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`${r.label}: không xác định được thời lượng chuyến bị hủy; dừng toàn bộ ngày.`);
      }
      depart_at = sourceDepart.toISOString();
      arrive_at = new Date(sourceDepart.getTime() + durationMs).toISOString();
    }
    const overwrite = r.veh !== r.trip.vehicle_id || r.drv !== lai1(r.trip.id);
    plan.push({ trip_id: r.trip.id, vehicle_id: r.veh, driver1: r.drv,
      ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      cancel_after_assignment: true, expected_departed_at: r.trip.departed_at ?? null,
      label: r.label, kind: 'hit', overwrite, unchanged: !overwrite && !timeChanged, timeChanged });
  }
  const rows = plan;
  const cancelIds = missing.map((t) => t.id);

  // Một RPC = một transaction DB cho toàn bộ ngày. Bất kỳ lỗi nào phải rollback mọi thao tác.
  try {
    const result = await db.rpc<{
      service_date: string;
      created_trip_ids: string[];
      reopened_trip_ids: string[];
      cancelled_trip_ids: string[];
      assignment_results: { trip_id: string; ok: boolean; warnings?: string[]; error?: string }[];
      atomic: boolean;
    }>('sync_vexere_day', {
      p_service_date: ngay,
      p_reopen_ids: reopenIds,
      p_adds: addPayload,
      p_rows: rows.map(({ trip_id, vehicle_id, driver1, depart_at, arrive_at, cancel_after_assignment }) => ({ trip_id, vehicle_id, driver1, ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}), ...(cancel_after_assignment ? { cancel_after_assignment: true } : {}) })),
      p_cancel_ids: cancelIds,
    });
    if (!result?.atomic || result.service_date !== ngay) {
      throw new Error('RPC không xác nhận đúng ngày hoặc không xác nhận tính nguyên tử.');
    }
    out.mo_lai = result.reopened_trip_ids?.length ?? 0;
    const cancelledIds = new Set(result.cancelled_trip_ids ?? []);
    out.moi = (result.created_trip_ids ?? []).filter((id) => !cancelledIds.has(id)).length;
    out.huy = missing.filter((t) => cancelledIds.has(t.id))
      .map((t) => `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`);
    for (const assigned of result.assignment_results ?? []) {
      if (!assigned.ok) throw new Error(`RPC trả về dòng xếp xe/lái lỗi: ${assigned.error ?? assigned.trip_id}`);
      const p = rows.find((a) => a.trip_id === assigned.trip_id);
      const planRow = plan.find((a) => a.trip_id === assigned.trip_id);
      if (assigned.warnings?.length) {
        out.canh_bao.push(`${planRow?.label ?? assigned.trip_id}: ${assigned.warnings.join('; ')}`);
      }
      if (planRow?.timeChanged) out.doi_gio++;
      if (p?.kind === 'hit' && planRow) {
        if (planRow.overwrite) out.cap_nhat++;
        else if (!planRow.unchanged && !planRow.timeChanged) out.bo_sung++;
      }
    }
  } catch (err) {
    // SQLSTATE là lỗi CSDL đã trả lời rõ; transaction của RPC đã rollback.
    // Chỉ lỗi mạng/mất phản hồi mới cần đọc lại để xác định liệu DB đã commit hay chưa.
    const code = typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
    if (/^[0-9A-Z]{5}$/.test(code)) {
      out.loi.push(`Đồng bộ ngày ${ngay} bị CSDL từ chối (SQLSTATE ${code}); giao dịch đã rollback toàn bộ ngày: ${msg(err)}. Không có thay đổi nào được xác nhận.`);
      return out;
    }
    out.loi.push(`Không xác nhận được kết quả đồng bộ ngày ${ngay}: ${msg(err)}. Hãy tải lại dữ liệu và kiểm tra trước khi thử lại; giao dịch có thể đã được ghi.`);
  }

  // Đọc lại dữ liệu TMS sau khi áp dụng để xác minh lịch thực tế, không suy ra thành công từ RPC.
  try {
    const readBackTrips = await db.select<Trip>('trips', 'id, route_id, direction, depart_at, arrive_at, vehicle_id, status, cancel_reason, departed_at', { service_date: ngay });
    // Đọc cả tổ lái active/inactive để xác minh chuyến Hủy mà không làm mất dấu vết tài xế.
    const readBackCrew = await db.select<Crew>('trip_crew', 'trip_id, staff_id, active', { role: 'lai_xe_1' });
    const parityErrors: string[] = [];
    for (const it of items) {
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const matches = readBackTrips.filter((t) => t.route_id === route.id
        && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
      if (matches.length !== 1) {
        parityErrors.push(`${it.gio} ${it.tuyen}: TMS có ${matches.length} chuyến, yêu cầu đúng 1`);
        continue;
      }
      const trip = matches[0]!;
      const initialTrip = [...trips, ...gone].find((t) => t.id === trip.id);
      const planRow = plan.find((p) => p.trip_id === trip.id);
      const expectedDepartedAt = planRow?.expected_departed_at ?? initialTrip?.departed_at ?? null;
      const departureHistoryOk = expectedDepartedAt === null
        ? trip.departed_at === null
        : !!trip.departed_at && Date.parse(trip.departed_at) === Date.parse(expectedDepartedAt);
      if (!departureHistoryOk) parityErrors.push(`${it.gio} ${it.tuyen}: lịch sử xuất bến thực tế đã bị thay đổi`);
      if (hhmm(trip.depart_at) !== it.gio) parityErrors.push(`${it.gio} ${it.tuyen}: giờ khởi hành sau đồng bộ không khớp Vexere`);
      if (planRow?.arrive_at && Date.parse(trip.arrive_at) !== Date.parse(planRow.arrive_at)) {
        parityErrors.push(`${it.gio} ${it.tuyen}: giờ đến kế hoạch không được lưu đúng`);
      }
      const vehicle = it.bks ? findVeh(it.bks) : null;
      const driver = it.lai ? findEmp(it.lai) : null;
      const expectedVehicle = it.xacNhanHuy && !it.bks ? initialTrip?.vehicle_id ?? null : vehicle?.id ?? null;
      const expectedDriver = it.xacNhanHuy && !it.lai ? (initialTrip ? lai1(initialTrip.id) : null) : driver?.id ?? null;
      if (trip.vehicle_id !== expectedVehicle) parityErrors.push(`${it.gio} ${it.tuyen}: xe sau đồng bộ không khớp Vexere`);
      const expectedCrewActive = trip.status !== 'huy';
      const hasExpectedDriver = expectedDriver === null
        ? !readBackCrew.some((x) => x.trip_id === trip.id && x.active === expectedCrewActive)
        : readBackCrew.some((x) => x.trip_id === trip.id && x.staff_id === expectedDriver && x.active === expectedCrewActive);
      if (!hasExpectedDriver) parityErrors.push(`${it.gio} ${it.tuyen}: lái xe sau đồng bộ không khớp Vexere hoặc dấu vết Hủy`);
      if (it.xacNhanHuy && trip.status !== 'huy') parityErrors.push(`${it.gio} ${it.tuyen}: Vexere xác nhận Hủy nhưng TMS chưa hủy chuyến`);
      if (!it.xacNhanHuy && trip.status !== 'mo') parityErrors.push(`${it.gio} ${it.tuyen}: chuyến đang hoạt động trên Vexere nhưng TMS chưa mở`);
    }
    // Xung đột xe/lái do chính snapshot Vexere được ghi đúng theo nguồn;
    // không tự đổi chuyến khác để nhường tài nguyên, chỉ phát cảnh báo cho điều hành.
    const touchedIds = new Set([...plan.map((p) => p.trip_id), ...(result.created_trip_ids ?? [])]);
    const activeDriverByTrip = new Map(readBackCrew.filter((x) => x.active).map((x) => [x.trip_id, x.staff_id]));
    const overlapWarnings = new Set<string>();
    for (let i = 0; i < readBackTrips.length; i++) {
      const a = readBackTrips[i]!;
      if (a.status !== 'mo') continue;
      const aStart = Date.parse(a.depart_at), aEnd = Date.parse(a.arrive_at);
      if (!Number.isFinite(aStart) || !Number.isFinite(aEnd) || aEnd <= aStart) continue;
      for (let j = i + 1; j < readBackTrips.length; j++) {
        const b = readBackTrips[j]!;
        if (b.status !== 'mo' || (!touchedIds.has(a.id) && !touchedIds.has(b.id))) continue;
        const bStart = Date.parse(b.depart_at), bEnd = Date.parse(b.arrive_at);
        if (!Number.isFinite(bStart) || !Number.isFinite(bEnd) || bEnd <= bStart
          || aStart >= bEnd || bStart >= aEnd) continue;
        const aLabel = `${hhmm(a.depart_at)} ${routeName(a.route_id, a.direction)}`;
        const bLabel = `${hhmm(b.depart_at)} ${routeName(b.route_id, b.direction)}`;
        if (a.vehicle_id && a.vehicle_id === b.vehicle_id) {
          const plate = vehicles.find((v) => v.id === a.vehicle_id)?.plate ?? a.vehicle_id;
          overlapWarnings.add(`Xe ${plate} trùng giờ giữa ${aLabel} và ${bLabel}; lịch Vexere đã được áp dụng, không tự đổi chuyến khác.`);
        }
        const aDriver = activeDriverByTrip.get(a.id), bDriver = activeDriverByTrip.get(b.id);
        if (aDriver && aDriver === bDriver) {
          const name = staff.find((s) => s.id === aDriver)?.full_name ?? aDriver;
          overlapWarnings.add(`Lái xe ${name} trùng giờ giữa ${aLabel} và ${bLabel}; lịch Vexere đã được áp dụng, cần điều hành xử lý.`);
        }
      }
    }
    out.canh_bao.push(...overlapWarnings);
    // Không đánh lỗi hoặc hủy chuyến chỉ vì không xuất hiện trong snapshot; nguồn có thể phân trang/ẩn dòng.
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
  if (r.huy.length) parts.push(`cập nhật Hủy theo trạng thái Vexere cho ${r.huy.length} chuyến; vé và dữ liệu giao dịch vẫn được giữ: ${r.huy.slice(0, 5).join('; ')}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuyến được giữ nguyên do snapshot không có chỉ thị trạng thái Hủy tường minh: ${r.giu_ve.slice(0, 5).join('; ')}`);
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuyến cần sửa tay (chưa thay đổi): ${r.can_sua.slice(0, 5).join('; ')}`);
  if (r.canh_bao.length) parts.push(`CẢNH BÁO vận hành (lịch Vexere đã được áp dụng): ${r.canh_bao.slice(0, 5).join('; ')}`);
  if (r.khong_khop.length) parts.push(`${r.khong_khop.length} dòng không khớp trong app: ${r.khong_khop.slice(0, 5).join('; ')}`);
  if (r.loi.length) parts.push(`${r.loi.length} lỗi: ${r.loi.slice(0, 3).join('; ')}`);
  return parts.join('. ') + '.';
}
