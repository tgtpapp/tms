import { dirName } from '../lib/routes';
import { applyFilter, byPair, GridView, RouteFilterBar, useBoardFilter, useTripSeats, VehicleUsage, type Group } from '../components/DispatchBoard';
import { Modal } from '../components/Modal';
import { revealEdit } from '../lib/editFocus';
import { reuseSame } from '../lib/reuseSame';
import { ScheduleImport } from '../components/ScheduleImport';
import { DispatchPapers } from '../components/DispatchPapers';
import { MiniCal } from '../components/MiniCal';
import { lunarShort } from '../lib/lunar';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fmtDate, today } from '../components/Documents';
import { OrderIssue } from '../components/OrderIssue';
import type { Permissions } from '../lib/permissions';
import { errMsg, rpc, supabase, type AccountContext } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { Transfers } from './Transfers';
import { LICH_DOI_EVENT } from '../lib/tabCommand';
import { formChanged, record, strings, useBusinessDraft } from '../lib/businessDraft';

type Dir = 'di' | 've';
type ExtraDraft = { route_id: string; direction: Dir; time: string; note: string };
const validExtra = (v: unknown): v is ExtraDraft => record(v) && strings(v, ['route_id','time','note']) && ['di','ve'].includes(String(v.direction));
type AssignDraft = { vehicle: string; drivers: string[]; d1?: string; d2?: string; px: string; reason: string };
const validAssign = (v: unknown): v is AssignDraft => record(v) && strings(v, ['vehicle','px','reason']) && (Array.isArray(v.drivers) || strings(v, ['d1','d2']));
interface Route { id: string; code: string; name: string; registered_code: string | null; distance_km: number | null; itinerary: string | null; itinerary_ve: string | null; name_ve: string | null; is_active: boolean }
interface RouteStop { route_id: string; seq: number; stop_id: string; minutes_from_start: number }
interface Stop { id: string; name: string }
interface Schedule {
  id: string; route_id: string; direction: Dir; depart_time: string; days_of_week: number[]; valid_from: string;
  valid_to: string | null; is_active: boolean; note: string | null; vehicle_type_id: string | null;
  registered_time: string | null; trip_no: string | null; day_rule: 'thu' | 'chan' | 'le'; business_type: 'tuyen_co_dinh' | 'hop_dong';
}
interface Trip {
  id: string; route_id: string; direction: Dir; schedule_id: string | null; service_date: string; depart_at: string; arrive_at: string;
  status: 'mo' | 'huy'; vehicle_id: string | null; cancel_reason: string | null; assign_note: string | null; note: string | null;
  vehicle_type_id: string | null; departed_at: string | null; edit_unlocked_at: string | null;
}
interface Crew { trip_id: string; role: string; staff_id: string; active: boolean }
interface Vehicle { id: string; plate: string; vehicle_type_id: string; is_active: boolean }
interface Staff { id: string; full_name: string; position: 'lai_xe' | 'phu_xe' | 'nhan_vien'; is_active: boolean; user_id: string | null }
interface License { staff_id: string; vehicle_type_id: string; license_class: string | null; ok: boolean; reason: string | null }
interface VType { id: string; name: string; reg_seats: number; reg_berths: number; is_active: boolean }
interface Order { trip_id: string; order_no: string; valid_from: string; valid_to: string; issued_at: string }

