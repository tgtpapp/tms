// Giai đoạn 6.3 – Gửi hàng: nhận hàng (thu cước), gắn chuyến, đã đến, giao hàng (thu cước người nhận + thu hộ), trả thu hộ, hủy.
import { TRIP_COLOR_VARS } from '../lib/tripColor';
import { personSign, type Sign } from '../lib/signatures';
import { RouteCards, RouteViewToggle, useRouteView } from '../components/RouteCards';
import { dirName, type Dir } from '../lib/routes';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { MiniCal } from '../components/MiniCal';
import { ParcelPrint, ParcelSlip, type SlipData } from '../components/ParcelSlip';
import { companyFileUrl } from '../lib/documents';
import { fmtDate, today } from '../components/Documents';
import { errMsg, rpc, supabase, type AccountContext } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { zaloKick } from '../lib/zalo';
import { sumBy } from '../lib/figures';

type Status = 'nhan' | 'tren_xe' | 'den' | 'giao' | 'huy';
export interface Shipment {
  id: string; code: string; trip_id: string | null; service_date: string; from_stop_id: string | null; to_stop_id: string;
  sender_name: string | null; sender_phone: string | null; receiver_name: string | null; receiver_phone: string | null; description: string | null;
  packages: number; weight_kg: number | null; fee: number; fee_payer: 'nguoi_gui' | 'nguoi_nhan'; fee_paid_at: string | null;
  cod_amount: number; cod_collected_at: string | null; cod_paid_out_at: string | null; status: Status; note: string | null;
  delivered_to: string | null;
}
export const SHIP_COLS = 'id, code, trip_id, service_date, from_stop_id, to_stop_id, sender_name, sender_phone, receiver_name, receiver_phone, description, packages, weight_kg, fee, fee_payer, fee_paid_at, cod_amount, cod_collected_at, cod_paid_out_at, status, note, delivered_to';
export const STATUS: Record<Status, [string, string]> = {
  nhan: ['Đã nhận', 'idle'], tren_xe: ['Đã lên xe', 'warn-badge'], den: ['Đã đến', 'warn-badge'], giao: ['Đã giao', ''], huy: ['Đã hủy', 'locked'],
};
const TZ = 'Asia/Ho_Chi_Minh';
const upper = (x: string) => x.toLocaleUpperCase('vi-VN');
const norm = (x: string) => x.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
export const money = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} đ`;
/** Nhập tiền VND: hiển thị phân tách hàng nghìn bằng dấu chấm, lưu số nguyên. */
const parseVnd = (value: string) => Number(value.replace(/\D/g, '')) || 0;
const formatVndInput = (value: string) => { const digits = value.replace(/\D/g, ''); return digits ? Number(digits).toLocaleString('vi-VN') : ''; };
/** Số tiền còn phải thu khi giao */
export const dueOnDelivery = (s: Shipment) => (s.fee_paid_at ? 0 : s.fee) + (s.cod_collected_at ? 0 : s.cod_amount);

interface Trip { id: string; depart_at: string; route_id: string; direction: Dir; vehicle_id?: string | null }
interface Stop { id: string; name: string }
interface Route { id: string; name: string; name_ve: string | null }
interface RouteStop { route_id: string; seq: number; stop_id: string }
type Co = SlipData['company'];
const EMPTY = { trip_id: '', from: '', to: '', sender_name: '', sender_phone: '', receiver_name: '', receiver_phone: '', description: '',
  packages: '1', unit: '', weight: '', value: '', fee: '', payer: '' as '' | 'nguoi_gui' | 'nguoi_nhan', cod: '', method: 'tien_mat', note: '' };
const ROUTE_KEY = 'gui_hang.tuyen';

type ParcelCustomer = { phone: string; name: string | null };

/** Tra cứu hồ sơ khách trong đúng tenant; chỉ tự điền tên nếu ô tên còn trống hoặc vẫn là tên do tra cứu trước đó điền. */
function ParcelContactFields({ tenantId, role, phone, name, onPhoneChange, onNameChange }: {
  tenantId: string | null; role: 'người gửi' | 'người nhận'; phone: string; name: string;
  onPhoneChange: (value: string) => void; onNameChange: (value: string) => void;
}) {
  const [matches, setMatches] = useState<ParcelCustomer[]>([]);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const autoName = useRef('');
  const nameNow = useRef(name);
  const onNameChangeRef = useRef(onNameChange);
  nameNow.current = name;
  onNameChangeRef.current = onNameChange;

  useEffect(() => {
    const request = ++seq.current;
    const normalized = phone.replace(/\D/g, '').replace(/^84/, '0');
    if (!tenantId || !/^0\d{9}$/.test(normalized)) {
      setMatches([]);
      const previous = autoName.current;
      autoName.current = '';
      if (previous && nameNow.current === previous) onNameChangeRef.current('');
      setLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setLoading(true);
      void (async () => {
        const { data, error } = await supabase.from('customers').select('phone, name')
          .eq('tenant_id', tenantId).eq('phone', normalized).limit(10);
        if (request !== seq.current) return;
        setLoading(false);
        if (error) { setMatches([]); return; }
        const rows = (data ?? []) as ParcelCustomer[];
        setMatches(rows);
        const previous = autoName.current;
        const next = rows.length === 1 && rows[0].name && rows[0].name !== 'Khách Lẻ' ? rows[0].name : '';
        if (!nameNow.current || (previous && nameNow.current === previous)) {
          autoName.current = next;
          if (nameNow.current !== next) onNameChangeRef.current(next);
        } else {
          autoName.current = '';
        }
      })();
    }, 250);
    return () => { window.clearTimeout(timer); seq.current++; };
  }, [phone, tenantId]);

  const choose = (customer: ParcelCustomer) => {
    const selected = customer.name?.trim() ?? '';
    if (!selected) return;
    autoName.current = selected;
    onNameChange(selected);
  };

  return (
    <>
      <label>SĐT {role}<input inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => onPhoneChange(e.target.value)} /></label>
      <label>Tên {role}<input autoComplete="name" value={name} onChange={(e) => { autoName.current = ''; onNameChange(e.target.value); }} /></label>
      {loading && <span className="muted small" role="status">Đang tìm hồ sơ khách hàng…</span>}
      {matches.length > 0 && (
        <div className="small" role="listbox" aria-label={`Gợi ý hồ sơ ${role}`}>
          {matches.map((customer, index) => customer.name?.trim() ? (
            <button type="button" className="btn small link" role="option" aria-selected={name === customer.name}
              key={`${customer.phone}-${index}`} onClick={() => choose(customer)}>
              {matches.length > 1 ? `Chọn hồ sơ: ${customer.name}` : `Hồ sơ đã lưu: ${customer.name} · Chọn để điền`}
            </button>
          ) : null)}
        </div>
      )}
    </>
  );
}


export type TripInfo = { plate: string; driver: string; phone: string; departAt: string | null; routeId: string | null; direction: 'di' | 've' | null };
const KHONG_CO_XE: TripInfo = { plate: '', driver: '', phone: '', departAt: null, routeId: null, direction: null };

/** Xe + lái xe của một chuyến. Mọi phiếu in ra phải dùng thông tin của chính chuyến phiếu đó,
 *  không dùng chuyến đang chọn trên form (trước đây in hàng loạt ra cùng một xe). */
async function tripInfo(tripId: string | null): Promise<TripInfo> {
  if (!tripId) return KHONG_CO_XE;
  return (await tripInfoMap([tripId])).get(tripId) ?? KHONG_CO_XE;
}

/** Xe + lái xe cho nhiều chuyến trong MỘT lượt: chuyến → xe (biển số), lái xe (tên + SĐT) — dùng chung cho tìm kiếm Chuyến */
export async function tripInfoMap(tripIds: (string | null | undefined)[]): Promise<Map<string, TripInfo>> {
  const ids = [...new Set(tripIds.filter((x): x is string => !!x))];
  const map = new Map<string, TripInfo>();
  if (!ids.length) return map;
  const tr = await supabase.from('trips').select('id, vehicle_id, depart_at, route_id, direction').in('id', ids);
  type HangChuyen = { id: string; vehicle_id: string | null; depart_at: string; route_id: string; direction: 'di' | 've' };
  const chuyen = new Map(((tr.data ?? []) as HangChuyen[]).map((x) => [x.id, x]));
  const xeCuaChuyen = new Map([...chuyen].map(([k, x]) => [k, x.vehicle_id]));
  const vehicleIds = [...new Set([...xeCuaChuyen.values()].filter((x): x is string => !!x))];
  const [vd, cr] = await Promise.all([
    vehicleIds.length ? supabase.from('vehicles').select('id, plate').in('id', vehicleIds) : Promise.resolve({ data: [] }),
    supabase.from('trip_crew').select('trip_id, role, staff_id').in('trip_id', ids).eq('active', true),
  ]);
  const plateCuaXe = new Map(((vd.data ?? []) as { id: string; plate: string }[]).map((x) => [x.id, x.plate]));
  // Lái xe 1 trước, không có thì lái xe 2 / phụ xe
  const troop = ((cr.data ?? []) as { trip_id: string; role: string; staff_id: string }[])
    .sort((a, b) => a.role.localeCompare(b.role));
  const lai = new Map<string, string>();
  for (const c of troop) if (c.role.startsWith('lai_xe') && !lai.has(c.trip_id)) lai.set(c.trip_id, c.staff_id);
  const staffIds = [...new Set(lai.values())];
  const sd = staffIds.length ? await supabase.from('staff_members').select('id, full_name, phone').in('id', staffIds) : { data: [] };
  const nguoi = new Map(((sd.data ?? []) as { id: string; full_name: string; phone: string | null }[]).map((x) => [x.id, x]));
  for (const id of ids) {
    const vid = xeCuaChuyen.get(id);
    const s = lai.get(id);
    const c = chuyen.get(id);
    map.set(id, { plate: (vid && plateCuaXe.get(vid)) || '', driver: (s && nguoi.get(s)?.full_name) || '', phone: (s && nguoi.get(s)?.phone) || '',
      departAt: c?.depart_at ?? null, routeId: c?.route_id ?? null, direction: c?.direction ?? null });
  }
  return map;
}

/** Ngày / tuyến / chuyến dùng chung khi Gửi hàng nằm trong màn Bán vé (không có thì tự quản lý như cũ) */
export interface ParcelShared { day: string; setDay: (d: string) => void; rf: string; setRf: (k: string) => void; tripId: string | null; setTripId: (id: string | null) => void; focusId?: string | null }
export function ParcelsScreen({ ctx, shared }: { ctx: AccountContext; shared?: ParcelShared }) {
  const toast = useToast();
  const [dayL, setDayL] = useState(today());
  const day = shared ? shared.day : dayL;
  const setDay = shared ? shared.setDay : setDayL;
  const [list, setList] = useState<Shipment[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [stops, setStops] = useState<Stop[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [rstops, setRstops] = useState<RouteStop[]>([]);
  const [f, setF] = useState(EMPTY);
  const [req, setReq] = useState(() => crypto.randomUUID());
  const [finding, setFinding] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  // Màn Bán vé tìm thấy phiếu thì báo sang đây để tô sáng phiếu đó (không tự đổi màn hình làm việc).
  useEffect(() => { if (shared?.focusId) setFocus(shared.focusId); }, [shared?.focusId]);
  const [busy, setBusy] = useState(false);
  const creatingRef = useRef(false);
  const [rfL, setRfL] = useState(() => { try { return localStorage.getItem(ROUTE_KEY) ?? ''; } catch { return ''; } });
  const rf = shared ? shared.rf : rfL;
  const setRf = shared ? shared.setRf : setRfL;
  useEffect(() => { try { localStorage.setItem(ROUTE_KEY, rf); } catch { /* bỏ qua */ } }, [rf]);
  const [calOpen, setCalOpen] = useState(true);
  const [co, setCo] = useState<Co>({ name: ctx.tenant_name ?? '', address: '', phone: '', tax: '', logo: null });
  const [ti, setTi] = useState<TripInfo>(KHONG_CO_XE);
  // chữ ký của người đang lập phiếu (hồ sơ nhân viên, chưa có thì tài khoản) – tải sẵn để bản in có ngay
  const [mySign, setMySign] = useState<Sign | null>(null);
  useEffect(() => { void personSign(ctx.tenant_id, { userId: ctx.user_id }).then(setMySign); }, [ctx.tenant_id, ctx.user_id]);
  const [printing, setPrinting] = useState<SlipData[] | null>(null);
  const [pvOpen, setPvOpen] = useState(true);
  const formRef = useRef<HTMLFormElement>(null);
  const [plates, setPlates] = useState<Record<string, string>>({});
  /** trip_id → xe/lái xe của chính chuyến đó (nạp 1 lượt cho cả ngày để in phiếu nào đúng xe phiếu đó) */
  const [xeCuaPhieu, setXeCuaPhieu] = useState<Record<string, TripInfo>>({});

  const load = useCallback(async () => {
    const [s, t, st, r, rs, v] = await Promise.all([
      supabase.from('shipments').select(SHIP_COLS).eq('service_date', day).order('created_at', { ascending: false }),
      supabase.from('trips').select('id, depart_at, route_id, direction, vehicle_id').eq('service_date', day).eq('status', 'mo').order('depart_at'),
      supabase.from('stops').select('id, name').eq('is_active', true).order('name'),
      supabase.from('routes').select('id, name, name_ve, is_active'),
      supabase.from('route_stops').select('route_id, seq, stop_id').order('seq'),
      supabase.from('vehicles').select('id, plate'),
    ]);
    const err = s.error ?? t.error ?? st.error ?? r.error ?? rs.error ?? v.error;
    if (err) return toast('error', err.message);
    setList((s.data ?? []) as Shipment[]);
    setTrips((t.data ?? []) as Trip[]);
    setStops((st.data ?? []) as Stop[]);
    setRoutes((r.data ?? []) as Route[]);
    setRstops((rs.data ?? []) as RouteStop[]);
    setPlates(Object.fromEntries(((v.data ?? []) as { id: string; plate: string }[]).map((x) => [x.id, x.plate])));
  }, [day, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let on = true;
    const ids = [...new Set(list.map((x) => x.trip_id).filter((x): x is string => !!x))];
    if (!ids.length) { setXeCuaPhieu({}); return; }
    void tripInfoMap(ids).then((m) => { if (on) setXeCuaPhieu(Object.fromEntries(m)); }).catch(() => undefined);
    return () => { on = false; };
  }, [list]);
  // Phiếu vừa tìm được: cuộn tới và tô sáng
  useEffect(() => {
    if (!focus || !list.some((x) => x.id === focus)) return;
    const t = setTimeout(() => document.querySelector(`[data-ship="${focus}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100);
    return () => clearTimeout(t);
  }, [focus, list]);
  useEffect(() => {
    void (async () => {
      const [t, logo] = await Promise.all([
        supabase.from('tenants').select('name, address, phone, tax_code').maybeSingle(),
        ctx.tenant_id ? companyFileUrl(ctx.tenant_id, 'logo.png').catch(() => null) : Promise.resolve(null),
      ]);
      const x = t.data as { name?: string; address?: string | null; phone?: string | null; tax_code?: string | null } | null;
      setCo({ name: x?.name || ctx.tenant_name || '', address: x?.address ?? '', phone: x?.phone ?? '', tax: x?.tax_code ?? '', logo });
    })();
  }, [ctx.tenant_id, ctx.tenant_name]);
  useEffect(() => { let on = true; void tripInfo(f.trip_id || null).then((x) => { if (on) setTi(x); }).catch(() => undefined); return () => { on = false; }; }, [f.trip_id]);

  const stopName = (id: string | null) => (id ? stops.find((s) => s.id === id)?.name ?? '?' : '');
  const routeName = (t: Trip) => dirName(routes.find((r) => r.id === t.route_id), t.direction);
  const tripName = (id: string | null) => {
    const t = trips.find((x) => x.id === id);
    return t ? `${hhmm(t.depart_at)} ${routeName(t)}` : '';
  };
  /** Điểm dừng theo chiều chạy (như Bán vé) */
  const ordered = useCallback((routeId: string, dir: Dir) => {
    const l = rstops.filter((x) => x.route_id === routeId).sort((a, b) => a.seq - b.seq).map((x) => x.stop_id);
    return dir === 'di' ? l : [...l].reverse();
  }, [rstops]);
  // Tuyến: theo từng cặp, chiều đi rồi chiều về (như Bán vé)
  const routeOpts = useMemo(() => {
    // Mọi tuyến đang chạy (cả 2 chiều), kể cả ngày chưa có chuyến; cộng thêm tuyến có chuyến trong ngày
    const keys = [...new Set([...routes.filter((r) => (r as { is_active?: boolean }).is_active !== false).flatMap((r) => [`${r.id}|di`, `${r.id}|ve`]),
      ...trips.map((t) => `${t.route_id}|${t.direction}`)])];
    return keys.map((k) => { const [rid, d] = k.split('|'); const r = routes.find((x) => x.id === rid); return { key: k, label: dirName(r, d as Dir), pair: r?.name ?? '', d }; })
      .sort((x, y) => x.pair.localeCompare(y.pair, 'vi') || (x.d === 'di' ? 0 : 1) - (y.d === 'di' ? 0 : 1));
  }, [trips, routes]);
  // Thứ tự tuyến như danh sách tuyến (từng cặp, chiều đi rồi chiều về): dùng cho ô Dời sang xe khác
  const routeRank = useCallback((t: Trip) => { const i = routeOpts.findIndex((o) => o.key === `${t.route_id}|${t.direction}`); return i < 0 ? 999 : i; }, [routeOpts]);
  // Luôn đang ở 1 tuyến (không có "Tất cả tuyến" để tránh đặt nhầm tuyến)
  const rfOk = routeOpts.some((o) => o.key === rf) ? rf : (routeOpts[0]?.key ?? '');
  const [rview, setRview] = useRouteView();
  const shown = rfOk ? trips.filter((t) => `${t.route_id}|${t.direction}` === rfOk) : trips;
  const cur = trips.find((t) => t.id === f.trip_id) ?? null;
  // Điểm gửi / nhận: theo tuyến của chuyến đang chọn (hoặc tuyến đang lọc), xếp theo thứ tự chạy; chưa chọn tuyến thì tất cả
  const [rk, rd] = cur ? [cur.route_id, cur.direction] : rfOk ? (rfOk.split('|') as [string, Dir]) : ['', 'di' as Dir];
  const stopOpts = useMemo(() => {
    if (!rk) return stops;
    const ids = ordered(rk, rd);
    return ids.length ? ids.map((id) => stops.find((s) => s.id === id)).filter((x): x is Stop => !!x) : stops;
  }, [rk, rd, ordered, stops]);
  /** Chọn chuyến: mặc định gợi ý đầu/cuối tuyến; khi đổi tab tuyến thì chủ động để trống hai điểm. */
  const pickTrip = (t: Trip | null, clearStops = false) => {
    shared?.setTripId(t ? t.id : null);
    if (!t) return setF((x) => ({ ...x, trip_id: '' }));
    if (t.id !== f.trip_id) {
      // Chuyển sang chuyến khác phải mở một phiếu mới với các trường mặc định,
      // chỉ giữ chuyến vừa chọn; không mang thông tin khách/hàng/cước của phiếu trước.
      setF({ ...EMPTY, trip_id: t.id });
    } else if (clearStops) {
      setF((x) => ({ ...x, trip_id: t.id, from: '', to: '' }));
    } else {
      const ids = ordered(t.route_id, t.direction);
      const nm = (id: string | undefined) => (id ? upper(stopName(id)) : '');
      const names = ids.map((id) => norm(stopName(id)));
      setF((x) => {
        const fi = names.indexOf(norm(x.from)), ti = names.indexOf(norm(x.to));
        // Nơi gửi / nhận đang chọn ngược chiều chuyến mới → đặt lại theo đầu, cuối tuyến của chuyến
        if (fi >= 0 && ti >= 0 && fi > ti) return { ...x, trip_id: t.id, from: nm(ids[0]) || x.from, to: nm(ids[ids.length - 1]) || x.to };
        return { ...x, trip_id: t.id, from: fi >= 0 ? x.from : nm(ids[0]) || x.from, to: ti >= 0 ? x.to : nm(ids[ids.length - 1]) || x.to };
      });
    }
    if (!shared) setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  // Chuyến đang chọn bên Bán vé → điền vào form Gửi hàng (chỉ khi chuyến đã có trong danh sách của ngày)
  useEffect(() => {
    if (!shared) return;
    if (!shared.tripId) { if (f.trip_id) setF((x) => ({ ...x, trip_id: '' })); return; }
    if (f.trip_id === shared.tripId) return;
    const t = trips.find((x) => x.id === shared.tripId);
    if (t) pickTrip(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared?.tripId, trips, f.trip_id]);
  const pickRoute = (key: string) => {
    setRf(key);
    const l = trips.filter((t) => !key || `${t.route_id}|${t.direction}` === key);
    const next = l.find((t) => new Date(t.depart_at).getTime() >= Date.now()) ?? l[l.length - 1];
    if (key && next) pickTrip(next, true);
    else {
      shared?.setTripId(null);
      setF((x) => ({ ...x, trip_id: '', from: '', to: '' }));
    }
  };
  // Phiếu theo tuyến đang chọn: phiếu đã gắn chuyến → theo chiều của chuyến; chưa gắn chuyến → theo thứ tự nơi gửi, nơi nhận trên tuyến
  const routeList = useMemo(() => {
    if (!rfOk) return list;
    const [rid, d] = rfOk.split('|') as [string, Dir];
    const ids = ordered(rid, d);
    return list.filter((x) => {
      const t = x.trip_id ? trips.find((y) => y.id === x.trip_id) : null;
      if (t) return t.route_id === rid && t.direction === d;
      const ti = ids.indexOf(x.to_stop_id);
      if (!x.from_stop_id) return ti > 0;
      const fi = ids.indexOf(x.from_stop_id);
      return fi >= 0 && ti >= 0 && fi < ti;
    });
  }, [list, rfOk, trips, ordered]);
  // Khi đã chọn chuyến/giờ/xe, chỉ hiển thị phiếu gắn đúng trip_id đó; không trộn các chuyến khác cùng tuyến.
  const displayedList = useMemo(() => f.trip_id ? routeList.filter((x) => x.trip_id === f.trip_id) : routeList, [routeList, f.trip_id]);
  // Phiếu vừa chọn từ ô tìm kiếm nằm ở tuyến khác → chuyển sang tuyến của phiếu để thấy phiếu
  useEffect(() => {
    if (!focus || routeList.some((x) => x.id === focus)) return;
    const x = list.find((y) => y.id === focus);
    const t = x?.trip_id ? trips.find((y) => y.id === x.trip_id) : null;
    if (t) setRf(`${t.route_id}|${t.direction}`);
  }, [focus, list, trips, routeList]);
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const s of list) if (s.trip_id && s.status !== 'huy') c[s.trip_id] = (c[s.trip_id] ?? 0) + 1; return c; }, [list]);

  /** Dữ liệu phiếu từ form (xem trước) hoặc phiếu đã lưu */
  const slipOf = (x: { code: string | null; trip_id: string | null; from: string; to: string; sender_name: string; sender_phone: string; receiver_name: string; receiver_phone: string;
    description: string; packages: number; weight: number | null; value: number | null; fee: number; payer: 'nguoi_gui' | 'nguoi_nhan'; cod: number; note: string; at: string },
  info?: TripInfo): SlipData => {
    const t = trips.find((y) => y.id === x.trip_id) ?? null;
    // Không truyền info ⇒ tự lấy xe/lái của đúng chuyến ghi trên phiếu (phiếu không gắn chuyến thì để trống)
    const inf: TripInfo = info ?? xeCuaPhieu[x.trip_id ?? ''] ?? (x.trip_id === (f.trip_id || null) ? ti : KHONG_CO_XE);
    return { code: x.code, company: co, departAt: t?.depart_at ?? inf.departAt, route: t ? routeName(t) : inf.routeId ? dirName(routes.find((r) => r.id === inf.routeId), inf.direction ?? 'di') : '', plate: inf.plate, driver: inf.driver, driverPhone: inf.phone,
      from: x.from, to: x.to, senderName: x.sender_name, senderPhone: x.sender_phone, receiverName: x.receiver_name, receiverPhone: x.receiver_phone,
      description: x.description, packages: x.packages, weight: x.weight, value: x.value, fee: x.fee, payer: x.payer, cod: x.cod, note: x.note, staff: ctx.full_name ?? '', staffSign: mySign, at: x.at };
  };
  const draft = slipOf({ code: null, trip_id: shared ? shared.tripId : (f.trip_id || null), from: f.from, to: f.to, sender_name: f.sender_name, sender_phone: f.sender_phone, receiver_name: f.receiver_name,
    receiver_phone: f.receiver_phone, description: f.description, packages: Number(f.packages) || 1, weight: f.weight ? Number(f.weight) : null, value: f.value ? Number(f.value) : null,
    fee: parseVnd(f.fee), payer: f.payer as 'nguoi_gui' | 'nguoi_nhan', cod: Number(f.cod) || 0, note: f.note, at: new Date().toISOString() });
  /** In cả ngày: mỗi phiếu in đúng xe / lái xe của chuyến chứa phiếu đó */
  async function printAll() {
    const rows = displayedList.filter((x) => x.status !== 'huy');
    if (!rows.length) return toast('error', 'Không có phiếu để in');
    if (rows.some((x) => x.fee_payer !== 'nguoi_gui' && x.fee_payer !== 'nguoi_nhan')) return toast('error', 'Có phiếu chưa xác định người trả cước. Vui lòng sửa phiếu trước khi in.');
    const map = await tripInfoMap(rows.map((x) => x.trip_id)).catch(() => new Map<string, TripInfo>());
    setPrinting(rows.map((s) => slipOf({ code: s.code, trip_id: s.trip_id, from: upper(stopName(s.from_stop_id)), to: upper(stopName(s.to_stop_id)),
      sender_name: s.sender_name ?? '', sender_phone: s.sender_phone ?? '', receiver_name: s.receiver_name ?? '', receiver_phone: s.receiver_phone ?? '',
      description: s.description ?? '', packages: s.packages, weight: s.weight_kg, value: null, fee: s.fee, payer: s.fee_payer, cod: s.cod_amount,
      note: s.note ?? '', at: new Date().toISOString() }, map.get(s.trip_id ?? '') ?? KHONG_CO_XE)));
  }
  /** In một phiếu: xe / lái lấy theo chuyến của chính phiếu đó */
  async function printSaved(s: Shipment) {
    if (s.fee_payer !== 'nguoi_gui' && s.fee_payer !== 'nguoi_nhan') return toast('error', 'Phiếu này chưa xác định người trả cước. Vui lòng sửa phiếu trước khi in.');
    const info = await tripInfo(s.trip_id).catch(() => KHONG_CO_XE);
    setPrinting([slipOf({ code: s.code, trip_id: s.trip_id, from: upper(stopName(s.from_stop_id)), to: upper(stopName(s.to_stop_id)), sender_name: s.sender_name ?? '', sender_phone: s.sender_phone ?? '',
      receiver_name: s.receiver_name ?? '', receiver_phone: s.receiver_phone ?? '', description: s.description ?? '', packages: s.packages, weight: s.weight_kg, value: null,
      fee: s.fee, payer: s.fee_payer, cod: s.cod_amount, note: s.note ?? '', at: new Date().toISOString() }, info)]);
  }

  const stopIdOf = async (name: string) => stops.find((x) => norm(x.name) === norm(name))?.id ?? await rpc<string>('parcel_stop', { p_name: upper(name) });
  async function create(e: FormEvent | null, print: boolean) {
    e?.preventDefault();
    // Màn Gửi hàng có thể được mở từ Bán vé: shared.tripId là lựa chọn mới nhất.
    // Đọc trực tiếp tại thời điểm bấm Lưu để tránh state form chưa kịp đồng bộ sau khi đổi chuyến.
    const selectedTripId = shared ? shared.tripId : (f.trip_id || null);
    const selectedTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : null;
    if (selectedTripId && !selectedTrip) {
      toast('error', 'Chuyến vừa chọn chưa tải xong hoặc không còn mở. Vui lòng chọn lại chuyến trước khi lưu phiếu.');
      return;
    }
    if (!f.payer) { toast('error', 'Vui lòng chọn Người gửi hoặc Người nhận trả cước trước khi lưu phiếu.'); return; }
    if (!formRef.current?.reportValidity()) return;
    if (f.from.trim() && norm(f.from) === norm(f.to)) return toast('error', 'Nơi gửi và nơi nhận phải khác nhau');
    if (selectedTrip) {
      const activeTrip = selectedTrip;
      const names = ordered(activeTrip.route_id, activeTrip.direction).map((id) => norm(stopName(id)));
      const fi = names.indexOf(norm(f.from)), ti = names.indexOf(norm(f.to));
      if (fi >= 0 && ti >= 0 && fi > ti) return toast('error', `Nơi gửi / nhận ngược chiều chuyến đã chọn (${hhmm(activeTrip.depart_at)} ${routeName(activeTrip)}). Chọn lại chuyến đúng chiều.`);
    }
    if (busy || creatingRef.current) return;
    creatingRef.current = true;
    setBusy(true);
    try {
      const selectedTripInfo = await tripInfo(selectedTripId).catch(() => KHONG_CO_XE);
      const printDraft = slipOf({ code: null, trip_id: selectedTripId, from: f.from, to: f.to, sender_name: f.sender_name, sender_phone: f.sender_phone,
        receiver_name: f.receiver_name, receiver_phone: f.receiver_phone, description: f.description, packages: Number(f.packages) || 1,
        weight: f.weight ? Number(f.weight) : null, value: f.value ? Number(f.value) : null, fee: parseVnd(f.fee),
        payer: f.payer as 'nguoi_gui' | 'nguoi_nhan', cod: Number(f.cod) || 0, note: f.note, at: new Date().toISOString() }, selectedTripInfo);
      // Nơi gửi / nhận chưa có thì thêm mới (chữ in hoa)
      const [fromId, toId] = await Promise.all([stopIdOf(f.from), stopIdOf(f.to)]);
      const r = await rpc<{ code: string; repeated: boolean }>('create_shipment', {
        p: {
          trip_id: selectedTripId, service_date: day, from_stop_id: fromId, to_stop_id: toId, sender_name: f.sender_name, sender_phone: f.sender_phone,
          receiver_name: f.receiver_name, receiver_phone: f.receiver_phone, description: f.description, packages: Number(f.packages) || 1,
          weight_kg: f.weight || null, declared_value: f.value || null, fee: parseVnd(f.fee), fee_payer: f.payer, cod_amount: Number(f.cod) || 0, note: f.note,
        },
        p_method: f.payer === 'nguoi_gui' ? f.method : null, p_request_id: req,
      });
      toast('ok', `Đã nhận hàng, phiếu ${r.code}${selectedTripId ? ` · đã xếp chuyến ${tripName(selectedTripId)}` : ' · chờ xếp chuyến'}${f.payer === 'nguoi_gui' && parseVnd(f.fee) ? ` · thu cước ${money(parseVnd(f.fee))}` : ''}`);
      if (print) setPrinting([{ ...printDraft, code: r.code }]);
      setF({ ...EMPTY, trip_id: selectedTripId || '' });
      setReq(crypto.randomUUID());
      await load();
    } catch (err) {
      toast('error', errMsg(err));
    } finally {
      creatingRef.current = false;
      setBusy(false);
    }
  }

  const nowMs = Date.now();
  const card = (t: Trip) => (
    <button key={t.id} type="button" style={TRIP_COLOR_VARS} className={['vx-trip tc', t.id === f.trip_id && 'on', new Date(t.depart_at).getTime() < nowMs && 'past'].filter(Boolean).join(' ')}
            aria-label={`Chuyến ${hhmm(t.depart_at)} ${routeName(t)}`} onClick={() => pickTrip(t.id === f.trip_id ? null : t)}>
      <span className="tc-l"><b className="vx-time">{hhmm(t.depart_at)}</b></span>
      <span className="tc-r">
        {!rfOk && <span className="vx-rname">{routeName(t)}</span>}
        <span className="vx-meta"><span><i className={t.vehicle_id ? 'dot ok' : 'dot'} />{t.vehicle_id ? (plates[t.vehicle_id] ?? '').split('-').pop() : '—'}</span><span>{counts[t.id] ? `${counts[t.id]} phiếu` : ''}</span></span>
      </span>
    </button>
  );
  const up = shown.filter((t) => new Date(t.depart_at).getTime() >= nowMs), past = shown.filter((t) => new Date(t.depart_at).getTime() < nowMs);

  const rightPart = (
    <>
          <form ref={formRef} className="card form" onSubmit={(e) => void create(e, false)}>
            <h2>Nhận hàng gửi</h2>
            <div className="gh-cur">
              <span>{cur ? <>Chuyến <b>{hhmm(cur.depart_at)}</b> {routeName(cur)} · {fmtDate(day)}{ti.plate ? ` · Xe ${ti.plate}` : ''}{ti.driver ? ` · LX ${ti.driver}` : ''}</>
                : <span className="muted">Chưa chọn chuyến (bấm giờ chạy bên trái, hoặc gắn chuyến sau)</span>}</span>
              {cur && <button type="button" className="btn small link" onClick={() => pickTrip(null)}>Bỏ chọn chuyến</button>}
            </div>
            <div className="gh-wrap">
              <div className="grid2">
                <label>Gửi tại
                  <input list="gh-diem" className="upper" value={f.from} onChange={(e) => setF({ ...f, from: upper(e.target.value) })} placeholder="CHỌN HOẶC GÕ NƠI GỬI" required />
                </label>
                <label>Nhận tại
                  <input list="gh-diem" className="upper" value={f.to} onChange={(e) => setF({ ...f, to: upper(e.target.value) })} placeholder="CHỌN HOẶC GÕ NƠI NHẬN" required />
                </label>
                <datalist id="gh-diem">{[...new Set([...stopOpts, ...stops].map((s) => upper(s.name)))].map((n) => <option key={n} value={n} />)}</datalist>
                <ParcelContactFields tenantId={ctx.tenant_id} role="người gửi" phone={f.sender_phone} name={f.sender_name}
                  onPhoneChange={(value) => setF((x) => ({ ...x, sender_phone: value }))} onNameChange={(value) => setF((x) => ({ ...x, sender_name: value }))} />
                <ParcelContactFields tenantId={ctx.tenant_id} role="người nhận" phone={f.receiver_phone} name={f.receiver_name}
                  onPhoneChange={(value) => setF((x) => ({ ...x, receiver_phone: value }))} onNameChange={(value) => setF((x) => ({ ...x, receiver_name: value }))} />
                <label>Hàng gì<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="vd 1 thùng trái cây" /></label>
                <label>Số kiện<input type="number" min={1} inputMode="numeric" value={f.packages}
                  onChange={(e) => setF({ ...f, packages: e.target.value, fee: f.unit ? ((Number(e.target.value) || 0) * parseVnd(f.unit)).toLocaleString('vi-VN') : f.fee })} /></label>
                <label>Đơn giá / kiện (đồng)<input type="text" inputMode="numeric" value={f.unit} placeholder="Ví dụ: 60.000"
                  onChange={(e) => { const digits = e.target.value.replace(/\D/g, ''); setF({ ...f, unit: digits, fee: digits ? ((Number(f.packages) || 0) * Number(digits)).toLocaleString('vi-VN') : f.fee }); }}
                  onBlur={() => setF((v) => ({ ...v, unit: formatVndInput(v.unit) }))} /></label>
                <label>Thành tiền (đồng)<input type="text" inputMode="numeric" value={f.fee} placeholder="Ví dụ: 60.000"
                  onChange={(e) => setF({ ...f, fee: e.target.value.replace(/\D/g, '') })}
                  onBlur={() => setF((v) => ({ ...v, fee: formatVndInput(v.fee) }))} required /></label>
                <label>Cân nặng (kg)<input type="number" min={0} step="0.1" inputMode="decimal" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} /></label>
                <label>Giá trị khai báo (đồng)<input type="number" min={0} inputMode="numeric" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label>
                <label>Người trả cước
                  <select required value={f.payer} onChange={(e) => setF({ ...f, payer: e.target.value as '' | 'nguoi_gui' | 'nguoi_nhan' })} aria-required="true">
                    <option value="">Chọn người trả cước</option>
                    <option value="nguoi_gui">Người gửi (thu ngay)</option>
                    <option value="nguoi_nhan">Người nhận (thu khi giao)</option>
                  </select>
                </label>
                {f.payer === 'nguoi_gui' && (
                  <label>Thu cước bằng
                    <select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
                      <option value="tien_mat">Tiền mặt</option>
                      <option value="chuyen_khoan">Chuyển khoản</option>
                    </select>
                  </label>
                )}
                <label>Thu hộ (COD, đồng)<input type="number" min={0} step={1000} inputMode="numeric" value={f.cod} onChange={(e) => setF({ ...f, cod: e.target.value })} placeholder="0 nếu không thu hộ" /></label>
                <label>Ghi chú<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
              </div>
              <aside className="gh-pv no-print" aria-label="Xem trước phiếu K80">
                <div className="gh-pvh">Xem trước phiếu K80<button type="button" className="btn small link" onClick={() => setPvOpen(!pvOpen)}>{pvOpen ? 'Thu gọn' : 'Mở'}</button></div>
                {pvOpen && <div className="gh-pvb"><ParcelSlip d={draft} /></div>}
              </aside>
            </div>
            <div className="actions">
              <button type="submit" className="btn primary" disabled={busy || !f.payer}>Nhận hàng</button>
              <button type="button" className="btn" disabled={busy || !f.payer} onClick={() => void create(null, true)}>Nhận hàng + In K80</button>
            </div>
          </form>

          <section className="card">
            <h2>{cur ? <>Phiếu gửi hàng chuyến {hhmm(cur.depart_at)} · {routeName(cur)} · Xe {ti.plate || 'chưa gán xe'} ngày {fmtDate(day)} ({displayedList.length})</> : <>Phiếu gửi hàng ngày {fmtDate(day)} ({displayedList.length})</>}
              {displayedList.length > 0 && <button type="button" className="btn small link" onClick={() => void printAll()} aria-label={cur ? 'In tất cả phiếu của chuyến đang chọn' : 'In tất cả phiếu trong danh sách'}>🖨 In tất cả</button>}
            </h2>
            {displayedList.length === 0 && <p className="muted">{f.trip_id ? 'Chuyến này chưa có phiếu gửi hàng.' : 'Chưa có phiếu.'}</p>}
            <ul className="list">
              {displayedList.map((s) => <ParcelRow key={s.id} tenantId={ctx.tenant_id} hl={focus === s.id} s={s} stopName={stopName} tripName={tripName} trips={trips} routeRank={routeRank} vehiclePlate={xeCuaPhieu[s.trip_id ?? '']?.plate ?? ''} reload={load} stopIdOf={stopIdOf} manage onPrint={() => void printSaved(s)} />)}
            </ul>
          </section>
    </>
  );

  return (
    <>
      {printing && <ParcelPrint slips={printing} onClose={() => setPrinting(null)} />}
      {!shared && (
        <div className="gh-sbar">
          <div className="gs-find">
            <label className="dv-sbar"><i className="fi fi-rr-search" aria-hidden="true" />
              <input type="search" autoComplete="off" value={finding} onChange={(e) => setFinding(e.target.value)} aria-label="Tìm hàng"
                     placeholder="Tìm hàng theo số điện thoại người gửi / nhận, tên, mã phiếu…" />
              {finding && <button type="button" className="dv-sx" aria-label="Xóa tìm kiếm" onClick={() => setFinding('')}>✕</button>}
            </label>
            {finding.trim() && (
              <div className="gs-pop">
                <ParcelSearch q={finding} stopName={stopName}
                              onPick={(x) => { setFinding(''); setDay(x.service_date); setFocus(x.id); }} />
              </div>
            )}
          </div>
        </div>
      )}
      {!shared && rview === 'the' && <RouteCards opts={routeOpts} trips={trips} counts={counts} unit="phiếu" value={rfOk} onPick={pickRoute} />}
      {shared ? rightPart : (
      <div className="vx">
        <aside className="vx-left">
          <RouteViewToggle view={rview} onChange={setRview} />
          {rview === 'o' && <select className="vx-route" aria-label="Tuyến" value={rfOk} onChange={(e) => pickRoute(e.target.value)}>
              {routeOpts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>}
          <div className="vx-cal">
            {calOpen ? <MiniCal day={day} onPick={(d) => { setDay(d); setF((x) => ({ ...x, trip_id: '' })); }} /> : <p className="vx-calday">{fmtDate(day)}</p>}
            <button type="button" className="vx-fold" aria-label={calOpen ? 'Thu gọn lịch' : 'Mở lịch'} onClick={() => setCalOpen(!calOpen)}>{calOpen ? '︿' : '﹀'}</button>
          </div>
          {shown.length === 0 && <p className="muted small">{rfOk ? 'Tuyến này chưa có chuyến trong ngày.' : 'Không có chuyến đang mở trong ngày.'}</p>}
          <div className="vx-trips">{up.map(card)}</div>
          {past.length > 0 && <><h4 className="past-head">Đã qua giờ khởi hành</h4><div className="vx-trips">{past.map(card)}</div></>}
        </aside>
        <div className="vx-right">{rightPart}</div>
      </div>)}
    </>
  );
}

