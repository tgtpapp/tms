// Đồng bộ lịch từ bảng Vexere đọc được trên tab (dùng chung cho chat trên web và tiện ích trên máy văn phòng).
// Vexere là nguồn chuẩn duy nhất cho lịch và phân công; chỉ áp dụng khi snapshot, định danh,
// ánh xạ tuyến/xe/lái và tenant đã được xác minh đầy đủ:
//  - chuyến mới, giờ, xe, lái và trạng thái được áp dụng theo Vexere;
//  - xung đột xe/lái/khung giờ được ghi vào vexere_assignment_conflicts, KHÔNG chặn phân công nguồn;
//  - không tự gỡ phân công của chuyến ngoài batch để che xung đột;
//  - không có ID ổn định và không thể ghép duy nhất: BLOCKED dòng mơ hồ, tuyệt đối không đoán;
//  - vé, ghế, hành khách, thanh toán, công nợ, phiếu gửi và lịch sử luôn được bảo toàn;
//  - snapshot lỗi định dạng, sai ngày, thiếu dữ liệu xác minh hoặc sai tenant vẫn phải từ chối.
// Không tạo tuyến / xe / lái mới. Snapshot sai cấu trúc/identity/tenant rollback nguyên tử; lỗi phân công riêng lẻ được cô lập theo chuyến.
// File này không dùng DOM hay supabase-js nên tiện ích đóng gói lại được: npm run build:ext (xem extension/vexere-tab-reader/README.md).

import { parseVexere, plateKey, norm, routeKey } from './scheduleImport';
import { dirName, type Dir } from './routes';
import { matchesVexereCrewSnapshot } from './vexereCrewParity';

/** Adapter dữ liệu: web dùng supabase-js, tiện ích dùng REST với token đăng nhập. */
export interface TabImportDb {
  select<T>(table: string, cols: string, eq: Record<string, string | number | boolean | string[]>): Promise<T[]>;
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
}

/** Lý do ghi khi hủy tự động chuyến không có trong lịch Vexere (để nhận diện và ẩn khỏi Điều hành) */
export const HUY_TU_VEXERE = 'Không có trong lịch Vexere (thiếu xe hoặc lái; đồng bộ nguồn chuẩn)';
/** Lý do của bản tiện ích cũ (trước khi đổi chữ): vẫn nhận diện để ẩn các chuyến đã hủy tự động từ trước */
export const HUY_TU_VEXERE_CU = 'Không có tài xế trên lịch Vexere';
/** Chuyến đã hủy tự động theo lịch Vexere (kể cả lý do của bản cũ): Điều hành không hiện */
export const isHuyTuVexere = (t: { status: string; cancel_reason?: string | null }) => {
  const lyDo = t.cancel_reason ?? '';
  return t.status === 'huy' && (lyDo.startsWith('Không có trong lịch Vexere') || lyDo.startsWith(HUY_TU_VEXERE_CU));
};

export interface TabImportResult {
  ngay: string;
  khong_huy?: boolean;  // ngày tương lai: snapshot có thể chưa đầy đủ, không hủy chuyến chỉ vì vắng khỏi snapshot
  moi: number;          // chuyến mới đã tạo
  mo_lai: number;       // chuyến đã hủy tự động nhưng Vexere lại có: đã mở lại
  da_co: number;        // chuyến đã có, khớp hoàn toàn: bỏ qua
  bo_sung: number;      // chuyến đã có, còn trống xe / lái: đã điền theo Vexere
  cap_nhat: number;     // chuyến đã có, xe / lái khác Vexere: đã cập nhật theo Vexere
  doi_gio: number;      // chuyến đổi giờ theo Vexere (giữ vé, giữ lịch sử)
  can_sua: string[];    // chuyến đã hủy có vé mà Vexere có lại, hoặc chuyến không đổi được: chỉ báo
  khong_khop: string[]; // dòng không khớp tuyến / xe / lái trong app: nhập tay
  loi: string[];        // lỗi khi ghi dữ liệu
  partial_success?: boolean; // một số chuyến lỗi riêng, các chuyến hợp lệ vẫn đã cập nhật
  huy: string[];        // chuyến không còn trên Vexere, chưa có vé: đã hủy
  giu_ve: string[];     // chuyến không còn trên Vexere nhưng đã có vé: giữ nguyên
}

