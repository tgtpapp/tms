import { dirName } from '../lib/routes';
import { applyFilter, byPair, GridView, RouteFilterBar, useBoardFilter, useTripSeats, VehicleUsage, type Group } from '../components/DispatchBoard';
import { Modal } from '../components/Modal';
import { focusFirstField, revealEdit } from '../lib/editFocus';
import { ScheduleImport } from '../components/ScheduleImport';
import { DispatchPapers } from '../components/DispatchPapers';
import { MiniCal } from '../components/MiniCal';
import { lunarShort } from '../lib/lunar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fmtDate, today } from '../components/Documents';
import { OrderIssue } from '../components/OrderIssue';
import type { Permissions } from '../lib/permissions';
import { errMsg, rpc, supabase, type AccountContext } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { Transfers } from './Transfers';
import { LICH_DOI_EVENT } from '../lib/tabCommand';

type Dir = 'di' | 've';
/** Từ số chỗ này trở lên mới hiện ô lái xe 2 và phụ xe khi xếp xe */
const CREW_BIG_SEATS = 30;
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
interface Crew { trip_id: string; role: 'lai_xe_1' | 'lai_xe_2' | 'phu_xe'; staff_id: string; active: boolean }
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

  // Chuyến của ngày đang xem, lái xe và đơn vận chuyển của các chuyến đó: nạp lại khi chuyến đổi
  const loadChuyen = useCallback(async () => {
    const tr = await supabase.from('trips').select('id, route_id, direction, schedule_id, service_date, depart_at, arrive_at, status, vehicle_id, cancel_reason, assign_note, note, vehicle_type_id, departed_at, edit_unlocked_at')
      .eq('service_date', day).order('depart_at');
    if (tr.error) return toast('error', tr.error.message);
    // Gồm cả chuyến đã hủy: màn hình ẩn / hiện theo nút "Hiện chuyến đã hủy"
    const tripList = (tr.data ?? []) as Trip[];
    const ids = tripList.map((t) => t.id);
    const [c, o] = ids.length
      ? await Promise.all([
        supabase.from('trip_crew').select('trip_id, role, staff_id, active').in('trip_id', ids),
        supabase.from('transport_order_legs').select('trip_id, order_id').in('trip_id', ids).then(async (lg) => {
          const L = (lg.data ?? []) as { trip_id: string; order_id: string }[];
          const os = L.length ? ((await supabase.from('transport_orders').select('id, order_no, valid_from, valid_to, issued_at').in('id', [...new Set(L.map((x) => x.order_id))])).data ?? []) as (Omit<Order, 'trip_id'> & { id: string })[] : [];
          return { data: L.flatMap((x) => { const o = os.find((y) => y.id === x.order_id); return o ? [{ ...o, trip_id: x.trip_id }] : []; }), error: null };
        }),
      ])
      : [{ data: [], error: null }, { data: [], error: null }];
    if (c.error || o.error) return toast('error', (c.error ?? o.error)!.message);
    setOrders((o.data ?? []) as Order[]);
    setTrips(tripList);
    setCrew((c.data ?? []) as Crew[]);
  }, [day, toast]);

  // Sau thao tác (xếp xe, thêm, hủy, mở lại, tạo chuyến): nạp lại đầy đủ
  const load = useCallback(async () => {
    await Promise.all([loadTinh(), loadChuyen()]);
  }, [loadTinh, loadChuyen]);

  useEffect(() => {
    void loadTinh();
  }, [loadTinh]);

  useEffect(() => {
    void loadChuyen();
  }, [loadChuyen]);

  // Realtime: chuyến của ngày này và lái xe đổi (máy khác, đồng bộ Vexere) → nạp lại chuyến ngay, gộp các thay đổi trong 1 giây
  const liveRef = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void loadChuyen(), 1000); };
    const ch = supabase.channel(`dieu-hanh-${day}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips', filter: `service_date=eq.${day}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_crew' }, soon)
      .subscribe((status) => { liveRef.current = status === 'SUBSCRIBED'; });
    return () => {
      clearTimeout(timer);
      liveRef.current = false;
      void supabase.removeChannel(ch);
    };
  }, [day, loadChuyen]);

  // Dự phòng khi realtime chưa kết nối: nạp lại chuyến mỗi 15 giây (tab đang mở). Quay lại tab hoặc sau lệnh Vexere thì nạp ngay
  useEffect(() => {
    const tick = () => { if (!document.hidden && !liveRef.current) void loadChuyen(); };
    const t = setInterval(tick, 15000);
    const vis = () => { if (!document.hidden) void loadChuyen(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener(LICH_DOI_EVENT, vis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener(LICH_DOI_EVENT, vis);
    };
  }, [loadChuyen]);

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
/** Chuẩn hóa để tìm xe bằng toàn bộ biển số hoặc chỉ vài số cuối (60F-004.05 / 004.05 / 05). */
const normalizePlate = (value: string) => value.trim().toLocaleLowerCase('vi').replace(/[^a-z0-9]/g, '');
const tripsOverlap = (a: Pick<Trip, 'depart_at' | 'arrive_at'>, b: Pick<Trip, 'depart_at' | 'arrive_at'>) =>
  Date.parse(a.depart_at) < Date.parse(b.arrive_at) && Date.parse(b.depart_at) < Date.parse(a.arrive_at);

function TripDay(props: Ctx & { day: string; setDay: (d: string) => void }) {
  const { routes, trips, crew, vehicles, staff, orders, vtypes, canEdit, canImport, canCancel, printOrder, reload, day, setDay, tenantId, canArchive, me } = props;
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
  // Hủy chuyến từ popup: chuyến đã tự ghi xuất bến mà chưa bán vé / chưa in lệnh vẫn hủy được (database kiểm tra lại)
  async function cancelTrip(t: Trip, label: string) {
    if (!window.confirm(`Hủy chuyến ${label}?\nChuyến sẽ rời khỏi bảng điều hành.`)) return;
    try {
      await rpc('cancel_trip', { p_trip_id: t.id, p_reason: 'Điều hành hủy chuyến' });
      toast('ok', `Đã hủy chuyến ${label}`);
      await reload();
    } catch (e) {
      toast('error', errMsg(e));
    }
  }
  // Mở khóa sửa từ thanh nút popup (cùng logic nút Mở khóa trong form xếp xe: set_trip_edit_lock)
  async function unlockTrip(t: Trip) {
    try {
      await rpc('set_trip_edit_lock', { p_trip_id: t.id, p_unlock: true });
      toast('ok', 'Đã mở khóa, có thể sửa hoặc hủy chuyến');
      await reload();
    } catch (e) {
      toast('error', errMsg(e));
    }
  }
  async function setTripType(id: string, type: string) {
    if (!type) return;
    try {
      await rpc('set_trip_vehicle_type', { p_trip_id: id, p_vehicle_type_id: type });
      toast('ok', 'Đã chọn sơ đồ ghế cho chuyến');
      await reload();
    } catch (e) {
      toast('error', errMsg(e));
    }
  }
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  // Chạm vào thẻ chuyến (Dạng thẻ): popup thao tác nhanh Xếp xe / In lệnh.
  // Form xếp xe được bung ngay trong popup này, không mở thêm một lớp Modal.
  const [tripMenu, setTripMenu] = useState<string | null>(null);
  const [assignInline, setAssignInline] = useState(false);
  const closeTripMenu = () => { setTripMenu(null); setAssignInline(false); };
  const openTrip = open ? shown.find((t) => t.id === open) : undefined;
  // Mở form xếp xe (Dạng thẻ: form nằm trong thẻ tuyến; Dạng bảng: form nằm trong popup, popup tự focus):
  // cuộn tới form, làm nổi bật 2 giây, focus ô đầu tiên
  useEffect(() => {
    if (!open) return;
    const form = document.querySelector<HTMLElement>('.rc-assign');
    if (!form) return;
    revealEdit(form);
    focusFirstField(form);
  }, [open]);
  const [extra, setExtra] = useState<{ route_id: string; direction: Dir; time: string; note: string } | null>(null);
  const seatsOf = (typeId: string) => { const v = vtypes.find((x) => x.id === typeId); return v ? v.reg_seats + v.reg_berths : 0; };
  const person = (id: string) => staff.find((s) => s.id === id)?.full_name ?? '?';
  // Thông tin một chuyến cho ô lưới Dạng thẻ (dùng chung cho đếm, màu ô và popup)
  const tripInfo = (t: Trip) => {
    const mine = crew.filter((c) => c.trip_id === t.id && (c.active || t.status === 'huy'));
    const veh = vehicles.find((v) => v.id === t.vehicle_id);
    const d1 = mine.find((c) => c.role === 'lai_xe_1');
    const lai = mine.find((c) => c.role !== 'phu_xe');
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
      await reload();
    } catch (e) {
      toast('error', errMsg(e));
    }
  }

  async function addExtra() {
    if (!extra?.route_id || !extra.time) return toast('error', 'Chọn tuyến và giờ');
    try {
      await rpc('add_extra_trip', { p_route_id: extra.route_id, p_direction: extra.direction, p_date: day, p_time: extra.time, p_note: extra.note || null });
      toast('ok', `Đã thêm chuyến tăng cường ${extra.time}`);
      setExtra(null);
      await reload();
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
        {canEdit && !extra && day >= today() && (
          <button type="button" className="btn small primary" onClick={() => setExtra({ route_id: routes.find((r) => r.is_active)?.id ?? '', direction: 'di', time: '', note: '' })}>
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
          <button className="btn small link" onClick={() => setExtra(null)}>Thôi</button>
        </div>
      )}

      <RouteFilterBar routes={routes} trips={visible} crew={crew} f={f} setF={setF} canEditGroups={canEdit} view={view} setView={setView} showHuy={showHuy} setShowHuy={setShowHuy} onGroups={setGroups}
        stats={`${open_.length} chuyến · ${ready} đủ · ${open_.length - ready} chưa xếp · ${trips.length - open_.length} hủy`} />
      {trips.length === 0 && <p className="muted">Không có chuyến trong ngày.</p>}
      {view === 'bang' && (
        <>
          <GridView routes={routes} trips={shown} crew={crew} vehicles={vehicles} staff={staff} canEdit={canEdit} onOpen={(t) => { revealEdit(document.querySelector(`[data-trip="${t.id}"]`)); setOpen(t.id); }} />
          {openTrip && openTrip.status === 'huy' && (
            <Modal title={`Chuyến đã hủy ${hhmm(openTrip.depart_at)} ${dirName(routes.find((r) => r.id === openTrip.route_id), openTrip.direction)}`}
                   onClose={() => setOpen(null)}>
              <p className="small">{openTrip.cancel_reason ? `Lý do: ${openTrip.cancel_reason}` : 'Chuyến này đã bị hủy.'}</p>
              <div className="actions">
                {day >= today() && canEdit && <Reopen tripId={openTrip.id} reload={reload} onDone={() => setOpen(null)} />}
                <button className="btn small" onClick={() => setOpen(null)}>Đóng</button>
              </div>
            </Modal>
          )}
          {openTrip && openTrip.status !== 'huy' && (
            <Modal wide title={`Xếp xe ${hhmm(openTrip.depart_at)} ${dirName(routes.find((r) => r.id === openTrip.route_id), openTrip.direction)}`}
                   onClose={() => setOpen(null)}>
              <Assign {...props} trip={openTrip} onClose={() => setOpen(null)} standalone />
            </Modal>
          )}
        </>
      )}
      {view === 'ds' && (
        <div className="rc-list">
          {routeKeys.map(({ k, r, d }) => {
            const T = shown.filter((t) => `${t.route_id}|${t.direction}` === k).sort((a, b) => a.depart_at.localeCompare(b.depart_at));
            const nHuy = T.filter((t) => t.status === 'huy').length;
            const nOpen = T.length - nHuy;
            const nOk = T.filter((t) => tripInfo(t).ok).length;
            const openT = T.find((t) => t.id === open);
            const name = dirName(r, d);
            return (
              <section className="rc-card" key={k}>
                <header className="rc-head">
                  <div>
                    <b>{name}</b>
                    <small>{nOpen} chuyến · {nOk} đủ xe + lái{nOpen - nOk ? ` · ${nOpen - nOk} chưa xếp` : ''}{nHuy ? ` · ${nHuy} hủy` : ''}</small>
                  </div>
                  {canEdit && day >= today() && r && (
                    <button type="button" className="btn small" aria-label={`Tăng cường ${name}`}
                      onClick={() => { setExtra({ route_id: r.id, direction: d, time: '', note: '' }); document.getElementById('dh-extra')?.scrollIntoView({ block: 'center' }); }}>Tăng cường +</button>
                  )}
                </header>
                <div className="rc-grid">
                  {T.map((t) => {
                    const i = tripInfo(t);
                    const cap = t.vehicle_type_id ? seats.cap[t.vehicle_type_id] : undefined;
                    const label = `${hhmm(t.depart_at)} ${name}`;
                    // chạm để mở popup: có quyền, chuyến mở (hoặc đã hủy trong hôm nay để mở lại), và chưa mở form xếp xe
                    const tap = canEdit && open !== t.id && (t.status === 'mo' || (i.huy && day >= today()));
                    return (
                      <button key={t.id} type="button" className={`rc-cell ${i.state}`} disabled={!tap}
                              aria-label={tap ? `Thao tác chuyến ${label}` : `Chuyến ${label}`} data-trip={t.id}
                              onClick={(e) => { revealEdit(e.currentTarget); setAssignInline(false); setTripMenu(t.id); }}>
                        <span className="rc-top">
                          <b className={i.huy ? 'huy' : undefined}>{hhmm(t.depart_at)}</b>
                          <small>{seats.sold[t.id] ?? 0}|{cap ?? '?'}</small>
                        </span>
                        <span className="rc-pl" title={i.veh?.plate}>{i.veh ? plateSuffix(i.veh.plate) : <i>Chưa xếp xe</i>}</span>
                        <span className="rc-dr">{i.lai ? person(i.lai.staff_id) : <i>Chưa xếp lái</i>}</span>
                      </button>
                    );
                  })}
                </div>
                {openT && <div className="rc-assign"><Assign {...props} trip={openT} onClose={() => setOpen(null)} /></div>}
              </section>
            );
          })}
        </div>
      )}
      {tripMenu && (() => {
        const t = trips.find((x) => x.id === tripMenu);
        if (!t) return null;
        const label = `${hhmm(t.depart_at)} ${dirName(routes.find((r) => r.id === t.route_id), t.direction)}`;
        const mine = crew.filter((c) => c.trip_id === t.id && (c.active || t.status === 'huy'));
        const veh = vehicles.find((v) => v.id === t.vehicle_id);
        const lai = mine.find((c) => c.role !== 'phu_xe');
        const ok = t.status === 'mo' && !!veh && !!mine.find((c) => c.role === 'lai_xe_1');
        const order = orders.find((o) => o.trip_id === t.id);
        // Chuyến đã xuất bến: còn xóa được khi chưa bán vé và chưa in lệnh (database kiểm tra lại)
        const veDaBan = seats.sold[t.id] ?? 0;
        const xuatBen = !!t.departed_at;
        const huyDuoc = t.status === 'mo' && canCancel && (!xuatBen || (veDaBan === 0 && !order));
        return (
          <Modal title={label} solid cls={assignInline ? 'trip-pop trip-pop-assigning' : 'trip-pop'} onClose={closeTripMenu}>
            <div className={`trip-detail-layout${assignInline ? ' is-assigning' : ''}`}>
              <section className="trip-detail-summary" aria-label="Thông tin chuyến">
                <div className="trip-detail-overview">
                  <p className="small trip-current-assignment">{veh ? `Xe ${veh.plate}` : 'Chưa xếp xe'} · {lai ? `Lái: ${person(lai.staff_id)}` : 'Chưa xếp lái'}</p>
                  <p className="muted small">Đến {hhmm(t.arrive_at)}{t.schedule_id ? '' : ' · chuyến tăng cường'}</p>
                  {xuatBen && t.status === 'mo' && !t.edit_unlocked_at && (
                    <p className="muted small">Đã tự ghi xuất bến lúc {hhmm(t.departed_at!)}. Sửa xe / lái / vé cần bấm Mở khóa.</p>
                  )}
                  {t.status === 'mo' && canCancel && !huyDuoc && xuatBen && (
                    <p className="small state-sap_het">
                      Không hủy được vì chuyến đã xuất bến{veDaBan ? ` và đã bán ${veDaBan} vé` : ''}{order ? ' và đã in lệnh vận chuyển' : ''}.
                    </p>
                  )}
                  {t.status === 'mo' && veh && seatsOf(veh.vehicle_type_id) > 30 && !mine.some((c) => c.role === 'phu_xe' && c.active) && (
                    <p className="small state-sap_het">Xe trên 30 chỗ chưa có nhân viên phục vụ (phụ xe)</p>
                  )}
                  {t.status === 'mo' && !t.vehicle_type_id && (
                    <div className="small state-sap_het">Chưa có sơ đồ ghế (chưa bán vé được)
                      {canEdit && (
                        <select aria-label={`Sơ đồ ghế ${label}`} className="small-select" value="" onChange={(e) => void setTripType(t.id, e.target.value)}>
                          <option value="">Chọn loại xe…</option>
                          {vtypes.filter((v) => v.is_active).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </select>
                      )}
                    </div>
                  )}
                  {t.status === 'huy' && <p className="small">{t.cancel_reason ? `Lý do hủy: ${t.cancel_reason}` : 'Chuyến này đã bị hủy.'}</p>}
                  {order && <p className="muted small">Lệnh số {order.order_no}</p>}
                  {t.assign_note && <p className="muted small">Lý do xếp khi có cảnh báo: {t.assign_note}</p>}
                </div>
                <div className="actions trip-acts trip-detail-actions">
                  {t.status === 'mo' && canEdit && (
                    <button type="button" className="btn primary" aria-label={assignInline ? `Thu gọn xếp xe ${label}` : `Xếp xe ${label}`}
                      aria-expanded={assignInline} aria-controls={assignInline ? `trip-assign-${t.id}` : undefined} onClick={() => setAssignInline((shown) => !shown)}>
                      {assignInline ? 'Thu gọn xếp xe' : 'Xếp xe'}
                    </button>
                  )}
                  {(ok || order) && <button type="button" className="btn primary" aria-label={`In lệnh ${label}`} onClick={() => { closeTripMenu(); void printOrder(t); }}>In lệnh</button>}
                  {/* Mở khóa sửa xe / lái / vé cho chuyến đã xuất bến — giữ nguyên luồng hiện có */}
                  {t.status === 'mo' && xuatBen && !t.edit_unlocked_at && (
                    <button type="button" className="btn small" aria-label={`Mở khóa ${label}`} onClick={() => void unlockTrip(t)}>Mở khóa</button>
                  )}
                  {huyDuoc && (
                    <button type="button" className="btn small" aria-label={`Hủy chuyến ${label}`} onClick={() => { closeTripMenu(); void cancelTrip(t, label); }}>Hủy chuyến</button>
                  )}
                  {t.status === 'huy' && day >= today() && canEdit && <Reopen tripId={t.id} reload={reload} onDone={closeTripMenu} />}
                </div>
              </section>
              {assignInline && t.status === 'mo' && canEdit && (
                <section className="trip-assign-panel" id={`trip-assign-${t.id}`} aria-label={`Xếp xe ${label}`}>
                  <header className="trip-assign-heading">
                    <div>
                      <h3>Xếp xe chuyến này</h3>
                      <p className="muted small">Chọn xe và tổ lái ngay tại popup chuyến.</p>
                    </div>
                    <button type="button" className="btn small link" onClick={() => setAssignInline(false)}>Thu gọn</button>
                  </header>
                  <Assign {...props} trip={t} inline onClose={() => setAssignInline(false)} />
                </section>
              )}
            </div>
          </Modal>
        );
      })()}
      <VehicleUsage trips={trips} vehicles={vehicles} />
    </section>
  );
}

function Reopen({ tripId, reload, onDone }: { tripId: string; reload: () => Promise<void>; onDone?: () => void }) {
  const toast = useToast();
  return (
    <button className="btn small" onClick={async () => {
      try {
        await rpc('reopen_trip', { p_trip_id: tripId });
        toast('ok', 'Đã khôi phục chuyến, hãy xếp lại xe và lái xe');
        onDone?.();
        await reload();
      } catch (e) {
        toast('error', errMsg(e));
      }
    }}>Khôi phục</button>
  );
}

function Assign(props: Ctx & { trip: Trip; onClose: () => void; standalone?: boolean; inline?: boolean }) {
  // standalone: form mở một mình trong popup "Xếp xe" (Dạng bảng) — không có cửa sổ thao tác
  // ngoài nên giữ nút Mở khóa ngay trong form. Dạng thẻ: nút đã nằm ở thanh nút popup, bỏ nút trùng.
  // inline: form mở ngay trong popup chi tiết chuyến; giữ luồng xác nhận/lưu RPC hiện có.
  const { trip, crew, vehicles, vtypes, staff, licenses, routes, trips, reload, onClose, canCancel, standalone, inline = false } = props;
  const toast = useToast();
  const cur = (role: Crew['role']) => crew.find((c) => c.trip_id === trip.id && c.role === role && c.active)?.staff_id ?? '';
  const [f, setF] = useState({ vehicle: trip.vehicle_id ?? '', d1: cur('lai_xe_1'), d2: cur('lai_xe_2'), px: cur('phu_xe') });
  const [vehicleQuery, setVehicleQuery] = useState('');
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // Chuyến đã xuất bến và chưa mở khóa: không sửa xe / lái / vé (DB chặn), chỉ mở khóa
  const locked = !!trip.departed_at && !trip.edit_unlocked_at;
  const vType = vehicles.find((v) => v.id === f.vehicle)?.vehicle_type_id;
  // Xe từ 30 chỗ trở lên mới cần lái xe 2 / phụ xe; xe 16, 29 chỗ chỉ 1 tài xế (quy định tổ lái theo số chỗ: cần xác minh)
  const vt = vtypes.find((t) => t.id === vType);
  const big = !!vt && vt.reg_seats + vt.reg_berths >= CREW_BIG_SEATS;
  const showExtra = big || !!f.d2 || !!f.px;
  // Giữ cả nhân sự đang gắn với chuyến nếu đã ngừng hoạt động để hiện trạng thái rõ ràng, không làm mất lựa chọn hiện tại.
  const drivers = staff.filter((s) => s.position === 'lai_xe'
    && (s.is_active || (inline && (s.id === f.d1 || s.id === f.d2))));
  const helpers = staff.filter((s) => s.is_active || (inline && s.id === f.px));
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
    if (!v.is_active) return { label: 'Ngừng hoạt động', tone: 'inactive', detail: 'Xe đang ngừng sử dụng', blocked: true, inUse: undefined as Trip | undefined };
    if (inUse) return { label: 'Đang dùng', tone: 'busy', detail: `Trùng giờ với ${tripTimeLabel(inUse)}`, blocked: true, inUse };
    return { label: 'Khả dụng', tone: 'available', detail: 'Không thấy trùng giờ trong lịch ngày này', blocked: false, inUse: undefined as Trip | undefined };
  };
  const staffAvailability = (staffId: string) => {
    const member = staff.find((s) => s.id === staffId);
    const inUse = staffUse(staffId);
    if (!member?.is_active) return { label: 'Ngừng hoạt động', tone: 'inactive', detail: 'Nhân sự đang ngừng hoạt động', blocked: true, inUse: undefined as Trip | undefined };
    if (inUse) return { label: 'Đang có chuyến', tone: 'busy', detail: `Trùng giờ với ${tripTimeLabel(inUse)}`, blocked: true, inUse };
    return { label: 'Khả dụng', tone: 'available', detail: 'Không thấy trùng giờ trong lịch ngày này', blocked: false, inUse: undefined as Trip | undefined };
  };
  const vehicleSearch = normalizePlate(vehicleQuery);
  const vehicleOptions = vehicles.filter((v) => (v.is_active || v.id === f.vehicle)
    && (!vehicleSearch || normalizePlate(v.plate).includes(vehicleSearch)))
    .sort((a, b) => Number(!!vehicleUse(a.id)) - Number(!!vehicleUse(b.id)) || a.plate.localeCompare(b.plate, 'vi', { numeric: true }));
  const selectedVehicle = vehicles.find((v) => v.id === f.vehicle);
  const selectedVehicleState = selectedVehicle ? vehicleAvailability(selectedVehicle) : null;
  const hint = useMemo(() => (id: string) => {
    if (!vType) return '';
    const l = licenses.find((x) => x.staff_id === id && x.vehicle_type_id === vType);
    return l && !l.ok ? ` ✗ ${l.reason ?? ''}` : '';
  }, [licenses, vType]);

  async function save(withReason: boolean) {
    setBusy(true);
    let closed = false;
    try {
      const r = await rpc<{ saved: boolean; warnings: string[] }>('assign_trip', {
        p_trip_id: trip.id, p_vehicle_id: f.vehicle || null, p_driver1: f.d1 || null, p_driver2: showExtra ? f.d2 || null : null,
        p_assistant: showExtra ? f.px || null : null, p_reason: withReason ? reason.trim() || 'Đã xem cảnh báo, vẫn xếp' : null,
      });
      if (!r.saved) {
        setWarnings(r.warnings);
        return;
      }
      toast('ok', 'Đã xếp xe cho chuyến');
      if (inline) {
        // Cập nhật trips + trip_crew trước, để popup chi tiết và thẻ lịch phía sau cùng nhận dữ liệu mới.
        await reload();
        onClose();
        closed = true;
      } else {
        onClose();
        closed = true;
        await reload();
      }
    } catch (e) {
      const msg = errMsg(e);
      toast('error', /trips_vehicle_no_overlap|trip_crew_no_overlap/.test(msg) ? 'Xe hoặc lái xe vừa được xếp chuyến khác, tải lại để xem' : msg);
    } finally {
      if (!closed) setBusy(false);
    }
  }

  async function doCancel() {
    if (!window.confirm('Hủy chuyến này?')) return;
    try {
      await rpc('cancel_trip', { p_trip_id: trip.id, p_reason: 'Điều hành hủy chuyến' });
      toast('ok', 'Đã hủy chuyến');
      onClose();
      await reload();
    } catch (e) {
      toast('error', errMsg(e));
    }
  }

  async function setLock(unlock: boolean) {
    try {
      await rpc('set_trip_edit_lock', { p_trip_id: trip.id, p_unlock: unlock });
      toast('ok', unlock ? 'Đã mở khóa, có thể sửa hoặc hủy chuyến' : 'Đã khóa lại chuyến');
      await reload();
    } catch (e) {
      toast('error', errMsg(e));
    }
  }

  const d1State = f.d1 ? staffAvailability(f.d1) : null;
  const d2State = f.d2 ? staffAvailability(f.d2) : null;
  const pxState = f.px ? staffAvailability(f.px) : null;

  return (
    <div className={`sub form${inline ? ' trip-assign-form' : ''}`}>
      <div className={`grid2${inline ? ' trip-assign-grid' : ''}`}>
        {inline ? (
          <div className="trip-vehicle-picker">
            <label>Tìm xe theo biển số
              <input type="search" value={vehicleQuery} disabled={locked}
                onChange={(e) => setVehicleQuery(e.target.value)} placeholder="60F-004.05 hoặc số đuôi 004.05" />
            </label>
            <p className="trip-selected-vehicle" role="status">
              <span>{selectedVehicle ? <>Đang chọn: <b>{selectedVehicle.plate}</b></> : 'Chưa chọn xe'}</span>
              {selectedVehicleState && <span className={`trip-availability ${selectedVehicleState.tone}`}>{selectedVehicleState.label}</span>}
            </p>
            <div className="trip-vehicle-list" role="group" aria-label="Danh sách xe">
              {!vehicleSearch && (
                <button type="button" className={`trip-vehicle-option${!f.vehicle ? ' is-selected' : ''}`} aria-pressed={!f.vehicle} disabled={locked}
                  onClick={() => { setF({ ...f, vehicle: '' }); setWarnings(null); }}>
                  <span className="trip-vehicle-option-head"><b>Chưa xếp xe</b><span className="trip-availability neutral">Bỏ xe đang chọn</span></span>
                  <small>Để trống phương tiện cho chuyến này</small>
                </button>
              )}
              {vehicleOptions.map((v) => {
                const status = vehicleAvailability(v);
                const selected = f.vehicle === v.id;
                const type = vtypes.find((x) => x.id === v.vehicle_type_id);
                return (
                  <button key={v.id} type="button" className={`trip-vehicle-option ${status.tone}${selected ? ' is-selected' : ''}`}
                    aria-pressed={selected} disabled={locked || (status.blocked && !selected)}
                    title={`${v.plate} · ${status.label}${status.inUse ? ` · ${tripTimeLabel(status.inUse)}` : ''}`}
                    onClick={() => { setF({ ...f, vehicle: v.id }); setWarnings(null); }}>
                    <span className="trip-vehicle-option-head">
                      <b>{v.plate}</b><span className={`trip-availability ${status.tone}`}>{status.label}</span>
                    </span>
                    <small>{type?.name ?? 'Chưa gắn loại xe'} · {status.detail}</small>
                  </button>
                );
              })}
              {vehicleOptions.length === 0 && (
                <p className="muted small trip-vehicle-empty">
                  {vehicleSearch ? 'Không tìm thấy xe khớp số đã nhập.' : 'Chưa có xe đang hoạt động trong danh sách.'}
                </p>
              )}
            </div>
            <p className="muted small trip-picker-note">Trạng thái dựa trên lịch ngày đang tải; hệ thống vẫn kiểm tra trùng giờ lần cuối khi lưu.</p>
          </div>
        ) : (
          <label>Xe
            <select value={f.vehicle} onChange={(e) => { setF({ ...f, vehicle: e.target.value }); setWarnings(null); }}>
              <option value="">Chưa xếp</option>
              {vehicles.filter((v) => v.is_active || v.id === f.vehicle).map((v) => <option key={v.id} value={v.id}>{v.plate}</option>)}
            </select>
          </label>
        )}
        <label>Lái xe 1
          <select value={f.d1} disabled={inline && locked} onChange={(e) => { setF({ ...f, d1: e.target.value }); setWarnings(null); }}>
            <option value="">Chưa xếp</option>
            {drivers.map((s) => {
              const status = staffAvailability(s.id);
              return <option key={s.id} value={s.id} disabled={inline && status.blocked && s.id !== f.d1}>
                {s.full_name}{inline ? ` · ${status.label}${status.inUse ? `: ${tripTimeLabel(status.inUse)}` : ''}` : ''}{hint(s.id)}
              </option>;
            })}
          </select>
          {inline && d1State && <small className={`trip-person-status ${d1State.tone}`}><b>{d1State.label}</b> · {d1State.detail}{hint(f.d1)}</small>}
        </label>
        {showExtra && <>
          <label>Lái xe 2
            <select value={f.d2} disabled={inline && locked} onChange={(e) => { setF({ ...f, d2: e.target.value }); setWarnings(null); }}>
              <option value="">Không có</option>
              {drivers.filter((s) => s.id !== f.d1).map((s) => {
                const status = staffAvailability(s.id);
                return <option key={s.id} value={s.id} disabled={inline && status.blocked && s.id !== f.d2}>
                  {s.full_name}{inline ? ` · ${status.label}${status.inUse ? `: ${tripTimeLabel(status.inUse)}` : ''}` : ''}{hint(s.id)}
                </option>;
              })}
            </select>
            {inline && d2State && <small className={`trip-person-status ${d2State.tone}`}><b>{d2State.label}</b> · {d2State.detail}{hint(f.d2)}</small>}
          </label>
          <label>Phụ xe
            <select value={f.px} disabled={inline && locked} onChange={(e) => { setF({ ...f, px: e.target.value }); setWarnings(null); }}>
              <option value="">Không có</option>
              {helpers.filter((s) => s.id !== f.d1 && s.id !== f.d2).map((s) => {
                const status = staffAvailability(s.id);
                return <option key={s.id} value={s.id} disabled={inline && status.blocked && s.id !== f.px}>
                  {s.full_name}{inline ? ` · ${status.label}${status.inUse ? `: ${tripTimeLabel(status.inUse)}` : ''}` : ''}
                </option>;
              })}
            </select>
            {inline && pxState && <small className={`trip-person-status ${pxState.tone}`}><b>{pxState.label}</b> · {pxState.detail}</small>}
          </label>
        </>}
      </div>
      {warnings && (
        <div className="warn small">
          <b>Cần lưu ý trước khi xếp:</b>
          <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          <label>Lý do vẫn xếp (không bắt buộc)<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="vd: dừng nghỉ 20 phút ở Long Thành" /></label>
        </div>
      )}
      {locked && <p className="small state-sap_het">Chuyến đã xuất bến nên đang khóa sửa xe, lái xe, vé. Bấm Mở khóa để sửa hoặc hủy chuyến.</p>}
      <div className={`actions trip-acts${inline ? ' trip-assign-actions' : ''}`}>
        {!locked && !warnings && <button type="button" className="btn small primary" disabled={busy} onClick={() => void save(false)}>Lưu xếp xe</button>}
        {!locked && warnings && <button type="button" className="btn small primary" disabled={busy} onClick={() => void save(true)}>Vẫn lưu</button>}
        <button type="button" className="btn small link" onClick={onClose}>{inline ? 'Hủy thay đổi' : 'Đóng'}</button>
        {standalone && locked && <button type="button" className="btn small" onClick={() => void setLock(true)}>Mở khóa</button>}
        {!locked && trip.departed_at && <button type="button" className="btn small" onClick={() => void setLock(false)}>Khóa lại</button>}
        {/* Chuyến đã tự ghi xuất bến mà chưa bán vé / chưa in lệnh vẫn hủy được: database kiểm tra lại điều kiện */}
        {!inline && trip.status === 'mo' && canCancel && <button type="button" className="btn small" onClick={() => void doCancel()}>Hủy chuyến</button>}
      </div>
    </div>
  );
}