/** Tìm phiếu gửi hàng theo số điện thoại người gửi / nhận, tên hoặc mã phiếu (như Tìm vé) */
export function ParcelSearch({ q, stopName, onPick }: { q: string; stopName: (id: string | null) => string; onPick: (x: Shipment) => void }) {
  const toast = useToast();
  const [sortBy, setSortBy] = useState<'dat' | 'chay'>('dat');
  const [lim, setLim] = useState(100);
  const [hits, setHits] = useState<(Shipment & { created_at: string })[] | null>(null);
  const raw = q.trim();
  const dg = raw.replace(/\D/g, '').replace(/^84/, '0');
  const isNum = /^[\d\s+.\-()]+$/.test(raw);
  const short = isNum ? dg.length < 3 : raw.length < 2;

  useEffect(() => { setLim(100); }, [raw]);
  useEffect(() => {
    if (short) { setHits(null); return; }
    let on = true;
    const t = setTimeout(() => void (async () => {
      let qb = supabase.from('shipments').select(`${SHIP_COLS}, created_at`);
      if (raw && isNum) qb = qb.or(`sender_phone.ilike.%${dg}%,receiver_phone.ilike.%${dg}%`);
      else if (raw) {
        const nm = raw.replace(/[%,()]/g, ' ');
        qb = qb.or(`sender_name.ilike.%${nm}%,receiver_name.ilike.%${nm}%,code.eq.${raw.toUpperCase().replace(/[\s,()]/g, '')}`);
      }
      qb = sortBy === 'dat' ? qb.order('created_at', { ascending: false }) : qb.order('service_date', { ascending: false }).order('created_at', { ascending: false });
      const { data, error } = await qb.limit(lim + 1);
      if (!on) return;
      if (error) { toast('error', error.message); return; }
      setHits((data ?? []) as unknown as (Shipment & { created_at: string })[]);
    })(), 250);
    return () => { on = false; clearTimeout(t); };
  }, [raw, dg, isNum, short, sortBy, lim, toast]);

  const shown = (hits ?? []).slice(0, lim);
  const when = (iso: string) => new Date(iso).toLocaleString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hour12: false });
  return (
    <section className="card qs-inline">
      <div className="qsort">
        <button type="button" className={sortBy === 'dat' ? 'on' : ''} onClick={() => setSortBy('dat')}>Theo giờ nhận</button>
        <button type="button" className={sortBy === 'chay' ? 'on' : ''} onClick={() => setSortBy('chay')}>Theo ngày gửi</button>
      </div>
      <p className="muted small qs-sum">
        {short ? 'Nhập ít nhất 3 số điện thoại hoặc 2 chữ của tên.'
          : hits === null ? 'Đang tìm…'
          : shown.length ? <>Tìm thấy <b>{shown.length}{hits.length > lim ? '+' : ''}</b> phiếu · tổng cước {money(sumBy(shown.filter((x) => x.status !== 'huy'), (x) => x.fee).total)} (không tính phiếu hủy)</>
          : 'Không có'}
      </p>
      <div className="qs-list">
        {shown.map((x) => (
          <button type="button" key={x.id} className={`qh${x.status === 'huy' ? ' x' : ''}`} onClick={() => onPick(x)}>
            <div className="qh-t"><b>{fmtDate(x.service_date)} · Mã {x.code}</b><span>{stopName(x.from_stop_id)} → {stopName(x.to_stop_id)}</span></div>
            <div className="qh-m">Gửi: <b>{x.sender_name || '—'}</b> · {x.sender_phone} → Nhận: <b>{x.receiver_name || '—'}</b> · {x.receiver_phone}</div>
            <div className="qh-m muted">Nhận lúc: {when(x.created_at)} · {x.description}</div>
            <div className="qh-m">Cước {money(x.fee)}{x.cod_amount ? ` · Thu hộ ${money(x.cod_amount)}` : ''} <em className={`qh-b${x.status === 'huy' ? ' r' : x.status === 'giao' ? ' g' : ''}`}>{STATUS[x.status][0]}</em></div>
          </button>
        ))}
        {hits && hits.length > lim && <button type="button" className="btn small" onClick={() => setLim(lim + 100)}>Xem thêm</button>}
      </div>
    </section>
  );
}