interface Route { id: string; name: string; name_ve: string | null }
interface Trip { id: string; route_id: string; direction: Dir; depart_at: string; arrive_at: string; vehicle_id: string | null; status: string; cancel_reason?: string | null; departed_at?: string | null; edit_unlocked_at?: string | null }
interface Veh { id: string; plate: string }
interface Staff { id: string; full_name: string; position: string }
interface Crew { trip_id: string; staff_id: string; role: string }

interface Opt { id: string; dir: Dir; k: string }
interface PlanRow { trip_id: string; route_id: string; direction: Dir; vehicle_id: string | null; driver1: string | null; depart_at?: string; arrive_at?: string; label: string; kind: 'hit' | 'mo_lai' | 'them'; overwrite: boolean; unchanged?: boolean }

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Giờ Vexere (HH:MM) của ngày ngay → thời điểm ISO giờ Việt Nam (không có giờ mùa hè) */

/** Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd */
export const todayVn = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

/**
 * today: ngày cần ghi khi dòng Vexere không có ngày (ngày đang đọc).
 * huyChuyenCon: chỉ áp dụng cho hôm nay/quá khứ; ngày tương lai luôn không hủy chuyến chỉ vì vắng snapshot. Chuyến hiện rõ nhưng thiếu cả xe/lái vẫn xét riêng và chỉ hủy khi chưa có vé, chưa xuất bến.
 */
