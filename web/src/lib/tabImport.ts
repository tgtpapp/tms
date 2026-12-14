// Đồng bộ lịch từ bảng Vexere đọc được trên tab (dùng chung cho chat trên web và tiện ích trên máy văn phòng).
// Vé xe rẻ (Vexere) là CHUẨN: khi bấm cập nhật, TMS đổi theo đúng Vexere, kể cả chuyến đã xuất bến hoặc đã có vé:
//  - chuyến mới trên Vexere: thêm; nếu chuyến đã hủy tự động khớp lại thì mở lại;
//  - chuyến đang mở khớp Vexere đúng giờ: cập nhật xe / lái theo Vexere (giữ xe / lái hiện có nếu Vexere để trống hoặc không có trong app);
//  - chuyến của cùng tuyến / chiều bị đổi giờ trên Vexere (số chuyến còn lại hai bên bằng nhau): dời giờ chuyến, giữ nguyên vé;
//  - xe / lái Vexere đang gán cho chuyến này mà chuyến khác cùng tuyến đang giữ chồng giờ: gỡ khỏi chuyến kia;
//  - chuyến trong tuyến đã đọc mà Vexere không còn: hủy (chuyến đã xuất bến không hủy; chuyến có vé giữ nguyên, chỉ báo).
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
  cap_nhat: number;     // chuyến đã có, xe / lái khác Vexere: đã cập nhật theo Vexere
  doi_gio: number;      // chuyến đổi giờ theo Vexere (giữ vé, giữ lịch sử)
  can_sua: string[];    // chuyến đã hủy có vé mà Vexere có lại, hoặc chuyến không đổi được: chỉ báo
  khong_khop: string[]; // dòng không khớp tuyến / xe / lái trong app: nhập tay
  loi: string[];        // lỗi khi ghi dữ liệu
  huy: string[];        // chuyến không còn trên Vexere, chưa có vé: đã hủy
  giu_ve: string[];     // chuyến không còn trên Vexere nhưng đã có vé: giữ nguyên
}

interface Route { id: string; name: string; name_ve: string | null }
interface Trip { id: string; route_id: string; direction: Dir; depart_at: string; arrive_at: string; vehicle_id: string | null; status: string; departed_at?: string | null }
interface Veh { id: string; plate: string }
interface Staff { id: string; full_name: string; position: string }
interface Crew { trip_id: string; staff_id: string }
interface Opt { id: string; dir: Dir; k: string }
interface PlanRow { trip_id: string; vehicle_id: string | null; driver1: string | null; label: string; kind: 'hit' | 'doi_gio' | 'mo_lai' | 'them'; overwrite: boolean; depart_at?: string; arrive_at?: string }

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Giờ Vexere (HH:MM) của ngày ngay → thời điểm ISO giờ Việt Nam (không có giờ mùa hè) */
const vnIso = (ngay: string, gio: string) => `${ngay}T${gio}:00+07:00`;

/** Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd */
export const todayVn = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

/**
 * today: ngày cần ghi khi dòng Vexere không có ngày (ngày đang đọc).
 * huyChuyenCon: mặc định true (Vexere là chuẩn cho mọi ngày). Chuyến đã xuất bến không bị đổi hay hủy.
 */