const DAYS = [[1, 'T2'], [2, 'T3'], [3, 'T4'], [4, 'T5'], [5, 'T6'], [6, 'T7'], [7, 'CN']] as const;
const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export function TripsScreen({ ctx: account, perms }: { ctx: AccountContext; perms: Permissions }) {
  const toast = useToast();
  const canEdit = perms.has('trip.manage');
  // Hủy / xóa chuyến cần ô quyền Xóa của Điều hành (trước đây chỉ cần bất kỳ quyền Điều hành nào)
  const canCancel = perms.has('trip.delete');
  // nhập lịch Vexere / Excel: Điều hành: Sửa hoặc người được Cấp lệnh (nhân viên bán vé)
  const canImport = canEdit || perms.has('trip.edit') || perms.has('order.add');
  const [day, setDay] = useState(today());
  const [routes, setRoutes] = useState<Route[]>([]);
  const [rstops, setRstops] = useState<RouteStop[]>([]);
  const [stops, setStops] = useState<Stop[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [crew, setCrew] = useState<Crew[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [licenses, setLicenses] = useState<License[]>([]);
  const [vtypes, setVtypes] = useState<VType[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);

  // Dữ liệu ít đổi (tuyến, lịch chạy, xe, lái, loại xe): nạp một lần khi mở màn, không nạp lại khi chuyến đổi
  const loadTinh = useCallback(async () => {
    const [r, rs, st, sc, v, sf, lm, vt] = await Promise.all([
      supabase.from('routes').select('id, code, name, name_ve, registered_code, distance_km, itinerary, itinerary_ve, is_active').order('code'),
      supabase.from('route_stops').select('route_id, seq, stop_id, minutes_from_start').order('seq'),
      supabase.from('stops').select('id, name'),
      supabase.from('schedules').select('id, route_id, direction, depart_time, days_of_week, valid_from, valid_to, is_active, note, vehicle_type_id, registered_time, trip_no, day_rule, business_type').order('depart_time'),
      supabase.from('vehicles').select('id, plate, vehicle_type_id, is_active').order('plate'),
      supabase.from('staff_members').select('id, full_name, position, is_active, user_id').order('full_name'),
      supabase.rpc('license_matrix'),
      supabase.from('vehicle_types').select('id, name, reg_seats, reg_berths, is_active').order('name'),
    ]);
    const err = r.error ?? rs.error ?? st.error ?? sc.error ?? v.error ?? sf.error ?? lm.error ?? vt.error;
    if (err) return toast('error', err.message);
    setVtypes((vt.data ?? []) as VType[]);
    setRoutes((r.data ?? []) as Route[]);
    setRstops((rs.data ?? []) as RouteStop[]);
    setStops((st.data ?? []) as Stop[]);
    setSchedules((sc.data ?? []) as Schedule[]);
    setVehicles((v.data ?? []) as Vehicle[]);
    setStaff((sf.data ?? []) as Staff[]);
    setLicenses((lm.data ?? []) as License[]);
  }, [toast]);

  // ---- Làm mới phần chuyến: GỘP mọi nguồn gọi (realtime, dự phòng 15s, sau khi lưu xếp xe) thành một nạp duy nhất.
  // Đang nạp mà có lời gọi mới thì chỉ đánh dấu "cần chạy tiếp" → không nạp chồng, không tăng tải DB, không race.
  // loadRunRef: đánh số lần nạp — phản hồi của lần cũ hơn (đổi ngày, bấm nhanh) bị bỏ, không ghi đè dữ liệu mới.
  // pendingRef: các cập nhật cục bộ vừa ghi (optimistic) đang chờ đối chiếu với DB (xem applyTrip / applyCrew).
  const loadRunRef = useRef(0);
  const pendingRef = useRef(new Map<string, { at: number; trip?: Partial<Trip>; crew?: Crew[] }>());
  const refreshStRef = useRef<{ inFlight: boolean; rerun: boolean; timer?: ReturnType<typeof setTimeout> }>({ inFlight: false, rerun: false });
  const loadChuyenRef = useRef<(typeof loadChuyen) | null>(null);
  const chuyenDayRef = useRef(day);
  chuyenDayRef.current = day;

  // Chuyến của ngày đang xem, lái xe và đơn vận chuyển của các chuyến đó: nạp lại khi chuyến đổi.
  // Chỉ là nguồn dữ liệu duy nhất của phần chuyến; mọi thao tác (xếp xe, hủy, mở khóa…) đều qua đây để đối chiếu DB.
  // Chuyến / tổ lái / lệnh vận chuyển của ngày đang xem. Một vòng mạng ít hơn bản cũ: lệnh được lấy kèm legs
  // (resource embedding theo khóa ngoại), tổ lái và legs chạy song song. Lỗi của bất kỳ truy vấn nào đều được báo, không nuốt.
  const loadChuyen = useCallback(async () => {
    const run = ++loadRunRef.current;   // phản hồi của lần nạp cũ hơn (đổi ngày, bấm nhanh) không được ghi đè dữ liệu mới hơn
    const startedAt = Date.now();
    const tr = await supabase.from('trips').select('id, route_id, direction, schedule_id, service_date, depart_at, arrive_at, status, vehicle_id, cancel_reason, assign_note, note, vehicle_type_id, departed_at, edit_unlocked_at')
      .eq('service_date', day).order('depart_at');
    if (tr.error) {
      if (run === loadRunRef.current) toast('error', tr.error.message);
      return;
    }
    // Gồm cả chuyến đã hủy: màn hình ẩn / hiện theo nút "Hiện chuyến đã hủy"
    const tripList = (tr.data ?? []) as Trip[];
    const ids = tripList.map((t) => t.id);
    type LegRow = { trip_id: string; transport_orders: (Omit<Order, 'trip_id'> & { id: string }) | (Omit<Order, 'trip_id'> & { id: string })[] | null };
    const [c, lg] = ids.length
      ? await Promise.all([
        supabase.from('trip_crew').select('trip_id, role, staff_id, active').in('trip_id', ids),
        supabase.from('transport_order_legs').select('trip_id, order_id, transport_orders(id, order_no, valid_from, valid_to, issued_at)').in('trip_id', ids),
      ])
      : [{ data: [], error: null }, { data: [], error: null }];
    if (c.error || lg.error) {
      if (run === loadRunRef.current) toast('error', (c.error ?? lg.error)!.message);
      return;
    }
    const orderRows: Order[] = ((lg.data ?? []) as LegRow[]).flatMap((x) => {
      const embedded = Array.isArray(x.transport_orders) ? x.transport_orders[0] : x.transport_orders;
      if (!embedded) return [];   // lệnh không đọc được theo RLS: bỏ qua như trước, không làm hỏng cả màn hình
      const { id: _id, ...order } = embedded;
      return [{ ...order, trip_id: x.trip_id }];
    });
    if (run !== loadRunRef.current) return;   // đã có lần nạp mới hơn cho ngày khác: bỏ kết quả này, không rò dữ liệu giữa các ngày
    // Cập nhật cục bộ xảy ra SAU khi lần nạp này bắt đầu (server chụp dữ liệu trước khi ghi) → ghép đè lại để UI không nhảy ngược.
    // Mục cũ hơn lần nạp này thì đã có trong dữ liệu server: gỡ khỏi danh sách chờ.
    const pend = pendingRef.current;
    for (const [id, p] of [...pend]) if (p.at <= startedAt) pend.delete(id);
    const pendingTrips = new Set(pend.keys());
    const nextTrips = tripList.map((t) => { const p = pend.get(t.id)?.trip; return p ? { ...t, ...p } : t; });
    const nextCrew = [...((c.data ?? []) as Crew[]).filter((x) => !pendingTrips.has(x.trip_id)), ...[...pend.values()].flatMap((p) => p.crew ?? [])];
    // Giữ nguyên tham chiếu các dòng không đổi: nạp lại mà dữ liệu y hệt thì React bỏ qua render, chuyến không đổi không vẽ lại.
    setOrders((prev) => reuseSame(prev, orderRows, (o) => `${o.trip_id}|${o.order_no}`));
    setTrips((prev) => reuseSame(prev, nextTrips, (t) => t.id));
    setCrew((prev) => reuseSame(prev, nextCrew, (x) => `${x.trip_id}|${x.role}|${x.staff_id}`));
  }, [day, toast]);

  // Sau thao tác (xếp xe, thêm, hủy, mở lại, tạo chuyến): nạp lại đầy đủ (tuyến, lịch, xe, lái ít đổi nhưng nhập lịch / lịch chạy có thể đổi)
  const load = useCallback(async () => {
    await Promise.all([loadTinh(), loadChuyen()]);
  }, [loadTinh, loadChuyen]);

  loadChuyenRef.current = loadChuyen;   // luôn gọi đúng loader của ngày đang xem, kể cả khi lời gọi đến giữa hai lần render
  const runChuyen = useCallback(() => {
    const st = refreshStRef.current;
    if (st.inFlight) { st.rerun = true; return; }
    const doLoad = loadChuyenRef.current;
    if (!doLoad) return;
    st.inFlight = true;
    const t0 = performance.now();
    void doLoad().finally(() => {
      st.inFlight = false;
      // Mốc thời gian phục vụ rà độ trễ: xem khâu "làm mới danh sách chuyến" ngốn bao nhiêu
      console.info(`[dieu-hanh] làm mới chuyến ngày ${chuyenDayRef.current}: ${Math.round(performance.now() - t0)}ms`);
      if (st.rerun) { st.rerun = false; runChuyen(); }
    });
  }, []);
  const scheduleChuyen = useCallback((delayMs = 250) => {
    const st = refreshStRef.current;
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(() => { st.timer = undefined; runChuyen(); }, Math.max(0, delayMs));
  }, [runChuyen]);
  useEffect(() => () => { const st = refreshStRef.current; if (st.timer) clearTimeout(st.timer); }, []);

  // Cập nhật cục bộ ngay sau khi RPC ghi thành công (optimistic): UI phản hồi tức thì, không chờ nạp lại.
  // Ghi nhớ vào pendingRef để lần nạp đang chạy (chụp dữ liệu TRƯỚC khi ghi) về sau vẫn ghép đè phần vừa xếp.
  const applyTrip = useCallback((tripId: string, patch: Partial<Trip>) => {
    const cur = pendingRef.current.get(tripId);
    pendingRef.current.set(tripId, { at: Date.now(), trip: { ...cur?.trip, ...patch }, crew: cur?.crew });
    setTrips((prev) => prev.map((t) => (t.id === tripId ? { ...t, ...patch } : t)));
  }, []);
  const applyCrew = useCallback((tripId: string, rows: Crew[]) => {
    const cur = pendingRef.current.get(tripId);
    pendingRef.current.set(tripId, { at: Date.now(), trip: cur?.trip, crew: rows });
    setCrew((prev) => [...prev.filter((c) => c.trip_id !== tripId), ...rows]);
  }, []);

  useEffect(() => {
    void loadTinh();
  }, [loadTinh]);

  useEffect(() => {
    runChuyen();
  }, [runChuyen, loadChuyen]);

  // Realtime: chuyến của ngày này và lái xe đổi (máy khác, đồng bộ Vexere) → làm mới chuyến ngay, gộp các thay đổi trong 1 giây.
  // trip_crew không có service_date: chỉ nạp lại khi tổ lái thuộc một chuyến của ngày đang xem (migration bật REPLICA IDENTITY FULL
  // để sự kiện xóa cũng mang trip_id). Sự kiện không xác định được chuyến thì vẫn nạp lại để không bỏ sót.
  const liveRef = useRef(false);
  const dayTripIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => { dayTripIdsRef.current = new Set(trips.map((t) => t.id)); }, [trips]);
  useEffect(() => {
    const ch = supabase.channel(`dieu-hanh-${day}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips', filter: `service_date=eq.${day}` }, () => scheduleChuyen(1000))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_crew' }, (payload) => {
        const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as { trip_id?: string };
        if (!row.trip_id || dayTripIdsRef.current.has(row.trip_id)) scheduleChuyen(1000);
      })
      .subscribe((status) => { liveRef.current = status === 'SUBSCRIBED'; });
    return () => {
      liveRef.current = false;
      void supabase.removeChannel(ch);
    };
  }, [day, scheduleChuyen]);

  // Dự phòng khi realtime chưa kết nối: nạp lại chuyến mỗi 15 giây (tab đang mở). Quay lại tab hoặc sau lệnh Vexere thì nạp ngay
  useEffect(() => {
    const tick = () => { if (!document.hidden && !liveRef.current) runChuyen(); };
    const t = setInterval(tick, 15000);
    const vis = () => { if (!document.hidden) runChuyen(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener(LICH_DOI_EVENT, vis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener(LICH_DOI_EVENT, vis);
    };
  }, [runChuyen]);

  /** "BX Hố Nai → BX Vũng Tàu" theo chiều */
  const ends = useCallback((routeId: string, dir: Dir) => {
    const list = rstops.filter((x) => x.route_id === routeId).sort((a, b) => a.seq - b.seq);
    if (list.length < 2) return '';
    const name = (id: string) => stops.find((s) => s.id === id)?.name ?? '?';
    const [a, b] = [name(list[0].stop_id), name(list[list.length - 1].stop_id)];
    return dir === 'di' ? `${a} → ${b}` : `${b} → ${a}`;
  }, [rstops, stops]);

  /** "BX Hố Nai (0') → Bà Rịa (+60') → BX Vũng Tàu (+90')" theo chiều */
  const path = useCallback((routeId: string, dir: Dir) => {
    const list = rstops.filter((x) => x.route_id === routeId).sort((a, b) => a.seq - b.seq);
    const total = list.length ? list[list.length - 1].minutes_from_start : 0;
    const name = (id: string) => stops.find((x) => x.id === id)?.name ?? '?';
    const seq = dir === 'di' ? list.map((x) => ({ n: name(x.stop_id), m: x.minutes_from_start }))
      : [...list].reverse().map((x) => ({ n: name(x.stop_id), m: total - x.minutes_from_start }));
    return seq.map((x) => `${x.n}${x.m ? ` (+${x.m}')` : ''}`).join(' → ');
  }, [rstops, stops]);

  /** Cấp lệnh 4 lượt (giữ số nếu đã cấp): chỉnh lượt rồi in đúng mẫu */
  const [issuing, setIssuing] = useState<string | null>(null);
  const printOrder = useCallback(async (t: Trip) => { setIssuing(t.id); }, []);

  const ctx = { routes, schedules, trips, crew, vehicles, staff, licenses, orders, vtypes, canEdit, canCancel, canImport, ends, path, printOrder, reload: load,
    applyTrip, applyCrew, refreshTrips: scheduleChuyen,
    tenantId: account.tenant_id ?? '', canArchive: perms.has('archive.manage'), me: { id: account.user_id, name: account.full_name ?? '' } };
  return (
    <>
      {issuing && <OrderIssue tripId={issuing} tenantId={account.tenant_id ?? ''} me={{ id: account.user_id, name: account.full_name ?? '' }}
        onClose={() => setIssuing(null)} onDone={() => void load()} />}
      <TripDay {...ctx} day={day} setDay={setDay} />
      <Transfers day={day} trips={trips.filter((t) => t.status === 'mo')} staff={staff} ends={ends} canEdit={canEdit} />
      <Schedules {...ctx} />
    </>
  );
}

interface Ctx {
  tenantId: string; canArchive: boolean; me: { id: string | null; name: string };
  routes: Route[]; schedules: Schedule[]; trips: Trip[]; crew: Crew[]; vehicles: Vehicle[]; staff: Staff[]; licenses: License[];
  orders: Order[]; vtypes: VType[]; canEdit: boolean; canCancel: boolean; canImport: boolean; ends: (routeId: string, dir: Dir) => string; path: (routeId: string, dir: Dir) => string; printOrder: (t: Trip) => Promise<void>;
  reload: () => Promise<void>;
  /** Ghi đè cục bộ 1 chuyến ngay sau khi RPC ghi thành công (optimistic) — DB vẫn được đối chiếu bằng refreshTrips */
  applyTrip: (tripId: string, patch: Partial<Trip>) => void;
  /** Thay nguyên nhóm lái xe của 1 chuyến (đúng semantics của assign_trip: xóa hết rồi chèn lại) */
  applyCrew: (tripId: string, rows: Crew[]) => void;
  /** Làm mới phần chuyến của ngày đang xem (gộp các lần gọi, không nạp lại tuyến/xe/lái). delayMs: trễ tối thiểu trước khi chạy */
  refreshTrips: (delayMs?: number) => void;
}

/* ------------------------------------------------------------------ Lịch chạy theo tuyến (kiểu Vexere) */

interface Row {
  key: string; id: string | null; depart_time: string; registered_time: string; trip_no: string; vehicle_type_id: string;
  day_rule: 'tat_ca' | 'thu' | 'chan' | 'le'; days: number[]; business_type: 'tuyen_co_dinh' | 'hop_dong';
}
const RULES: [Row['day_rule'], string][] = [['tat_ca', 'Tất cả các ngày'], ['chan', 'Ngày chẵn'], ['le', 'Ngày lẻ'], ['thu', 'Chọn thứ…']];
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toHHMM = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const rowOf = (s: Schedule): Row => ({
  key: s.id, id: s.id, depart_time: s.depart_time.slice(0, 5), registered_time: s.registered_time?.slice(0, 5) ?? '', trip_no: s.trip_no ?? '',
  vehicle_type_id: s.vehicle_type_id ?? '', business_type: s.business_type,
  day_rule: s.day_rule === 'thu' && s.days_of_week.length === 7 ? 'tat_ca' : s.day_rule, days: s.days_of_week,
});
const blankRow = (t: string, like?: Row): Row => ({
  key: crypto.randomUUID(), id: null, depart_time: t, registered_time: '', trip_no: '', vehicle_type_id: like?.vehicle_type_id ?? '',
  day_rule: like?.day_rule ?? 'tat_ca', days: like?.days ?? [1, 2, 3, 4, 5, 6, 7], business_type: like?.business_type ?? 'tuyen_co_dinh',
});

function Schedules(props: Ctx) {
  const { routes, schedules, vtypes, canEdit, path, reload } = props;
  const toast = useToast();
  const opts = routes.filter((r) => r.is_active).flatMap((r) => (['di', 've'] as Dir[]).map((d) => ({ key: `${r.id}|${d}`, r, d })));
  const [sel, setSel] = useState('');
  const cur = opts.find((o) => o.key === sel) ?? null;
  const [rows, setRows] = useState<Row[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [head, setHead] = useState({ from: today(), to: '', note: '' });
  const [gen, setGen] = useState({ start: '', end: '', every: '' });
  const [one, setOne] = useState('');
  const [busy, setBusy] = useState(false);
  const [showOld, setShowOld] = useState(false);

  const mine = useMemo(() => (cur ? schedules.filter((s) => s.route_id === cur.r.id && s.direction === cur.d) : []), [schedules, cur]);
  const active = mine.filter((s) => s.is_active && (!s.valid_to || s.valid_to >= today()));
  const old = mine.filter((s) => !active.includes(s));
  useEffect(() => {
    setRows(active.map(rowOf).sort((a, b) => a.depart_time.localeCompare(b.depart_time)));
    setRemoved([]);
    setHead({ from: today(), to: active[0]?.valid_to ?? '', note: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, schedules]);

  const label = (r: Route, d: Dir) => dirName(r, d);
  const addTimes = (times: string[]) => {
    const have = new Set(rows.map((r) => r.depart_time));
    const add = times.filter((t) => !have.has(t)).map((t) => blankRow(t, rows[rows.length - 1]));
    if (add.length === 0) return toast('error', 'Các giờ này đã có');
    setRows([...rows, ...add].sort((a, b) => a.depart_time.localeCompare(b.depart_time)));
  };
  function generate() {
    const a = gen.start ? toMin(gen.start) : NaN, b = gen.end ? toMin(gen.end) : NaN, k = Number(gen.every);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return toast('error', 'Nhập giờ bắt đầu, giờ kết thúc (sau giờ bắt đầu)');
    if (!Number.isInteger(k) || k < 5 || k > 720) return toast('error', 'Tần suất từ 5 đến 720 phút/chuyến');
    const list: string[] = [];
    for (let t = a; t <= b && list.length < 100; t += k) list.push(toHHMM(t));
    addTimes(list);
  }
  const set = (key: string, o: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...o } : r)));
  const drop = (r: Row) => {
    setRows(rows.filter((x) => x.key !== r.key));
    if (r.id) setRemoved([...removed, r.id]);
  };
  const applyAll = (r: Row) => {
    setRows(rows.map((x) => ({ ...x, vehicle_type_id: r.vehicle_type_id, day_rule: r.day_rule, days: r.days, business_type: r.business_type })));
    toast('ok', `Đã chép loại xe, ngày chạy, loại hình của giờ ${r.depart_time} cho tất cả các giờ (chưa lưu)`);
  };

  async function save() {
    if (!cur) return;
    setBusy(true);
    try {
      const res = await rpc<{ saved: number; stopped: number; created_trips: number; cancelled_trips: number }>('save_timetable', {
        p_route_id: cur.r.id, p_direction: cur.d, p_valid_from: head.from || null, p_valid_to: head.to || null, p_note: head.note || null,
        p_items: rows.map((r) => ({
          id: r.id, depart_time: r.depart_time, registered_time: r.registered_time || null, trip_no: r.trip_no || null,
          vehicle_type_id: r.vehicle_type_id || null, day_rule: r.day_rule === 'tat_ca' ? 'thu' : r.day_rule,
          days: r.day_rule === 'tat_ca' ? [1, 2, 3, 4, 5, 6, 7] : r.days, business_type: r.business_type,
        })),
        p_stop_ids: removed,
      });
      toast('ok', `Đã lưu lịch chạy: ${res.saved} giờ${res.stopped ? `, bỏ ${res.stopped} giờ` : ''}, tạo ${res.created_trips} chuyến`
        + (res.cancelled_trips ? `, hủy ${res.cancelled_trips} chuyến không còn đúng ngày chạy` : ''));
      await reload();
    } catch (err) {
      toast('error', errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Lịch chạy theo tuyến</h2>
      <label>Tuyến – chiều
        <select aria-label="Tuyến lịch chạy" value={sel} onChange={(e) => setSel(e.target.value)}>
          <option value="">Chọn tuyến</option>
          {opts.map((o) => <option key={o.key} value={o.key}>{label(o.r, o.d)}</option>)}
        </select>
      </label>
      {cur && (
        <div className="form timetable">
          <p className="muted small">{path(cur.r.id, cur.d) || 'Tuyến chưa có điểm dừng: khai ở mục Tuyến'}</p>
          {canEdit && (
            <>
              <div className="grid3">
                <label>Hiệu lực từ ngày<input type="date" value={head.from} onChange={(e) => setHead({ ...head, from: e.target.value })} /></label>
                <label>Đến ngày (trống = lâu dài)<input type="date" value={head.to} onChange={(e) => setHead({ ...head, to: e.target.value })} /></label>
                <label>Ghi chú<input value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} /></label>
              </div>
              <div className="tt-gen">
                <b className="small">Tạo giờ hàng loạt</b>
                <div className="inline-form">
                  <label>Bắt đầu<input type="time" aria-label="Giờ bắt đầu" value={gen.start} onChange={(e) => setGen({ ...gen, start: e.target.value })} /></label>
                  <label>Kết thúc<input type="time" aria-label="Giờ kết thúc" value={gen.end} onChange={(e) => setGen({ ...gen, end: e.target.value })} /></label>
                  <label>Tần suất (phút/chuyến)<input type="number" inputMode="numeric" min={5} max={720} value={gen.every} onChange={(e) => setGen({ ...gen, every: e.target.value })} /></label>
                  <button type="button" className="btn primary" onClick={generate}>Tạo giờ</button>
                </div>
                <div className="inline-form">
                  <label>Thêm 1 giờ<input type="time" aria-label="Giờ xuất bến" value={one} onChange={(e) => setOne(e.target.value)} /></label>
                  <button type="button" className="btn" disabled={!one} onClick={() => { addTimes([one]); setOne(''); }}>Thêm giờ chạy</button>
                </div>
              </div>
            </>
          )}
          {rows.length === 0 && <p className="muted">Chưa có giờ chạy.</p>}
          {rows.length > 0 && (
            <div className="tt-wrap">
              <table className="tt">
                <thead>
                  <tr><th>Giờ chạy</th><th>Giờ đăng ký</th><th>Số tài</th><th>Loại xe (sơ đồ ghế)</th><th>Ngày chạy</th><th>Loại hình</th>{canEdit && <th />}</tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className={r.id ? '' : 'new'}>
                      <td>
                        <span className="tt-time">{r.depart_time}
                          {canEdit && <button type="button" aria-label={`Bỏ giờ ${r.depart_time}`} title="Bỏ giờ này" onClick={() => drop(r)}>×</button>}
                        </span>
                      </td>
                      <td><input type="time" aria-label={`Giờ đăng ký ${r.depart_time}`} disabled={!canEdit} value={r.registered_time} onChange={(e) => set(r.key, { registered_time: e.target.value })} /></td>
                      <td><input aria-label={`Số tài ${r.depart_time}`} disabled={!canEdit} maxLength={20} value={r.trip_no} onChange={(e) => set(r.key, { trip_no: e.target.value })} /></td>
                      <td>
                        <select aria-label={`Loại xe nốt ${r.depart_time}`} disabled={!canEdit} value={r.vehicle_type_id} onChange={(e) => set(r.key, { vehicle_type_id: e.target.value })}>
                          <option value="">Chưa chọn</option>
                          {vtypes.filter((v) => v.is_active || v.id === r.vehicle_type_id).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </select>
                      </td>
                      <td>
                        <select aria-label={`Ngày chạy ${r.depart_time}`} disabled={!canEdit} value={r.day_rule} onChange={(e) => set(r.key, { day_rule: e.target.value as Row['day_rule'] })}>
                          {RULES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                        </select>
                        {r.day_rule === 'thu' && (
                          <div className="chips tt-days chips-rail">
                            {DAYS.map(([n, t]) => (
                              <button key={n} type="button" disabled={!canEdit} aria-pressed={r.days.includes(n)} className={r.days.includes(n) ? 'btn small primary' : 'btn small'}
                                      onClick={() => set(r.key, { days: r.days.includes(n) ? r.days.filter((x) => x !== n) : [...r.days, n].sort() })}>{t}</button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <select aria-label={`Loại hình ${r.depart_time}`} disabled={!canEdit} value={r.business_type} onChange={(e) => set(r.key, { business_type: e.target.value as Row['business_type'] })}>
                          <option value="tuyen_co_dinh">Tuyến cố định</option>
                          <option value="hop_dong">Hợp đồng</option>
                        </select>
                      </td>
                      {canEdit && <td><button type="button" className="btn small" onClick={() => applyAll(r)}>Áp dụng tất cả</button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {removed.length > 0 && <p className="small state-sap_het">Bỏ {removed.length} giờ: chuyến của giờ đó từ ngày mai chuyển "Đã hủy" (vẫn giữ lại).</p>}
          {canEdit && <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang lưu…' : 'Lưu lịch chạy'}</button>}
          {old.length > 0 && <button type="button" className="btn small link" onClick={() => setShowOld(!showOld)}>{showOld ? 'Ẩn giờ đã ngừng' : `Hiện giờ đã ngừng (${old.length})`}</button>}
          {showOld && (
            <ul className="list small">
              {old.map((s) => <li key={s.id} className="muted">{s.depart_time.slice(0, 5)} · ngừng sau {fmtDate(s.valid_to)}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ Chuyến theo ngày */

/** Đuôi biển số để hiện trên ô lưới (60H-126.63 → 126.63); không có dấu gạch thì giữ nguyên */
const plateSuffix = (p: string) => { const i = p.lastIndexOf('-'); return i >= 0 ? p.slice(i + 1) : p; };
/** Hai chuyến chồng khung giờ (để báo xe / lái trùng lịch khi xếp). */
const tripsOverlap = (a: Pick<Trip, 'depart_at' | 'arrive_at'>, b: Pick<Trip, 'depart_at' | 'arrive_at'>) =>
  Date.parse(a.depart_at) < Date.parse(b.arrive_at) && Date.parse(b.depart_at) < Date.parse(a.arrive_at);

/** Ô một chuyến trong Dạng thẻ (rc-cell). Memo: chỉ vẽ lại khi chính chuyến này đổi, không vẽ lại cả danh sách. */
const TripListCell = memo(function TripListCell({ trip, label, state, plate, driverNames, helperName, sold, cap, tappable, onOpen }: {
  trip: Trip; label: string; state: string; plate: string; driverNames: string; helperName: string; sold: number; cap?: number;
  tappable: boolean; onOpen: (trip: { id: string }, element?: HTMLButtonElement) => void;
}) {
  return (
    <button type="button" className={`rc-cell ${state}`} disabled={!tappable}
      aria-label={tappable ? `Thao tác chuyến ${label}` : `Chuyến ${label}`} data-trip={trip.id}
      onClick={(e) => onOpen(trip, e.currentTarget)}>
      <span className="rc-top">
        <b className={trip.status === 'huy' ? 'huy' : undefined}>{hhmm(trip.depart_at)}</b>
        <small>{sold}|{cap ?? '?'}</small>
      </span>
      <span className="rc-pl" title={plate || undefined}>{plate ? plateSuffix(plate) : <i>Chưa xếp xe</i>}</span>
      <span className="rc-dr">{driverNames ? driverNames : <i>Chưa xếp lái</i>}{helperName && <small className="rc-helper"> · Phụ: {helperName}</small>}</span>
    </button>
  );
});

function TripDay(props: Ctx & { day: string; setDay: (d: string) => void }) {
  const { routes, trips, crew, vehicles, staff, canEdit, canImport, reload, refreshTrips, day, setDay, tenantId, canArchive, me } = props;
  const [imp, setImp] = useState(false);
  const [papers, setPapers] = useState(false);
  const [calOpen, setCalOpen] = useState(false);   // Lịch tháng mở / đóng từ cụm ngày
  const [menu, setMenu] = useState(false);          // menu Thao tác ▾
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('pointerdown', off);
    return () => document.removeEventListener('pointerdown', off);
  }, [menu]);
  const { f, setF, view, setView, showHuy, setShowHuy } = useBoardFilter();
  const [groups, setGroups] = useState<Group[]>([]);
  const visible = showHuy ? trips : trips.filter((t) => t.status !== 'huy');
  const shown = applyFilter(visible, f, (id) => groups.find((g) => g.id === id)?.routes ?? null);
  const seats = useTripSeats(shown, view === 'ds');
  const toast = useToast();
  // Chạm vào ô chuyến (Dạng thẻ lẫn Dạng bảng): MỘT popup chi tiết chuyến dùng chung cho cả hai dạng.
  // Popup này chứa sẵn panel xếp xe + bộ chọn xe / lái xe mở ngay tại chỗ — không mở thêm lớp popup nào.
  const [tripMenu, setTripMenu] = useState<string | null>(null);
  const closeTripMenu = () => setTripMenu(null);
  // Callback ổn định (không đổi giữa các lần render) để ô memo không bị vẽ lại vô ích
  const openTrip = useCallback((trip: { id: string }, element?: HTMLButtonElement) => {
    revealEdit(element ?? document.querySelector(`[data-trip="${trip.id}"]`));
    setTripMenu(trip.id);
  }, []);
  const openTripFromGrid = useCallback((t: { id: string }) => openTrip(t), [openTrip]);
  const [extra, setExtra] = useState<{ route_id: string; direction: Dir; time: string; note: string } | null>(null);
  const [extraApplied, setExtraApplied] = useState(''); const extraBaseline = useRef<typeof extra>(null);
  const extraDraft = useBusinessDraft<NonNullable<typeof extra>>({ form: 'trip-extra', scope: day, tenantId, userId: me.id, schema: 1, validate: validExtra, active: !!extra });
  useEffect(() => { if (!extra || !extraDraft.ready || extraApplied === extraDraft.key) return; setExtraApplied(extraDraft.key); if (extraDraft.restored) { setExtra(extraDraft.restored); extraBaseline.current = extraDraft.restored; } else extraBaseline.current = extra; }, [extra, extraDraft.ready, extraDraft.key, extraDraft.restored, extraApplied]);
  useEffect(() => { if (extra && extraDraft.ready && extraApplied === extraDraft.key && formChanged(extra, extraBaseline.current)) extraDraft.save(extra); }, [extra, extraDraft.ready, extraDraft.key, extraDraft.save, extraApplied]);
  const extraDay = useRef(day);
  useEffect(() => { if (extraDay.current !== day) { extraDay.current = day; setExtra(null); setExtraApplied(''); } }, [day]);
  // Chỉ mục theo khóa: mỗi ô chuyến tra cứu O(1) thay vì quét toàn bộ xe / lái / tổ lái
  const staffById = useMemo(() => new Map(staff.map((x) => [x.id, x] as const)), [staff]);
  const vehicleById = useMemo(() => new Map(vehicles.map((x) => [x.id, x] as const)), [vehicles]);
  const crewByTrip = useMemo(() => {
    const map = new Map<string, Crew[]>();
    for (const row of crew) {
      const list = map.get(row.trip_id) ?? [];
      list.push(row);
      map.set(row.trip_id, list);
    }
    return map;
  }, [crew]);
  const person = (id: string) => staffById.get(id)?.full_name ?? '?';
  // Thông tin một chuyến cho ô lưới Dạng thẻ (dùng chung cho đếm, màu ô và popup)
  const tripInfo = (t: Trip) => {
    const mine = (crewByTrip.get(t.id) ?? []).filter((c) => c.active || t.status === 'huy');
    const veh = t.vehicle_id ? vehicleById.get(t.vehicle_id) : undefined;
    const d1 = mine.find((c) => c.role === 'lai_xe_1');
    const lai = mine.find((c) => c.role.startsWith('lai_xe'));
    const huy = t.status === 'huy';
    const ok = t.status === 'mo' && !!veh && !!d1;
    const quaGio = t.status === 'mo' && !ok && new Date(t.depart_at).getTime() < Date.now();
    const state = huy ? 'huy' : quaGio ? 'qua' : ok ? 'ok' : 'thieu';
    return { veh, lai, huy, ok, quaGio, state };
  };
  // Thẻ tuyến (mỗi tuyến theo chiều một thẻ), sắp như Dạng bảng
  const routeKeys = [...new Set(shown.map((t) => `${t.route_id}|${t.direction}`))]
    .map((k) => { const [id, d] = k.split('|'); const r = routes.find((x) => x.id === id); return { k, r, d: d as Dir }; })
    .sort((a, b) => byPair(a.r?.name ?? '', a.d, b.r?.name ?? '', b.d));

  async function generate() {
    try {
      const n = await rpc<number>('generate_trips', {});
      toast('ok', n ? `Đã tạo thêm ${n} chuyến theo lịch chạy` : 'Không có chuyến mới cần tạo');
      refreshTrips(0);   // tạo chuyến chỉ đổi bảng trips: làm mới phần chuyến, không nạp lại tuyến/xe/lái
    } catch (e) {
      toast('error', errMsg(e));
    }
  }

  async function addExtra() {
    if (!extra?.route_id || !extra.time) return toast('error', 'Chọn tuyến và giờ');
    try {
      await rpc('add_extra_trip', { p_route_id: extra.route_id, p_direction: extra.direction, p_date: day, p_time: extra.time, p_note: extra.note || null });
      extraDraft.clear(); extraBaseline.current = null; toast('ok', `Đã thêm chuyến tăng cường ${extra.time}`);
      setExtra(null);
      refreshTrips(0);   // chỉ đổi bảng trips: làm mới phần chuyến, không nạp lại toàn bộ màn hình
    } catch (e) {
      toast('error', errMsg(e));
    }
  }

  const open_ = trips.filter((t) => t.status === 'mo');
  const ready = open_.filter((t) => t.vehicle_id && crew.some((c) => c.trip_id === t.id && c.role === 'lai_xe_1' && c.active)).length;

  return (
    <section className="card">
      <div className="item-head">
        <h2>Chuyến ngày {fmtDate(day)}</h2>
      </div>
      {/* Tầng 1: ngày và lịch tháng trong một cụm, âm lịch ngắn ngay dưới */}
      <div className="dh-day">
        <div className="dh-day-nav">
          <button type="button" className="btn small" aria-label="Ngày trước" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <input type="date" aria-label="Ngày chạy" className="dh-date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button type="button" className="btn small" aria-label="Ngày sau" onClick={() => setDay(addDays(day, 1))}>›</button>
          {day !== today() && <button type="button" className="btn small link" onClick={() => setDay(today())}>Hôm nay</button>}
          <button type="button" className="btn small" aria-expanded={calOpen} aria-controls="dh-cal" onClick={() => setCalOpen(!calOpen)}>Lịch tháng</button>
        </div>
        <span className="muted small dh-lunar">{lunarShort(day)}</span>
      </div>
      {calOpen && <div id="dh-cal" className="cal-box"><MiniCal day={day} onPick={(d) => { setDay(d); setCalOpen(false); }} /></div>}
      {imp && <ScheduleImport day={day} onClose={() => setImp(false)} onDone={reload} />}
      {papers && <DispatchPapers day={day} tenantId={tenantId} me={me} canSave={canArchive} onClose={() => setPapers(false)} />}

      {/* Tầng 2: nút chính và menu Thao tác ▾ (một hàng, không rớt dòng) */}
      <div className="dh-actions">
        {canEdit && !extra && (
          <button type="button" className="btn small primary" onClick={() => { setExtraApplied(''); setExtra({ route_id: routes.find((r) => r.is_active)?.id ?? '', direction: 'di', time: '', note: '' }); }}>
            + Chuyến tăng cường
          </button>
        )}
        {(canEdit || canImport) && (
          <div className="dh-menu" ref={menuRef}>
            <button type="button" className="btn small" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>Thao tác ▾</button>
            {menu && (
              <div className="dh-pop" role="menu">
                {canImport && <button type="button" role="menuitem" className="dh-pop-item" onClick={() => { setMenu(false); setImp(true); }}>⇪ Nhập lịch Vexere / Excel</button>}
                {canEdit && <button type="button" role="menuitem" className="dh-pop-item" title="Tạo chuyến theo các giờ trong lịch chạy (đến hết năm; từ 01/12 tạo cả năm sau). Không tạo trùng." onClick={() => { setMenu(false); void generate(); }}>Tạo chuyến theo lịch</button>}
                {canEdit && <button type="button" role="menuitem" className="dh-pop-item" onClick={() => { setMenu(false); setPapers(true); }}>Phân công &amp; nghiệm thu</button>}
              </div>
            )}
          </div>
        )}
      </div>
      {extra && (
        <div className="inline-form sub" id="dh-extra">
          <label>Tuyến
            <select value={extra.route_id} onChange={(e) => setExtra({ ...extra, route_id: e.target.value })}>
              {routes.filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label>Chiều
            <select value={extra.direction} onChange={(e) => setExtra({ ...extra, direction: e.target.value as Dir })}>
              <option value="di">{dirName(routes.find((r) => r.id === extra.route_id), 'di') || 'Chiều đi'}</option>
              <option value="ve">{dirName(routes.find((r) => r.id === extra.route_id), 've') || 'Chiều về'}</option>
            </select>
          </label>
          <label>Giờ<input type="time" value={extra.time} onChange={(e) => setExtra({ ...extra, time: e.target.value })} /></label>
          <label>Ghi chú<input value={extra.note} onChange={(e) => setExtra({ ...extra, note: e.target.value })} placeholder="vd: Tết" /></label>
          <button className="btn small primary" onClick={() => void addExtra()}>Thêm chuyến</button>
          <button className="btn small link" onClick={() => { extraDraft.clear(); setExtra(null); }}>Thôi</button>
        </div>
      )}

      <RouteFilterBar routes={routes} trips={visible} crew={crew} f={f} setF={setF} canEditGroups={canEdit} view={view} setView={setView} showHuy={showHuy} setShowHuy={setShowHuy} onGroups={setGroups}
        stats={`${open_.length} chuyến · ${ready} đủ · ${open_.length - ready} chưa xếp · ${trips.length - open_.length} hủy`} />
      {trips.length === 0 && <p className="muted">Không có chuyến trong ngày.</p>}
      {view === 'bang' && (
        <GridView routes={routes} trips={shown} crew={crew} vehicles={vehicles} staff={staff} canEdit={canEdit}
          onOpen={openTripFromGrid} />
      )}
      {view === 'ds' && (
        <div className={routeKeys.length === 1 ? 'rc-list rc-list-single' : 'rc-list'}>
          {routeKeys.map(({ k, r, d }) => {
            const T = shown.filter((t) => `${t.route_id}|${t.direction}` === k).sort((a, b) => a.depart_at.localeCompare(b.depart_at));
            const nHuy = T.filter((t) => t.status === 'huy').length;
            const nOpen = T.length - nHuy;
            const nOk = T.filter((t) => tripInfo(t).ok).length;
            const name = dirName(r, d);
            return (
              <section className="rc-card" key={k}>
                <header className="rc-head">
                  <div>
                    <b>{name}</b>
                    <small>{nOpen} chuyến · {nOk} đủ xe + lái{nOpen - nOk ? ` · ${nOpen - nOk} chưa xếp` : ''}{nHuy ? ` · ${nHuy} hủy` : ''}</small>
                  </div>
                  {canEdit && r && (
                    <button type="button" className="btn small" aria-label={`Tăng cường ${name}`}
                      onClick={() => { setExtraApplied(''); setExtra({ route_id: r.id, direction: d, time: '', note: '' }); document.getElementById('dh-extra')?.scrollIntoView({ block: 'center' }); }}>Tăng cường +</button>
                  )}
                </header>
                <div className="rc-grid">
                  {T.map((t) => {
                    const i = tripInfo(t);
                    const cap = t.vehicle_type_id ? seats.cap[t.vehicle_type_id] : undefined;
                    const label = `${hhmm(t.depart_at)} ${name}`;
                    // Chạm để mở popup thao tác: chuyến đã hủy vẫn bấm được ở mọi ngày để khôi phục.
                    const tap = canEdit && (t.status === 'mo' || i.huy);
                    const drivers = (crewByTrip.get(t.id) ?? []).filter((c) => (c.active || t.status === 'huy') && c.role.startsWith('lai_xe'));
                    const helper = (crewByTrip.get(t.id) ?? []).find((c) => c.role === 'phu_xe' && (c.active || t.status === 'huy'));
                    return (
                      <TripListCell key={t.id} trip={t} label={label} state={i.state} plate={i.veh?.plate ?? ''}
                        driverNames={drivers.map((c) => person(c.staff_id)).join(', ')}
                        helperName={helper ? person(helper.staff_id) : ''}
                        sold={seats.sold[t.id] ?? 0} cap={cap} tappable={tap} onOpen={openTrip} />
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {tripMenu && (() => {
        const t = trips.find((x) => x.id === tripMenu);
        if (!t) return null;
        return <TripActionModal key={t.id} {...props} trip={t} soldCount={seats.sold[t.id] ?? 0} onClose={closeTripMenu} />;
      })()}
      <VehicleUsage trips={trips} vehicles={vehicles} />
    </section>
  );
}

function Reopen({ tripId, refresh, onDone }: { tripId: string; refresh: (delayMs?: number) => void; onDone?: () => void }) {
  const toast = useToast();
  return (
    <button className="btn small" onClick={async () => {
      const t0 = performance.now();
      try {
        await rpc('reopen_trip', { p_trip_id: tripId });
        toast('ok', 'Đã khôi phục chuyến, hãy xếp lại xe và lái xe');
        console.info(`[dieu-hanh] khôi phục chuyến: RPC ${Math.round(performance.now() - t0)}ms`);
        onDone?.();
        refresh(0);
      } catch (e) {
        toast('error', errMsg(e));
      }
    }}>Khôi phục</button>
  );
}

/* ------------------------------------------------------------------ Popup thao tác chuyến (MỘT cửa sổ duy nhất) */

/** Popup chi tiết + xếp xe + hành động chuyến trong MỘT modal:
 *  - Thông tin chuyến, nhóm nút hành động và panel xếp xe nằm cùng khung, bộ chọn xe / lái xe bung ngay tại chỗ
 *    (InlinePick) — không mở lớp popup thứ hai, không chồng chéo.
 *  - Đóng là gỡ khỏi cây (key = id chuyến) → mọi state tạm (panel mở, cảnh báo, lý do, từ khóa tìm) tự reset,
 *    không rò rỉ giữa các lần mở / đóng hay giữa các chuyến.
 */
function TripActionModal(props: Ctx & { trip: Trip; day: string; soldCount: number; onClose: () => void }) {
  const { trip: t, routes, crew, vehicles, staff, orders, canEdit, canCancel, soldCount, printOrder, applyTrip, applyCrew, refreshTrips, onClose } = props;
  const toast = useToast();
  const anchorRef = useRef<HTMLDivElement>(null);
  // Bàn phím ảo trên điện thoại co visual viewport: khi đang mở, neo popup vào phần màn hình còn nhìn thấy
  // để thanh Lưu không bị bàn phím che. Khi không có bàn phím thì giữ nguyên bố cục căn giữa.
  useEffect(() => {
    const viewport = window.visualViewport;
    const sync = () => {
      const modal = anchorRef.current?.closest<HTMLElement>('.modal');
      if (!modal) return;
      const height = viewport?.height ?? window.innerHeight;
      modal.classList.toggle('kbd-open', height < window.innerHeight * 0.75);
      modal.style.setProperty('--trip-vv-height', `${height}px`);
      modal.style.setProperty('--trip-vv-top', `${viewport?.offsetTop ?? 0}px`);
    };
    sync();
    viewport?.addEventListener('resize', sync);
    viewport?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
      viewport?.removeEventListener('resize', sync);
      viewport?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);
  const person = (id: string) => staff.find((s) => s.id === id)?.full_name ?? '?';
  const label = `${hhmm(t.depart_at)} ${dirName(routes.find((r) => r.id === t.route_id), t.direction)}`;
  const mine = crew.filter((c) => c.trip_id === t.id && (c.active || t.status === 'huy'));
  const veh = vehicles.find((v) => v.id === t.vehicle_id);
  const ok = t.status === 'mo' && !!veh && !!mine.find((c) => c.role === 'lai_xe_1');
  const order = orders.find((o) => o.trip_id === t.id);
  // Chuyến đã xuất bến: còn xóa được khi chưa bán vé và chưa in lệnh (database kiểm tra lại)
  const xuatBen = !!t.departed_at;
  const editLocked = xuatBen && !t.edit_unlocked_at;
  const canAssign = t.status === 'mo' && canEdit && !editLocked;
  const huyDuoc = t.status === 'mo' && canCancel && (!xuatBen || (soldCount === 0 && !order));
  // Hủy chuyến từ popup: ghi đè cục bộ đúng theo RPC rồi làm mới phần chuyến (4 truy vấn thay vì nạp lại toàn bộ màn hình)
  async function cancelTrip() {
    if (!window.confirm(`Hủy chuyến ${label}?\nChuyến sẽ rời khỏi bảng điều hành.`)) return;
    const t0 = performance.now();
    try {
      await rpc('cancel_trip', { p_trip_id: t.id, p_reason: 'Điều hành hủy chuyến' });
      toast('ok', `Đã hủy chuyến ${label}`);
      console.info(`[dieu-hanh] hủy chuyến ${label}: RPC ${Math.round(performance.now() - t0)}ms`);
      onClose();
      applyTrip(t.id, { status: 'huy', cancel_reason: 'Điều hành hủy chuyến' });
      applyCrew(t.id, crew.filter((c) => c.trip_id === t.id).map((c) => ({ ...c, active: false })));   // DB chỉ gắn cờ active=false, không xóa dòng
      refreshTrips(0);
    } catch (e) {
      toast('error', errMsg(e));
    }
  }
  // Mở khóa sửa xe / lái / vé cho chuyến đã xuất bến (set_trip_edit_lock — database kiểm tra lại)
  async function unlockTrip() {
    const t0 = performance.now();
    try {
      await rpc('set_trip_edit_lock', { p_trip_id: t.id, p_unlock: true });
      toast('ok', 'Đã mở khóa, có thể sửa hoặc hủy chuyến');
      console.info(`[dieu-hanh] mở khóa chuyến ${label}: RPC ${Math.round(performance.now() - t0)}ms`);
      applyTrip(t.id, { edit_unlocked_at: new Date().toISOString() });
      refreshTrips(0);
    } catch (e) {
      toast('error', errMsg(e));
    }
  }
  return (
    <Modal title={label} solid cls={canAssign ? 'trip-pop trip-pop-assigning' : 'trip-pop'} onClose={onClose}>
      <div ref={anchorRef} className={`trip-detail-layout${canAssign ? ' is-assigning' : ''}`}>
        <section className="trip-detail-summary" aria-label="Thông tin chuyến">
          <div className="trip-detail-overview">
            {/* Tối giản popup: trạng thái chuyến, xe (biển số) và lái xe hiện tại — mọi cảnh báo/văn bản phụ đã dọn */}
            <p className="small trip-current-status">Trạng thái: {t.status === 'huy' ? 'Đã hủy' : xuatBen ? 'Đã xuất bến' : 'Đang mở'}</p>
            <p className="small trip-current-assignment">{veh ? `Xe ${veh.plate}` : 'Chưa xếp xe'} · {(() => { const names = mine.filter((c) => c.role.startsWith('lai_xe')).map((c) => person(c.staff_id)); const px = mine.find((c) => c.role === 'phu_xe'); return `${names.length ? `Lái: ${names.join(', ')}` : 'Chưa xếp lái'}${px ? ` · Phụ xe: ${person(px.staff_id)}` : ''}`; })()}</p>
            {order && <p className="muted small">Lệnh số {order.order_no}</p>}
            {editLocked && <p className="muted small">Chuyến đã xuất bến và đang khóa sửa. Mở khóa để thay đổi xe hoặc tổ lái.</p>}
          </div>
          <div className="actions trip-acts trip-detail-actions">
            {(ok || order) && <button type="button" className="btn primary" aria-label={`In lệnh ${label}`} onClick={() => { onClose(); void printOrder(t); }}>In lệnh</button>}
            {t.status === 'mo' && xuatBen && !t.edit_unlocked_at && (
              <button type="button" className="btn small" aria-label={`Mở khóa ${label}`} onClick={() => void unlockTrip()}>Mở khóa</button>
            )}
            {huyDuoc && (
              <button type="button" className="btn small danger-text" aria-label={`Hủy chuyến ${label}`} onClick={() => void cancelTrip()}>Hủy chuyến</button>
            )}
            {t.status === 'huy' && canEdit && <Reopen tripId={t.id} refresh={refreshTrips} onDone={onClose} />}
          </div>
        </section>
        {canAssign && (
          <section className="trip-assign-panel" id={`trip-assign-${t.id}`} aria-label={`Xếp xe ${label}`}>
            <Assign {...props} trip={t} onClose={onClose} />
          </section>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Form xếp xe (ngay trong popup chuyến) */

function Assign(props: Ctx & { trip: Trip; onClose: () => void }) {
  // Form mở ngay trong popup chi tiết chuyến (Dạng thẻ lẫn Dạng bảng); bộ chọn xe / lái xe bung tại chỗ bằng InlinePick.
  // Nút Mở khóa khi chuyến khóa nằm ở thanh nút của popup, không lặp trong form.
  const { trip, crew, vehicles, staff, routes, trips, applyTrip, applyCrew, refreshTrips, onClose } = props;
  const toast = useToast();
  const currentDrivers = crew.filter((c) => c.trip_id === trip.id && c.role.startsWith('lai_xe') && c.active).sort((a, b) => a.role.localeCompare(b.role, 'en', { numeric: true })).map((c) => c.staff_id);
  const cur = (role: string) => crew.find((c) => c.trip_id === trip.id && c.role === role && c.active)?.staff_id ?? '';
  const [f, setF] = useState({ vehicle: trip.vehicle_id ?? '', drivers: currentDrivers, px: cur('phu_xe') });
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const saveLockRef = useRef(false);   // khóa đồng bộ: hai lần bấm trước khi React kịp vẽ lại không được gửi hai RPC
  const [applied, setApplied] = useState(''); const baseline = useRef<AssignDraft | null>(null);
  const draft = useBusinessDraft<AssignDraft>({ form: 'trip-assign', scope: trip.id, tenantId: props.tenantId, userId: props.me.id, schema: 1, validate: validAssign });
  useEffect(() => { if (!draft.ready || applied === draft.key) return; setApplied(draft.key); if (draft.restored) { setF({ vehicle: draft.restored.vehicle, drivers: draft.restored.drivers ?? [draft.restored.d1, draft.restored.d2].filter((x): x is string => !!x), px: draft.restored.px }); setReason(draft.restored.reason); baseline.current = draft.restored; } else baseline.current = { ...f, reason }; }, [draft.ready, draft.key, draft.restored, applied]);
  useEffect(() => { if (draft.ready && applied === draft.key) { const next = { ...f, reason }; if (formChanged(next, baseline.current)) draft.save(next); } }, [f, reason, draft.ready, draft.key, draft.save, applied]);
  // Chuyến đã xuất bến và chưa mở khóa: không sửa xe / lái / vé (DB chặn), chỉ mở khóa
  const locked = !!trip.departed_at && !trip.edit_unlocked_at;
  // Lái xe multi-choice: giữ lại cả nhân sự không còn hoạt động đang được gán để tránh mất dữ liệu cũ.
  const drivers = staff.filter((s) => s.position === 'lai_xe' && (s.is_active || f.drivers.includes(s.id)));
  const helpers = staff.filter((s) => s.is_active || s.id === f.px);
  const tripTimeLabel = (other: Trip) => `${hhmm(other.depart_at)} ${dirName(routes.find((r) => r.id === other.route_id), other.direction)}`;
  const availability = useMemo(() => {
    const byVehicle = new Map<string, Trip>();
    const byStaff = new Map<string, Trip>();
    const crewByTrip = new Map<string, Crew[]>();
    for (const member of crew) {
      if (!member.active) continue;
      const members = crewByTrip.get(member.trip_id) ?? [];
      members.push(member);
      crewByTrip.set(member.trip_id, members);
    }
    for (const other of trips) {
      if (other.id === trip.id || other.status !== 'mo' || !tripsOverlap(trip, other)) continue;
      if (other.vehicle_id && !byVehicle.has(other.vehicle_id)) byVehicle.set(other.vehicle_id, other);
      for (const member of crewByTrip.get(other.id) ?? []) {
        if (!byStaff.has(member.staff_id)) byStaff.set(member.staff_id, other);
      }
    }
    return { byVehicle, byStaff };
  }, [crew, trips, trip.id, trip.depart_at, trip.arrive_at]);
  const vehicleUse = (vehicleId: string) => availability.byVehicle.get(vehicleId);
  const staffUse = (staffId: string) => availability.byStaff.get(staffId);
  const vehicleAvailability = (v: Vehicle) => {
    const inUse = vehicleUse(v.id);
    if (!v.is_active) return { label: 'Ngừng hoạt động', detail: 'Xe đang ngừng sử dụng', blocked: true, inUse: undefined as Trip | undefined };
    if (inUse) return { label: 'Đang dùng', detail: `Trùng giờ với ${tripTimeLabel(inUse)}`, blocked: true, inUse };
    return { label: 'Khả dụng', detail: 'Không thấy trùng giờ trong lịch ngày này', blocked: false, inUse: undefined as Trip | undefined };
  };
  const staffAvailability = (staffId: string) => {
    const member = staff.find((s) => s.id === staffId);
    const inUse = staffUse(staffId);
    if (!member?.is_active) return { label: 'Ngừng hoạt động', detail: 'Nhân sự đang ngừng hoạt động', blocked: true, inUse: undefined as Trip | undefined };
    if (inUse) return { label: 'Đang có chuyến', detail: `Trùng giờ với ${tripTimeLabel(inUse)}`, blocked: true, inUse };
    return { label: 'Khả dụng', detail: 'Không thấy trùng giờ trong lịch ngày này', blocked: false, inUse: undefined as Trip | undefined };
  };
  const vehicleOptions = vehicles.filter((v) => v.is_active || v.id === f.vehicle)
    .sort((a, b) => Number(!!vehicleUse(a.id)) - Number(!!vehicleUse(b.id)) || a.plate.localeCompare(b.plate, 'vi', { numeric: true }));
  // Dữ liệu cho bộ chọn tại chỗ: dòng CHỈ hiện biển số / tên tài xế (không badge trạng thái);
  // guard trùng giờ / ngừng hoạt động giữ nguyên qua disabled + tooltip.
  const staffItems = (list: { id: string; full_name: string }[], curId: string) => list.map((s) => {
    const st = staffAvailability(s.id);
    // Chỉ chú thích khi KHÔNG chọn được (guard); item bình thường không ghi trạng thái.
    return { id: s.id, title: s.full_name, disabled: locked || (st.blocked && s.id !== curId), hint: st.blocked ? `${st.label}${st.inUse ? ` · ${tripTimeLabel(st.inUse)}` : ''}` : undefined };
  });
  const vehicleItems = vehicleOptions.map((v) => {
    const st = vehicleAvailability(v);
    return { id: v.id, title: v.plate, disabled: locked || (st.blocked && v.id !== f.vehicle), hint: st.blocked ? `${st.label}${st.inUse ? ` · ${tripTimeLabel(st.inUse)}` : ''}` : undefined };
  });
  const driverItems = staffItems(drivers, '').map((it) => ({ ...it, disabled: locked || (it.disabled && !f.drivers.includes(it.id)) }));
  const pxItems = staffItems(helpers.filter((s) => !f.drivers.includes(s.id) || s.id === f.px), f.px).map((it) => f.drivers.includes(it.id) ? { ...it, disabled: it.id !== f.px || locked, hint: 'Đã chọn làm lái xe' } : it);

  async function save(withReason: boolean) {
    if (saveLockRef.current) return;   // chặn bấm kép / bấm nhanh lặp request (khóa ref, không phụ thuộc state đã cũ)
    saveLockRef.current = true;
    setBusy(true);
    const tSend = performance.now();
    try {
      const r = await rpc<{ saved: boolean; warnings: string[] }>('assign_trip_multi', {
        p_trip_id: trip.id, p_vehicle_id: f.vehicle || null, p_drivers: f.drivers,
        p_assistant: f.px || null, p_reason: withReason ? reason.trim() || 'Đã xem cảnh báo, vẫn xếp' : null,
      });
      const tRecv = performance.now();
      if (!r.saved) {
        setWarnings(r.warnings);
        console.info(`[xep-xe] ${tripTimeLabel(trip)}: RPC trả cảnh báo sau ${Math.round(tRecv - tSend)}ms (chưa lưu, chờ xác nhận)`);
        return;
      }
      // Xóa bản nháp (đã lưu thành công) rồi cập nhật cục bộ ĐÚNG những gì RPC vừa ghi (xe + nhóm lái; DB đã
      // kiểm tra quyền/trùng giờ) → ô lưới và popup phản hồi tức thì, không chờ nạp lại toàn bộ.
      // DB vẫn được đối chiếu bằng refreshTrips ở dưới (chỉ nạp chuyến + lái + lệnh của ngày, không nạp tuyến/xe/lái).
      draft.clear(); baseline.current = null;
      applyTrip(trip.id, { vehicle_id: f.vehicle || null, assign_note: withReason ? (reason.trim() || 'Đã xem cảnh báo, vẫn xếp') : null });
      applyCrew(trip.id, [...f.drivers.map((id, index) => ({ trip_id: trip.id, role: `lai_xe_${index + 1}`, staff_id: id, active: true })), ...(f.px ? [{ trip_id: trip.id, role: 'phu_xe', staff_id: f.px, active: true }] : [])]);
      toast('ok', 'Đã xếp xe cho chuyến');
      // Mốc thời gian phục vụ rà độ trễ: bấm → gửi RPC → nhận phản hồi → UI cập nhật xong
      console.info(`[xep-xe] ${tripTimeLabel(trip)}: bấm→nhận RPC ${Math.round(tRecv - tSend)}ms · cập nhật UI ${Math.round(performance.now() - tRecv)}ms`);
      onClose();          // đóng modal sau khi lưu thành công
      refreshTrips(1000); // gộp với echo Realtime của chính thao tác này: UI đã cập nhật cục bộ, chỉ đối chiếu DB một lần
    } catch (e) {
      const msg = errMsg(e);
      toast('error', /trips_vehicle_no_overlap|trip_crew_no_overlap/.test(msg) ? 'Xe hoặc nhân sự vừa được xếp chuyến khác, tải lại để xem' : msg);
      refreshTrips(500);  // có lỗi: kéo dữ liệu mới nhất về để form không hiển thị sai trạng thái
    } finally {
      saveLockRef.current = false;
      setBusy(false);
    }
  }

  async function setLock(unlock: boolean) {
    const t0 = performance.now();
    try {
      await rpc('set_trip_edit_lock', { p_trip_id: trip.id, p_unlock: unlock });
      toast('ok', unlock ? 'Đã mở khóa, có thể sửa hoặc hủy chuyến' : 'Đã khóa lại chuyến');
      console.info(`[dieu-hanh] ${unlock ? 'mở khóa' : 'khóa lại'} chuyến: RPC ${Math.round(performance.now() - t0)}ms`);
      applyTrip(trip.id, unlock ? { edit_unlocked_at: new Date().toISOString() } : { edit_unlocked_at: null });
      refreshTrips(0);
    } catch (e) {
      toast('error', errMsg(e));
    }
  }

  return (
    <div className="sub form trip-assign-form" aria-busy={busy}>
      <div className="grid2 trip-assign-grid">
        <label>Xe
          <InlinePick label="Xe" title="Chọn xe" value={f.vehicle} items={vehicleItems} disabled={locked || busy}
            onPick={(id) => { setF((prev) => ({ ...prev, vehicle: id })); setWarnings(null); }}
            placeholder="Chưa xếp" searchLabel="Tìm xe theo biển số" searchPlaceholder="60F-004.05 hoặc số đuôi 004.05" clearLabel="Chưa xếp xe" />
        </label>
        <label>Lái xe
          <MultiInlinePick label="Lái xe" title="Chọn lái xe" values={f.drivers} items={driverItems} disabled={locked || busy}
            onChange={(ids) => { setF((prev) => ({ ...prev, drivers: ids, px: ids.includes(prev.px) ? '' : prev.px })); setWarnings(null); }}
            placeholder="Chọn một hoặc nhiều lái xe" searchLabel="Tìm lái xe" searchPlaceholder="Tên lái xe" />
        </label>
        <label>Phụ xe
          <InlinePick label="Phụ xe" title="Chọn phụ xe" value={f.px} items={pxItems} disabled={locked || busy}
            onPick={(id) => { setF((prev) => ({ ...prev, px: id })); setWarnings(null); }}
            placeholder="Không có" searchLabel="Tìm nhân viên" searchPlaceholder="Tên nhân viên" clearLabel="Không có" />
        </label>
      </div>
      {warnings && (
        <div className="warn small">
          <b>Cần lưu ý trước khi xếp:</b>
          <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          <label>Lý do vẫn xếp (không bắt buộc)<input value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="vd: dừng nghỉ 20 phút ở Long Thành" /></label>
        </div>
      )}
      <div className="actions trip-acts trip-assign-actions">
        {!locked && !warnings && <button type="button" className="btn small primary" disabled={busy} onClick={() => void save(false)}>{busy ? 'Đang lưu…' : 'Lưu xếp xe'}</button>}
        {!locked && warnings && <button type="button" className="btn small primary" disabled={busy} onClick={() => void save(true)}>{busy ? 'Đang lưu…' : 'Vẫn lưu'}</button>}
        <button type="button" className="btn small link" disabled={busy} onClick={() => { draft.clear(); onClose(); }}>Hủy thay đổi</button>
        {!locked && trip.departed_at && <button type="button" className="btn small" disabled={busy} onClick={() => void setLock(false)}>Khóa lại</button>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Bộ chọn xe / lái xe MỞ TẠI CHỖ (không mở lớp popup thứ hai) */

interface PickItem { id: string; title: string; keywords?: string; disabled?: boolean; hint?: string }

/** Bỏ dấu + bỏ ký tự đặc biệt để tìm "van tai"/"tai"/"004.05"/"00405" đều ra (giống SelectSheet dùng ở module khác). */
const fold = (s: string) => s.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');

/** Ô chọn bung ô tìm kiếm + danh sách NGAY TRONG popup xếp xe (thay SelectSheet vốn mở bottom-sheet chồng lên popup):
 *  - Một popup duy nhất: chọn xong tự thu lại; ESC chỉ đóng bộ chọn (không đóng popup chuyến);
 *    bấm ra ngoài (ô khác, nơi khác) cũng tự thu.
 *  - Chạy tốt trên mobile: danh sách cuộn nội bộ, ô tìm kiếm tự focus, tự cuộn tới chỗ trống trong khung popup.
 */
function MultiInlinePick(props: { label: string; title: string; values: string[]; items: PickItem[]; onChange: (ids: string[]) => void;
  placeholder?: string; searchLabel?: string; searchPlaceholder?: string; disabled?: boolean }) {
  const { label, title, values, items, onChange, placeholder = 'Chọn', searchLabel = 'Tìm nhanh', searchPlaceholder, disabled } = props;
  const [open, setOpen] = useState(false); const [q, setQ] = useState('');
  const root = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null);
  const fq = fold(q); const list = fq ? items.filter((i) => fold(`${i.title} ${i.keywords ?? ''}`).includes(fq)) : items;
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => { input.current?.focus({ preventScroll: true }); root.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    // Close on click (not pointerdown): collapsing the list on pointerdown can move an outside
    // button before its click event is dispatched, swallowing actions such as "Lưu xếp xe".
    const off = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('click', off, true); document.addEventListener('keydown', key, true);
    return () => { cancelAnimationFrame(id); document.removeEventListener('click', off, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  const selected = values.map((id) => items.find((i) => i.id === id) ?? { id, title: 'Nhân sự không còn trong danh sách' });
  const toggle = (item: PickItem) => { if (item.disabled && !values.includes(item.id)) return; onChange(values.includes(item.id) ? values.filter((x) => x !== item.id) : [...values, item.id]); setQ(''); };
  return <div className="multi-pick" ref={root}>
    <div className="multi-chips" aria-label={`${label} đã chọn`}>
      {selected.map((item) => <span className="multi-chip" key={item.id}>{item.title}<button type="button" aria-label={`Xóa ${item.title}`} disabled={disabled} onClick={() => onChange(values.filter((x) => x !== item.id))}>×</button></span>)}
      {!selected.length && <span className="muted small">{placeholder}</span>}
    </div>
    <button type="button" className="sss-tr multi-trigger" aria-label={label} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={() => setOpen((v) => !v)}><span>{open ? 'Đóng danh sách' : 'Thêm lái xe'}</span><span className="sss-chev">▾</span></button>
    {open && <div className="ipk multi-listbox"><input ref={input} className="ipk-q" type="search" aria-label={searchLabel} placeholder={searchPlaceholder ?? 'Tìm nhanh…'} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="ipk-list" role="listbox" aria-label={title} aria-multiselectable="true">
        {list.map((it) => <button key={it.id} type="button" role="option" aria-selected={values.includes(it.id)} disabled={it.disabled && !values.includes(it.id)} title={it.hint}
          className={`ipk-it${values.includes(it.id) ? ' on' : ''}`} onClick={() => toggle(it)}><span className="ipk-name">{it.title}</span>{values.includes(it.id) && <span className="ipk-check">✓</span>}</button>)}
        {!list.length && <p className="ipk-empty muted small">Không tìm thấy.</p>}
      </div>
    </div>}
  </div>;
}

function InlinePick(props: { label: string; title: string; value: string; items: PickItem[]; onPick: (id: string) => void;
  placeholder?: string; searchLabel?: string; searchPlaceholder?: string; clearLabel?: string | null; disabled?: boolean }) {
  const { label, title, value, items, onPick, placeholder = 'Chưa xếp', searchLabel = 'Tìm nhanh', searchPlaceholder, clearLabel = 'Chưa xếp', disabled } = props;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const trRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const qRef = useRef<HTMLInputElement>(null);
  const sel = items.find((i) => i.id === value);
  const fq = fold(q);
  const list = fq ? items.filter((i) => fold(`${i.title} ${i.keywords ?? ''}`).includes(fq)) : items;
  useEffect(() => {
    if (!open) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const id = window.requestAnimationFrame(() => {
      qRef.current?.focus({ preventScroll: true });
      boxRef.current?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    });
    // ESC thu bộ chọn trước, không lan xuống popup chuyến (bắt pha capture rồi chặn lan truyền)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    // Bấm ngoài bộ chọn (ô khác / ngoài popup) → tự thu, cho phép mở thẳng bộ chọn khác.
    // Thu khi CLICK (không phải pointerdown): danh sách co lại ngay lúc nhấn có thể làm nút bên ngoài dịch chuyển,
    // khiến click của nút đó (vd. Đóng popup, Lưu xếp xe) bị mất — cùng lý do với MultiInlinePick.
    const off = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!boxRef.current?.contains(t) && !trRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', key, true);
    document.addEventListener('click', off, true);
    return () => {
      window.cancelAnimationFrame(id);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('click', off, true);
    };
  }, [open]);
  const pick = (id: string) => { onPick(id); setOpen(false); setQ(''); };
  return (
    <>
      <button ref={trRef} type="button" className="sss-tr" aria-label={label} aria-haspopup="listbox" aria-expanded={open}
        disabled={disabled} onClick={() => { setQ(''); setOpen((v) => !v); }}>
        <span className={`sss-val${sel ? '' : ' ph'}`}>{sel ? sel.title : placeholder}</span>
        <span className="sss-chev" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div ref={boxRef} className="ipk" onClick={(e) => e.preventDefault()}>
          <input ref={qRef} className="ipk-q" type="search" aria-label={searchLabel} autoComplete="off"
            placeholder={searchPlaceholder ?? 'Tìm nhanh…'} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ipk-list" role="listbox" aria-label={title}>
            {clearLabel !== null && (
              <button type="button" role="option" aria-selected={!value} className={`ipk-it${!value ? ' on' : ''}`} onClick={() => pick('')}>{clearLabel}</button>
            )}
            {list.map((it) => (
              <button key={it.id} type="button" role="option" aria-selected={value === it.id} disabled={it.disabled} title={it.hint}
                className={`ipk-it${value === it.id ? ' on' : ''}`} onClick={() => pick(it.id)}>
                <span className="ipk-name">{it.title}</span>
                {value === it.id && <span className="ipk-check" aria-hidden="true">✓</span>}
              </button>
            ))}
            {list.length === 0 && <p className="ipk-empty muted small">Không tìm thấy.</p>}
          </div>
        </div>
      )}
    </>
  );
}