export async function importNewTrips(text: string, db: TabImportDb, today: string, tuyChon: { huyChuyenCon?: boolean; requireDateMatch?: boolean; verifiedDate?: string } = {}): Promise<TabImportResult> {
  const ngayTuongLai = today > todayVn();
  const huyChuyenCon = ngayTuongLai ? false : (tuyChon.huyChuyenCon ?? true);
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
  const out: TabImportResult = { ngay, khong_huy: !huyChuyenCon, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, doi_gio: 0, can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [], partial_success: false };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);


  const [routes, trips, vehicles, staff] = await Promise.all([
    db.select<Route>('routes', 'id, name, name_ve', {}),
    db.select<Trip>('trips', 'id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at, edit_unlocked_at', { service_date: ngay }),
    db.select<Veh>('vehicles', 'id, plate', {}),
    db.select<Staff>('staff_members', 'id, full_name, position', {}),
  ]);
  // Chỉ đọc tổ lái đang hoạt động của các chuyến trong ngày đồng bộ.
  // Không quét toàn bộ tổ lái tenant; bộ lọc trip_id dùng cùng adapter với bước read-back.
  const crew = trips.length
    ? await db.select<Crew>('trip_crew', 'trip_id, staff_id, role', {
        active: true,
        trip_id: trips.map((trip) => trip.id),
      })
    : [];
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
  // Vexere là nguồn chuẩn về phân công: position nội bộ TMS không được phủ quyết
  // người lái do nguồn xác nhận. Chỉ yêu cầu tên khớp chính xác duy nhất trong tenant.
  const findEmp = (n: string) => {
    if (!n) return null;
    const matches = staff.filter((s) => norm(s.full_name) === norm(n));
    return matches.length === 1 ? matches[0]! : null;
  };
  const lai1 = (tripId: string) => crew.find((c) => c.trip_id === tripId && c.role === 'lai_xe_1')?.staff_id ?? null;
  const routeName = (routeId: string, d: Dir) => dirName(routes.find((x) => x.id === routeId), d);

  // Bước 1: chỉ đồng bộ các tuyến ánh xạ được; tuyến chưa cấu hình không được làm
  // chặn các tuyến hợp lệ khác và tuyệt đối không bị dùng để hủy chuyến TMS.
  const unknownRoutes = new Set<string>();
  for (const name of [...P.routeNames, ...items.map((x) => x.tuyen), ...(P.cancelledItems ?? []).map((x) => x.tuyen)]) {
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
  // Parser giữ riêng các dòng Hủy để đồng bộ đúng cả ngày tương lai.
  // Chỉ ghép theo tuyến/chiều/giờ chính xác; không suy đoán chuyến gần nhất.
  const explicitCancelIds = new Set<string>();
  for (const cancelled of P.cancelledItems ?? []) {
    const route = findRoute(cancelled.tuyen);
    if (!route) continue;
    // Explicit cancellation rows are part of the verified source scope too,
    // even when the snapshot contains no active trip rows for this route.
    seenRoutes.add(`${route.id}|${route.dir}`);
    const matches = trips.filter((t) => t.route_id === route.id && t.direction === route.dir
      && hhmm(t.depart_at) === cancelled.gio && (t.status === 'mo' || t.status === 'huy'));
    if (matches.length > 1) throw new Error(`Dòng Hủy ${cancelled.gio} ${cancelled.tuyen} khớp nhiều chuyến TMS; không thể xác định duy nhất.`);
    if (matches[0]?.status === 'mo') explicitCancelIds.add(matches[0].id);
  }
  const matched = new Set<string>();
  const hits: { trip: Trip; veh: string | null; drv: string | null; label: string; depart_at?: string; arrive_at?: string }[] = [];
  const reopens: { trip: Trip; veh: string | null; drv: string | null; label: string; depart_at?: string; arrive_at?: string }[] = [];
  const adds: { route: Opt; time: string; veh: string | null; drv: string | null; label: string }[] = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    seenRoutes.add(`${route.id}|${route.dir}`);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    if (it.lai && !e) throw new Error(`${label}: lái xe ${it.lai} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    const cung = (t: Trip) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio;
    const moMatches = trips.filter((t) => cung(t) && t.status === 'mo');
    const huyMatches = trips.filter((t) => cung(t) && t.status === 'huy');
    if (moMatches.length + huyMatches.length > 1) throw new Error(`${label}: TMS có nhiều chuyến trùng giờ; dừng đồng bộ để tránh ghép/hủy nhầm.`);
    const mo = moMatches[0];
    if (mo) {
      matched.add(mo.id);
      // Vexere là nguồn chuẩn: xe/lái trống cũng là giá trị nguồn, phải gỡ phân công cũ.
      hits.push({ trip: mo, veh: v?.id ?? null, drv: e?.id ?? null, label });
      continue;
    }
    const huy = huyMatches[0];
    if (huy) {
      // Nguồn Vexere đã có lại chuyến: mở lại và áp đúng cả trường xe/lái trống.
      reopens.push({ trip: huy, veh: v?.id ?? null, drv: e?.id ?? null, label });
      continue;
    }
    // Chuyến mới được tạo theo lịch Vexere kể cả khi nguồn chưa xếp xe hoặc lái.
    adds.push({ route, time: it.gio, veh: v?.id ?? null, drv: e?.id ?? null, label });
  }
  // Nhóm chuyến còn dư sau khi khớp chính xác tuyến/chiều/giờ.
  const nhom = new Map<string, { trips: Trip[]; adds: typeof adds }>();
  for (const t of trips) {
    // Dòng thiếu phân công đã khớp chính xác giờ, không phải chuyến dư
    // cần suy đoán danh tính khi nguồn đồng thời có thêm chuyến mới.
    if (!['mo', 'huy'].includes(t.status) || matched.has(t.id) || explicitCancelIds.has(t.id) || !seenRoutes.has(`${t.route_id}|${t.direction}`)) continue;
    const k = `${t.route_id}|${t.direction}`;
    const g = nhom.get(k) ?? { trips: [], adds: [] };
    g.trips.push(t);
    nhom.set(k, g);
  }
  for (const a of adds) nhom.get(`${a.route.id}|${a.route.dir}`)?.adds.push(a);

  // Không có ID chuyến ổn định trong snapshot: chỉ ghép đổi giờ khi đúng một
  // chuyến TMS còn dư và đúng một chuyến Vexere mới trong cùng tuyến/chiều.
  // Trường hợp nhiều ứng viên vẫn BLOCKED, tuyệt đối không ghép gần nhất.
  for (const [groupKey, g] of nhom) {
    if (g.trips.length > 0 && g.adds.length > 0) {
      const [routeId, direction] = groupKey.split('|');
      const routeLabel = routeName(routeId, direction as Dir);
      if (g.trips.length !== 1 || g.adds.length !== 1) {
        throw new Error(`Không xác định duy nhất chuyến đổi giờ ở tuyến/chiều ${routeLabel}: TMS còn ${g.trips.length}, Vexere có ${g.adds.length} ứng viên. Không ghép gần nhất.`);
      }
      const oldTrip = g.trips[0]!;
      const sourceTrip = g.adds[0]!;
      const durationMs = new Date(oldTrip.arrive_at).getTime() - new Date(oldTrip.depart_at).getTime();
      if (!Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`Không xác minh được thời lượng chuyến cũ để cập nhật giờ Vexere: ${sourceTrip.label}`);
      }
      const depart = new Date(`${ngay}T${sourceTrip.time}:00+07:00`);
      if (Number.isNaN(depart.getTime())) throw new Error(`Giờ Vexere không hợp lệ: ${sourceTrip.label}`);
      const changedTime = {
        depart_at: depart.toISOString(),
        arrive_at: new Date(depart.getTime() + durationMs).toISOString(),
      };
      if (oldTrip.status === 'huy') {
        reopens.push({ trip: oldTrip, veh: sourceTrip.veh, drv: sourceTrip.drv, label: sourceTrip.label, ...changedTime });
      } else {
        hits.push({ trip: oldTrip, veh: sourceTrip.veh, drv: sourceTrip.drv, label: sourceTrip.label, ...changedTime });
        matched.add(oldTrip.id);
      }
      const addIndex = adds.indexOf(sourceTrip);
      if (addIndex >= 0) adds.splice(addIndex, 1);
      out.doi_gio++;
    }
  }

  // Snapshot đầy đủ của ngày là nguồn chuẩn; chuyến không còn trong các tuyến đã đọc
  // được đưa vào danh sách hủy mềm theo nguồn, không xóa vé/ghế/giao dịch/lịch sử.
  const missingCandidates = trips.filter((t) =>
    t.status === 'mo' && seenRoutes.has(`${t.route_id}|${t.direction}`) && !matched.has(t.id)
      && (huyChuyenCon || explicitCancelIds.has(t.id)));
  const missing: Trip[] = [];
  for (const t of missingCandidates) {
    // Hủy mềm chỉ đổi trạng thái và gỡ phân công; không sửa hoặc xóa vé, ghế, tiền, phiếu gửi.
    missing.push(t);
  }

  const plan: PlanRow[] = [];

  // Chuyến Vexere mở lại luôn được mở lại, kể cả đã qua giờ/có vé; chỉ đổi trạng thái chuyến.
  const reopenEligible = reopens;

  // Bước 3: gửi toàn bộ chuyến đang mở khớp chính xác tuyến/chiều/giờ vào cùng batch.
  // DB ghi cảnh báo sơ đồ ghế nếu xe nguồn không tương thích; vẫn áp dụng xe Vexere và giữ nguyên vé.
  for (const h of hits) {
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh;
    const newD = h.drv;
    const hasUnprovidedCrew = crew.some((x) => x.trip_id === h.trip.id && !!x.role && x.role !== 'lai_xe_1');
    const unchanged = newV === curV && newD === curD && !hasUnprovidedCrew;
    if (unchanged) out.da_co++;
    const overwrite = (!!curV && newV !== curV) || (!!curD && newD !== curD);
    // Gửi toàn bộ chuyến được phân công trong snapshot, kể cả chuyến không đổi.
    // RPC giải phóng phân công cũ của cả lô trước khi áp dụng trạng thái cuối.
    plan.push({ trip_id: h.trip.id, route_id: h.trip.route_id, direction: h.trip.direction, vehicle_id: newV, driver1: newD, depart_at: h.depart_at ?? h.trip.depart_at, arrive_at: h.arrive_at ?? h.trip.arrive_at, label: h.label, kind: 'hit', overwrite, unchanged });
  }

  // Chuẩn bị toàn bộ thao tác; không ghi từng RPC riêng lẻ.
  const reopenIds = reopenEligible.map((r) => r.trip.id);
  for (const r of reopenEligible) {
    plan.push({ trip_id: r.trip.id, route_id: r.trip.route_id, direction: r.trip.direction, vehicle_id: r.veh, driver1: r.drv, depart_at: r.depart_at ?? r.trip.depart_at, arrive_at: r.arrive_at ?? r.trip.arrive_at, label: r.label, kind: 'mo_lai', overwrite: false });
  }
  const addPayload = adds.map((a) => ({
    route_id: a.route.id,
    direction: a.route.dir,
    depart_time: a.time,
    vehicle_id: a.veh,
    driver1: a.drv,
    note: null,
  }));
  const rows = plan;
  const cancelIds = missing.map((t) => t.id);

  // Một RPC = một transaction DB; lỗi cấu trúc/identity rollback toàn giao dịch,
  // lỗi phân công riêng lẻ chỉ giữ nguyên chuyến lỗi và vẫn commit các chuyến hợp lệ.
  const failedAssignmentIds = new Set<string>();
  try {
    const result = await db.rpc<{
      service_date: string;
      created_trip_ids: string[];
      reopened_trip_ids: string[];
      cancelled_trip_ids: string[];
      assignment_results: { trip_id: string; ok: boolean; warnings?: string[]; error?: string }[];
      atomic: boolean;
      partial_success?: boolean;
    }>('sync_vexere_day_scoped', {
      p_service_date: ngay,
      p_reopen_ids: reopenIds,
      p_adds: addPayload,
      p_rows: rows.map(({ trip_id, route_id, direction, vehicle_id, driver1, depart_at, arrive_at }) => ({
        trip_id, route_id, direction, vehicle_id, driver1,
        ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      })),
      p_cancel_ids: cancelIds,
      p_scope: [...seenRoutes].map((key) => {
        const [route_id, direction] = key.split('|');
        return { route_id, direction };
      }),
    });
    if (!result?.atomic || result.service_date !== ngay) {
      throw new Error('RPC không xác nhận đúng ngày hoặc không xác nhận tính nguyên tử.');
    }
    out.partial_success = result.partial_success ?? false;
    out.mo_lai = result.reopened_trip_ids?.length ?? 0;
    const cancelledIds = new Set(result.cancelled_trip_ids ?? []);
    out.moi = (result.created_trip_ids ?? []).filter((id) => !cancelledIds.has(id)).length;
    out.huy = [
      ...missing.filter((t) => cancelledIds.has(t.id)).map((t) => `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`),

    ];
    for (const assigned of result.assignment_results ?? []) {
      if (!assigned.ok) {
        failedAssignmentIds.add(assigned.trip_id);
        out.loi.push(`Vexere chưa áp dụng được chuyến ${assigned.trip_id}; phân công cũ của chuyến này được giữ nguyên: ${assigned.error ?? 'lỗi không xác định'}`);
        continue;
      }
      const p = rows.find((a) => a.trip_id === assigned.trip_id);
      const planRow = plan.find((a) => a.trip_id === assigned.trip_id);
      if (p?.kind === 'hit' && planRow && !planRow.unchanged) {
        if (planRow.overwrite) out.cap_nhat++;
        else out.bo_sung++;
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
    // Một truy vấn IN đọc lại tổ lái, giới hạn trong các chuyến của ngày này.
    const readBackCrew = readBackTrips.length
      ? await db.select<Crew>('trip_crew', 'trip_id, staff_id, role', {
          active: true,
          trip_id: readBackTrips.map((trip) => trip.id),
        })
      : [];
    const sourceKeys = new Set<string>();
    const parityErrors: string[] = [];
    for (const it of items) {
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const key = `${route.id}|${route.dir}|${it.gio}`;
      sourceKeys.add(key);
      
      const matches = readBackTrips.filter((t) => t.route_id === route.id
        && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
      if (matches.length !== 1) {
        parityErrors.push(`${it.gio} ${it.tuyen}: TMS có ${matches.length} chuyến, yêu cầu đúng 1`);
        continue;
      }
      const trip = matches[0]!;
      if (trip.status !== 'mo') {
        parityErrors.push(`${it.gio} ${it.tuyen}: trạng thái chuyến không khớp nguồn đang hoạt động`);
        continue;
      }
      // Lỗi ghi riêng dòng đã được báo theo assignment_results; không gắn nhầm
      // trạng thái cũ của chuyến lỗi thành lỗi toàn bộ snapshot khi đọc lại.
      if (failedAssignmentIds.has(trip.id)) continue;
      const vehicle = findVeh(it.bks);
      const driver = findEmp(it.lai);
      if (!it.bks && trip.vehicle_id !== null) parityErrors.push(`${it.gio} ${it.tuyen}: nguồn không xếp xe nhưng TMS còn xe cũ`);
      if (it.bks && vehicle && trip.vehicle_id !== vehicle.id) parityErrors.push(`${it.gio} ${it.tuyen}: sai xe sau khi ghi`);
      const activeCrew = readBackCrew.filter((x) => x.trip_id === trip.id);
      if (!matchesVexereCrewSnapshot(activeCrew, driver?.id ?? null)) {
        parityErrors.push(`${it.gio} ${it.tuyen}: tổ lái TMS không khớp chính xác phân công Vexere (kể cả lái phụ/phụ xe cũ)`);
      }
    }
    // "Chuyến thừa" chỉ là lỗi khi đồng bộ đầy đủ cả ngày (hôm nay / quá khứ):
    // VeXeRe là nguồn chuẩn cho toàn bộ ngày đó. Ngày tương lai (khong_huy) cố tình
    // giữ lại các chuyến vắng khỏi snapshot (chưa đăng đủ lịch) nên không đối chiếu mục này.
    if (huyChuyenCon) {
      for (const trip of readBackTrips.filter((t) => t.status === 'mo' && seenRoutes.has(`${t.route_id}|${t.direction}`))) {
        const key = `${trip.route_id}|${trip.direction}|${hhmm(trip.depart_at)}`;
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
  // Phân biệt rõ lỗi snapshot toàn cục với lỗi riêng từng chuyến đã được cô lập.
  const parts = r.loi.length
    ? [r.partial_success
      ? `Đồng bộ lịch ngày ${d[2]}/${d[1]}/${d[0]} ĐÃ CẬP NHẬT MỘT PHẦN theo Vexere; chuyến lỗi giữ nguyên phân công cũ`
      : `Đồng bộ lịch ngày ${d[2]}/${d[1]}/${d[0]} CHƯA HOÀN TẤT, chưa xác nhận cập nhật đầy đủ theo Vexere`]
    : [`Lịch ngày ${d[2]}/${d[1]}/${d[0]}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có`];
  if (r.mo_lai) parts.push(`mở lại ${r.mo_lai} chuyến Vexere có lại`);
  if (r.bo_sung) parts.push(`điền xe / lái cho ${r.bo_sung} chuyến chưa xếp`);
  if (r.cap_nhat) parts.push(`cập nhật xe / lái theo Vexere cho ${r.cap_nhat} chuyến`);
  if (r.huy.length) parts.push(`đã áp dụng trạng thái hủy theo Vexere cho ${r.huy.length} chuyến; vé và dữ liệu giao dịch vẫn được giữ: ${r.huy.slice(0, 5).join('; ')}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuyến có thông tin vé cần đối chiếu: ${r.giu_ve.slice(0, 5).join('; ')}`);
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuyến cần sửa tay (chưa thay đổi): ${r.can_sua.slice(0, 5).join('; ')}`);
  if (r.khong_khop.length) parts.push(`${r.khong_khop.length} dòng không khớp trong app: ${r.khong_khop.slice(0, 5).join('; ')}`);
  if (r.loi.length) parts.push(`${r.loi.length} lỗi: ${r.loi.slice(0, 3).join('; ')}`);
  return parts.join('. ') + '.';
}