export async function importNewTrips(text: string, db: TabImportDb, today: string, tuyChon: { huyChuyenCon?: boolean; requireDateMatch?: boolean } = {}): Promise<TabImportResult> {
  const huyChuyenCon = tuyChon.huyChuyenCon ?? true;
  const P = parseVexere(text);
  const canCoLich = P.items.length > 0 || (P.routes > 0 && P.nHuy > 0 && (P.routeNames?.length ?? 0) > 0);
  if (!canCoLich) {
    const mau = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    throw new Error(`Không nhận ra lịch Vexere trong nội dung đọc được. Mở đúng trang Điều hành xe rồi thử lại. [Đã đọc: ${mau || 'trống'}]`);
  }
  // Fail closed: không ghi dữ liệu nếu số chuyến đọc được không khớp số liệu Vexere.
  const parseWarnings = P.warn.filter((w) => !w.startsWith('Không thấy ngày trong nội dung dán'));
  if (parseWarnings.length) throw new Error(`Dữ liệu Vexere chưa đầy đủ; dừng đồng bộ để tránh cập nhật/hủy nhầm: ${parseWarnings.join(' | ')}`);
  if (tuyChon.requireDateMatch && !P.ngay) throw new Error(`Không xác minh được ngày trên snapshot VeXeRe; ngày yêu cầu ${today}. Dừng trước khi ghi TMS.`);
  const ngay = P.ngay || today;
  if (P.ngay && P.ngay !== today) throw new Error(`Ngày Vexere ${P.ngay} không khớp ngày yêu cầu ${today}.`);
  const out: TabImportResult = { ngay, khong_huy: !huyChuyenCon, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, doi_gio: 0, can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);


  const [routes, trips, vehicles, staff, crew] = await Promise.all([
    db.select<Route>('routes', 'id, name, name_ve', { is_active: true }),
    db.select<Trip>('trips', 'id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at', { service_date: ngay }),
    db.select<Veh>('vehicles', 'id, plate', { is_active: true }),
    db.select<Staff>('staff_members', 'id, full_name, position', { is_active: true }),
    db.select<Crew>('trip_crew', 'trip_id, staff_id', { role: 'lai_xe_1', active: true }),
  ]);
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
  if (!items.length && !P.nHuy) return out;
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

  // Bước 1: chỉ đồng bộ các tuyến ánh xạ được; tuyến chưa cấu hình không được làm
  // chặn các tuyến hợp lệ khác và tuyệt đối không bị dùng để hủy chuyến TMS.
  const unknownRoutes = new Set<string>();
  for (const name of [...(P.routeNames ?? []), ...items.map((x) => x.tuyen)]) {
    if (!findRoute(name)) unknownRoutes.add(name);
  }
  if (unknownRoutes.size) {
    throw new Error(`Có tuyến VeXeRe chưa ánh xạ trong TMS: ${[...unknownRoutes].join(', ')}. Dừng toàn bộ lượt đồng bộ ngày ${ngay} trước khi ghi bất kỳ dữ liệu nào.`);
  }
  const seenRoutes = new Set<string>();  // tuyến có trong lịch Vexere vừa đọc
  for (const name of P.routeNames ?? []) {
    const route = findRoute(name);
    if (route) seenRoutes.add(route.id);
  }
  const matched = new Set<string>();     // chuyến đang mở đã khớp với một dòng Vexere
  const hits: { trip: Trip; veh: string | null; drv: string | null; label: string; gio?: string }[] = [];
  const reopens: { trip: Trip; veh: string | null; drv: string | null; label: string }[] = [];
  const adds: { route: Opt; time: string; veh: string | null; drv: string | null; label: string }[] = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    seenRoutes.add(route.id);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    if (it.lai && !e) throw new Error(`${label}: lái xe ${it.lai} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    const cung = (t: Trip) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio;
    const moMatches = trips.filter((t) => cung(t) && t.status === 'mo');
    const huyMatches = trips.filter((t) => cung(t) && t.status === 'huy');
    if (moMatches.length + huyMatches.length > 1) throw new Error(`${label}: TMS có nhiều chuyến trùng giờ; dừng đồng bộ để tránh ghép/hủy nhầm.`);
    const mo = moMatches[0];
    if (mo) { matched.add(mo.id); hits.push({ trip: mo, veh: v?.id ?? null, drv: e?.id ?? null, label }); continue; }
    const huy = huyMatches[0];
    if (huy) { reopens.push({ trip: huy, veh: v?.id ?? null, drv: e?.id ?? null, label }); continue; }
    adds.push({ route, time: it.gio, veh: v?.id ?? null, drv: e?.id ?? null, label });
  }

  // Nhóm chuyến còn dư sau khi khớp chính xác tuyến/chiều/giờ.
  const nhom = new Map<string, { trips: Trip[]; adds: typeof adds }>();
  for (const t of trips) {
    if (t.status !== 'mo' || matched.has(t.id) || !seenRoutes.has(t.route_id)) continue;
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

  // Preflight vé và lịch sử trước BẤT KỲ thao tác ghi nào.
  // Không đổi xe của chuyến có vé vì có thể làm sai sơ đồ ghế; không hủy/mở lại chuyến có vé.
  for (const h of hits) {
    if (h.veh && h.veh !== h.trip.vehicle_id && await coVe(h.trip.id)) {
      throw new Error(`Chuyến ${h.label} đang có vé; VeXeRe đổi xe nhưng TMS phải giữ nguyên vé và sơ đồ ghế. Dừng toàn bộ ngày, cần xử lý thủ công.`);
    }
  }
  for (const r of reopens) {
    if (await coVe(r.trip.id)) {
      throw new Error(`Chuyến ${r.label} đã hủy nhưng còn vé. Không tự mở lại hoặc thay đổi vé; dừng toàn bộ ngày.`);
    }
  }
  if (huyChuyenCon) {
    const missing = trips.filter((t) => t.status === 'mo' && seenRoutes.has(t.route_id) && !matched.has(t.id));
    for (const t of missing) {
      const label = `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`;
      if (t.departed_at) throw new Error(`Chuyến ${label} đã xuất bến nhưng không còn trong snapshot VeXeRe. Dừng toàn bộ ngày, không tự hủy lịch sử.`);
      if (await coVe(t.id)) throw new Error(`Chuyến ${label} không còn trong VeXeRe nhưng đang có vé. Giữ nguyên vé và dừng toàn bộ ngày.`);
    }
  }

  const plan: PlanRow[] = [];

  // Bước 3: chuyến đang mở khớp Vexere: cập nhật xe / lái theo Vexere (giữ giá trị hiện có nếu Vexere để trống / không có trong app)
  // Vé xe rẻ là chuẩn: đã xuất bến hoặc đã có vé vẫn cập nhật theo Vexere (giờ, xe, lái)
  for (const h of hits) {
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh ?? curV;
    const newD = h.drv ?? curD;
    const doi = !!h.gio && hhmm(h.trip.depart_at) !== h.gio;
    if (!doi && newV === curV && newD === curD) { out.da_co++; continue; }
    const overwrite = (!!curV && newV !== curV) || (!!curD && newD !== curD);
    const row: PlanRow = { trip_id: h.trip.id, vehicle_id: newV, driver1: newD, label: h.label, kind: doi ? 'doi_gio' : 'hit', overwrite };
    if (doi) {
      row.depart_at = vnIso(ngay, h.gio!);
      row.arrive_at = new Date(Date.parse(row.depart_at) + (Date.parse(h.trip.arrive_at) - Date.parse(h.trip.depart_at))).toISOString();
    }
    plan.push(row);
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
  const rows = plan.filter((p) => p.vehicle_id || p.driver1 || p.depart_at);
  if (rows.length) {
    try {
      // p_scope: tuyến đã đọc trên Vexere. Xe / lái đang giữ chồng giờ ở chuyến khác cùng tuyến thì gỡ ra (Vexere là chuẩn)
      const res = await db.rpc<{ trip_id: string; ok: boolean; error?: string }[]>('import_schedule', {
        p_rows: rows.map(({ trip_id, vehicle_id, driver1, depart_at, arrive_at }) => ({ trip_id, vehicle_id, driver1, ...(depart_at ? { depart_at, arrive_at } : {}) })),
        p_src: 'Tab Vexere',
        p_scope: [...seenRoutes],
      });
      for (const x of res) {
        const p = rows.find((a) => a.trip_id === x.trip_id);
        if (!x.ok) { out.loi.push(`${p?.label ?? 'chuyến'}: ${x.error ?? 'lỗi'}`); continue; }
        if (p?.kind === 'doi_gio') out.doi_gio++;
        if (p?.kind === 'hit' || p?.kind === 'doi_gio') { if (p.overwrite) out.cap_nhat++; else if (p.kind === 'hit') out.bo_sung++; }
      }
    } catch (err) {
      out.loi.push(`Xếp xe / lái: ${msg(err)}`);
    }
  }
  // Bước 7: chỉ hủy sau khi các thay đổi lịch/xếp xe/lái đã ghi thành công.
  // Nếu có dòng không khớp hoặc lỗi ghi, giữ chuyến hiện tại để tránh áp dụng một nửa snapshot.
  // Nếu snapshot có tuyến chưa ánh xạ, không thể chứng minh phạm vi lịch đã đọc là đầy đủ.
  // Vẫn đồng bộ các tuyến đã xác định, nhưng tuyệt đối không hủy chuyến TMS nào trong lượt này.
  if (huyChuyenCon && out.loi.length === 0 && unknownRoutes.size === 0) {
    const khongCon = trips.filter((t) => t.status === 'mo' && seenRoutes.has(t.route_id) && !matched.has(t.id));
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
    }

  // Đọc lại dữ liệu TMS sau khi áp dụng để xác minh lịch thực tế, không suy ra thành công từ RPC.
  try {
    const [readBackTrips, readBackCrew] = await Promise.all([
      db.select<Trip>('trips', 'id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at', { service_date: ngay }),
      db.select<Crew>('trip_crew', 'trip_id, staff_id', { role: 'lai_xe_1', active: true }),
    ]);
    const sourceKeys = new Set<string>();
    const parityErrors: string[] = [];
    for (const it of items) {
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const key = `${route.id}|${route.dir}|${it.gio}`;
      sourceKeys.add(key);
      const matches = readBackTrips.filter((t) => t.status === 'mo' && t.route_id === route.id
        && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
      if (matches.length !== 1) {
        parityErrors.push(`${it.gio} ${it.tuyen}: TMS có ${matches.length} chuyến đang mở, yêu cầu đúng 1`);
        continue;
      }
      const trip = matches[0]!;
      if (it.bks) {
        const vehicle = findVeh(it.bks);
        if (vehicle && trip.vehicle_id !== vehicle.id) parityErrors.push(`${it.gio} ${it.tuyen}: sai xe sau khi ghi`);
      }
      if (it.lai) {
        const driver = findEmp(it.lai);
        if (driver && !readBackCrew.some((x) => x.trip_id === trip.id && x.staff_id === driver.id)) {
          parityErrors.push(`${it.gio} ${it.tuyen}: sai tài xế sau khi ghi`);
        }
      }
    }
    for (const trip of readBackTrips.filter((t) => t.status === 'mo' && seenRoutes.has(t.route_id))) {
      const key = `${trip.route_id}|${trip.direction}|${hhmm(trip.depart_at)}`;
      if (!sourceKeys.has(key)) parityErrors.push(`TMS còn chuyến thừa ${hhmm(trip.depart_at)} ${routeName(trip.route_id, trip.direction)}`);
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