/** Một phiếu: dùng ở màn Gửi hàng và màn lái xe (manage = false: chỉ báo đến, giao hàng) */
export function ParcelRow({ s, stopName, tripName, trips, reload, manage, onPrint, hl, stopIdOf, routeRank, vehiclePlate, tenantId }: {
  s: Shipment; tenantId?: string | null; stopName: (id: string | null) => string; stopIdOf?: (name: string) => Promise<string>; routeRank?: (t: Trip) => number; tripName: (id: string | null) => string; trips: Trip[] | null;
  reload: () => Promise<void>; manage: boolean; onPrint?: () => void; vehiclePlate?: string;
  hl?: boolean;
}) {
  const toast = useToast();
  const [act, setAct] = useState<'' | 'xe' | 'doi' | 'giao' | 'huy' | 'sua'>('');
  const [v, setV] = useState({ trip: s.trip_id ?? '', receiver: s.receiver_name ?? '', method: 'tien_mat', reason: '' });
  const editOf = () => ({ from: s.from_stop_id ? upper(stopName(s.from_stop_id)) : '', to: upper(stopName(s.to_stop_id)), sender_name: s.sender_name ?? '', sender_phone: s.sender_phone ?? '', receiver_name: s.receiver_name ?? '', receiver_phone: s.receiver_phone ?? '',
    description: s.description ?? '', packages: String(s.packages), unit: '', weight: s.weight_kg ? String(s.weight_kg) : '', fee: String(s.fee),
    payer: (s.fee_payer || '') as '' | 'nguoi_gui' | 'nguoi_nhan', cod: s.cod_amount ? String(s.cod_amount) : '', note: s.note ?? '', method: 'tien_mat' });
  const [ed, setEd] = useState(editOf);
  // Tiền chênh lệch khi lưu: đã thu cước thì thu thêm / hoàn bớt; đổi sang người gửi trả thì thu cả cước
  const edDiff = s.fee_paid_at ? (ed.payer === 'nguoi_nhan' ? -s.fee : (Number(ed.fee) || 0) - s.fee) : ed.payer === 'nguoi_gui' ? Number(ed.fee) || 0 : 0;
  const due = dueOnDelivery(s);
  async function run(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast('ok', ok);
      setAct('');
      await reload();
    } catch (e) {
      toast('error', errMsg(e));
    }
  }
  const [lb, cls] = STATUS[s.status];
  return (
    <li className={hl ? 'item qs-hl' : 'item'} data-ship={s.id}>
      <div className="item-head">
        <div>
          <b>{s.code}</b> <span className={`badge ${cls}`}>{lb}</span>
          {onPrint && <button type="button" className="btn small link" aria-label={`In phiếu ${s.code}`} onClick={onPrint}>🖨 In K80</button>}
          <div className="small">{s.description ? `${s.description} · ` : ''}{s.packages} kiện{s.weight_kg ? ` · ${s.weight_kg} kg` : ''} · {s.from_stop_id ? `${stopName(s.from_stop_id)} → ` : '→ '}{stopName(s.to_stop_id)}</div>
          <div className="small">Nhận: {s.receiver_name ?? ''} {s.receiver_phone && <a href={`tel:${s.receiver_phone}`}>{s.receiver_phone}</a>} · Gửi: {s.sender_name ?? ''} {s.sender_phone && <a href={`tel:${s.sender_phone}`}>{s.sender_phone}</a>}</div>
          <div className="small muted">
            Cước {money(s.fee)} ({s.fee_paid_at ? 'đã thu' : 'người nhận trả'}){s.cod_amount ? ` · Thu hộ ${money(s.cod_amount)}${s.cod_paid_out_at ? ' (đã trả người gửi)' : s.cod_collected_at ? ' (đã thu, chưa trả người gửi)' : ''}` : ''}
            {s.trip_id ? ` · Chuyến ${tripName(s.trip_id)}${vehiclePlate ? ` · Xe ${vehiclePlate}` : ''}` : ''}{s.delivered_to ? ` · Giao cho ${s.delivered_to}` : ''}
          </div>
        </div>
        {s.status !== 'giao' && s.status !== 'huy' && (
          <div className="actions">
            {manage && s.status === 'nhan' && <button className="btn small" onClick={() => setAct('xe')}>Lên xe</button>}
            {manage && s.trip_id && <button className="btn small" onClick={() => { setV({ ...v, trip: '' }); setAct('doi'); }}>Dời sang xe khác</button>}
            {(s.status === 'nhan' || s.status === 'tren_xe') && (
              <button className="btn small" onClick={() => void run(() => rpc('set_shipment_status', { p_id: s.id, p_status: 'den', p_trip_id: null, p_reason: null }).then(zaloKick), `Phiếu ${s.code} đã đến`)}>Đã đến</button>
            )}
            <button className="btn small primary" onClick={() => setAct('giao')}>Giao hàng{due ? ` · thu ${money(due)}` : ''}</button>
            {manage && <button className="btn small" aria-label={`Sửa phiếu ${s.code}`} onClick={() => { setEd(editOf()); setAct('sua'); }}>Sửa</button>}
            {manage && <button className="btn small link" onClick={() => setAct('huy')}>Hủy</button>}
          </div>
        )}
        {manage && s.status === 'giao' && s.cod_amount > 0 && !s.cod_paid_out_at && (
          <button className="btn small primary" onClick={() => void run(() => rpc('pay_out_cod', { p_id: s.id, p_method: 'tien_mat' }), `Đã trả thu hộ ${money(s.cod_amount)} cho người gửi`)}>
            Trả thu hộ {money(s.cod_amount)}
          </button>
        )}
      </div>
      {act === 'xe' && trips && (
        <div className="inline-form">
          <label>Chuyến<select value={v.trip} onChange={(e) => setV({ ...v, trip: e.target.value })}>
            <option value="">Chọn chuyến</option>
            {trips.map((t) => <option key={t.id} value={t.id}>{tripName(t.id)}</option>)}
          </select></label>
          <button className="btn small primary" disabled={!v.trip} onClick={() => void run(() => rpc('set_shipment_status', { p_id: s.id, p_status: 'tren_xe', p_trip_id: v.trip, p_reason: null }), `Phiếu ${s.code} đã lên xe`)}>Xác nhận</button>
          <button className="btn small link" onClick={() => setAct('')}>Thôi</button>
        </div>
      )}
      {act === 'doi' && trips && (
        <div className="inline-form">
          <label>Dời sang chuyến<select value={v.trip} onChange={(e) => setV({ ...v, trip: e.target.value })}>
            <option value="">Chọn chuyến</option>
            {[...trips].filter((t) => t.id !== s.trip_id).sort((a, b) => (routeRank ? routeRank(a) - routeRank(b) : 0) || a.depart_at.localeCompare(b.depart_at))
              .map((t) => <option key={t.id} value={t.id}>{tripName(t.id)}</option>)}
          </select></label>
          <button className="btn small primary" disabled={!v.trip} onClick={() => void run(() => rpc('move_shipment', { p_id: s.id, p_trip_id: v.trip }), `Đã dời phiếu ${s.code} sang chuyến ${tripName(v.trip)}`)}>Xác nhận</button>
          <button className="btn small link" onClick={() => setAct('')}>Thôi</button>
        </div>
      )}
      {act === 'giao' && (
        <div className="inline-form">
          <label>Người nhận hàng<input value={v.receiver} onChange={(e) => setV({ ...v, receiver: e.target.value })} /></label>
          {due > 0 && (
            <label>Thu {money(due)} bằng<select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}>
              <option value="tien_mat">Tiền mặt</option>
              <option value="chuyen_khoan">Chuyển khoản</option>
            </select></label>
          )}
          <button className="btn small primary" onClick={() => void run(() => rpc('deliver_shipment', { p_id: s.id, p_receiver: v.receiver, p_method: v.method }),
            `Đã giao phiếu ${s.code}${due ? ` · thu ${money(due)}` : ''}`)}>Xác nhận giao</button>
          <button className="btn small link" onClick={() => setAct('')}>Thôi</button>
        </div>
      )}
      {act === 'sua' && (
        <form className="inline-form gh-edit" onSubmit={(e) => {
          e.preventDefault();
          if (!ed.from.trim() || !ed.to.trim()) { toast('error', 'Bắt buộc chọn hoặc nhập Gửi tại và Nhận tại.'); return; }
          if (norm(ed.from) === norm(ed.to)) { toast('error', 'Nơi gửi và nơi nhận phải khác nhau.'); return; }
          if (ed.payer !== 'nguoi_gui' && ed.payer !== 'nguoi_nhan') { toast('error', 'Bắt buộc chọn Người gửi hoặc Người nhận trả cước trước khi lưu.'); return; }
          void run(async () => rpc('update_shipment', { p_id: s.id, p_method: edDiff ? ed.method : null, p: {
            ...(stopIdOf ? { from_stop_id: await stopIdOf(ed.from), to_stop_id: await stopIdOf(ed.to) } : {}),
            sender_name: ed.sender_name, sender_phone: ed.sender_phone, receiver_name: ed.receiver_name, receiver_phone: ed.receiver_phone,
            description: ed.description, packages: Number(ed.packages) || 1, weight_kg: ed.weight || null,
            fee: Number(ed.fee) || 0, fee_payer: ed.payer, cod_amount: Number(ed.cod) || 0, note: ed.note } }),
            `Đã sửa phiếu ${s.code}${edDiff > 0 ? ` · thu thêm ${money(edDiff)}` : edDiff < 0 ? ` · hoàn ${money(-edDiff)}` : ''}`);
        }}>
          {stopIdOf && <><label>Gửi tại<input list="gh-diem" className="upper" value={ed.from} onChange={(e) => setEd({ ...ed, from: upper(e.target.value) })} placeholder="CHỌN HOẶC GÕ NƠI GỬI" required /></label><label>Nhận tại<input list="gh-diem" className="upper" value={ed.to} onChange={(e) => setEd({ ...ed, to: upper(e.target.value) })} placeholder="CHỌN HOẶC GÕ NƠI NHẬN" required /></label></>}
          <ParcelContactFields tenantId={tenantId ?? null} role="người gửi" phone={ed.sender_phone} name={ed.sender_name}
            onPhoneChange={(value) => setEd((x) => ({ ...x, sender_phone: value }))} onNameChange={(value) => setEd((x) => ({ ...x, sender_name: value }))} />
          <ParcelContactFields tenantId={tenantId ?? null} role="người nhận" phone={ed.receiver_phone} name={ed.receiver_name}
            onPhoneChange={(value) => setEd((x) => ({ ...x, receiver_phone: value }))} onNameChange={(value) => setEd((x) => ({ ...x, receiver_name: value }))} />
          <label>Hàng gì<input value={ed.description} onChange={(e) => setEd({ ...ed, description: e.target.value })} /></label>
          <label>Số kiện<input type="number" min={1} inputMode="numeric" value={ed.packages}
            onChange={(e) => setEd({ ...ed, packages: e.target.value, fee: ed.unit ? String((Number(e.target.value) || 0) * (Number(ed.unit) || 0)) : ed.fee })} /></label>
          <label>Đơn giá / kiện (đồng)<input type="number" min={0} step={1000} inputMode="numeric" value={ed.unit}
            onChange={(e) => setEd({ ...ed, unit: e.target.value, fee: e.target.value ? String((Number(ed.packages) || 0) * (Number(e.target.value) || 0)) : ed.fee })} /></label>
          <label>Thành tiền (đồng)<input type="number" min={0} step={1000} inputMode="numeric" value={ed.fee} onChange={(e) => setEd({ ...ed, fee: e.target.value })} required /></label>
          <label>Cân nặng (kg)<input type="number" min={0} step="0.1" inputMode="decimal" value={ed.weight} onChange={(e) => setEd({ ...ed, weight: e.target.value })} /></label>
          <label>Người trả cước
            <select required value={ed.payer ?? ''} onChange={(e) => setEd({ ...ed, payer: e.target.value as '' | 'nguoi_gui' | 'nguoi_nhan' })}>
              <option value="">Chọn người trả cước</option>
              <option value="nguoi_gui">Người gửi</option>
              <option value="nguoi_nhan">Người nhận (thu khi giao)</option>
            </select></label>
          <label>Thu hộ (đồng)<input type="number" min={0} step={1000} inputMode="numeric" value={ed.cod} onChange={(e) => setEd({ ...ed, cod: e.target.value })} /></label>
          <label>Ghi chú<input value={ed.note} onChange={(e) => setEd({ ...ed, note: e.target.value })} /></label>
          {edDiff !== 0 && (
            <label>{edDiff > 0 ? `Thu thêm ${money(edDiff)} bằng` : `Hoàn ${money(-edDiff)} bằng`}<select value={ed.method} onChange={(e) => setEd({ ...ed, method: e.target.value })}>
              <option value="tien_mat">Tiền mặt</option>
              <option value="chuyen_khoan">Chuyển khoản</option>
            </select></label>
          )}
          <button className="btn small primary">Lưu phiếu</button>
          <button type="button" className="btn small link" onClick={() => setAct('')}>Thôi</button>
        </form>
      )}
      {act === 'huy' && (
        <div className="inline-form">
          <label>Lý do hủy<input value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} /></label>
          {s.fee_paid_at && s.fee > 0 && (
            <label>Hoàn cước bằng<select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}>
              <option value="tien_mat">Tiền mặt</option>
              <option value="chuyen_khoan">Chuyển khoản</option>
            </select></label>
          )}
          <button className="btn small danger" disabled={!v.reason.trim()} onClick={() => void run(() => rpc('set_shipment_status', {
            p_id: s.id, p_status: 'huy', p_trip_id: null, p_reason: v.reason, p_refund_method: v.method,
          }), `Đã hủy phiếu ${s.code}${s.fee_paid_at ? `, hoàn cước ${money(s.fee)}` : ''}`)}>Xác nhận hủy</button>
          <button className="btn small link" onClick={() => setAct('')}>Thôi</button>
        </div>
      )}
    </li>
  );
}
