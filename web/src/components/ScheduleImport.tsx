// Nhập điều hành xe (như app cũ): dán lịch từ Vexere, hoặc file Excel / CSV / bảng dán từ Excel.
// Xem trước từng dòng (khớp / khác / chuyến mới / không áp dụng được), chọn dòng rồi áp dụng: xếp xe + lái xe cho chuyến.
import { useEffect, useMemo, useRef, useState } from 'react';
import readXlsxFile from 'read-excel-file';
import { Modal } from './Modal';
import { fmtDate } from './Documents';
import { errMsg, rpc, supabase } from '../lib/supabase';
import { readOtherTab } from '../lib/tabBridge';
import { useToast } from '../lib/toast';
import { dirName, reverseName, type Dir } from '../lib/routes';
import { parseVxLayoutPayload, parseVxPayload, type VxLayout, type VxPayload } from '../lib/vexereTickets';
import { VexereSeatSync } from './VexereSeatSync';
import { uniqueVexereDriverMatch } from '../lib/vexereCrewParity';
import { VexereTicketSync } from './VexereTicketSync';
import { classifyDuplicateRows, isSafeAutoApplyDate, isSafeAutoApplyRow, norm, parseRows, parseVexere, plateKey, routeKey, templateCsv, textToRows, titleCase, uniqueMatch, type Parsed } from '../lib/scheduleImport';

interface Route { id: string; code: string; name: string; name_ve: string | null; is_active: boolean }
interface Trip { id: string; route_id: string; direction: Dir; service_date: string; depart_at: string; arrive_at: string; vehicle_id: string | null; status: string;
  departed_at: string | null; edit_unlocked_at: string | null }
interface Crew { trip_id: string; role: 'lai_xe_1' | 'lai_xe_2' | 'phu_xe'; staff_id: string; active: boolean }
interface Veh { id: string; plate: string; is_active: boolean }
interface Staff { id: string; full_name: string; position: string; is_active: boolean }
interface VType { id: string; name: string; reg_seats: number; reg_berths: number; is_active: boolean }

interface Row {
  ngay: string; tuyen: string; gio: string; rb: string; rl: string; cho: number;
  route: { id: string | null; dir: Dir; newName?: string; newCode?: string } | null;
  trip: Trip | null; v: Veh | null; e: Staff | null; addV: string | null; addE: string | null;
  curV: string; curE: string; same: boolean; ok: boolean; st: string; tone: 'ok' | 'warn' | 'bad' | 'muted';
  /** del: giờ không có tài xế → xóa (hủy) chuyến; reopen: chuyến đã xóa trước đó, nay có tài xế → khôi phục rồi cập nhật */
  del?: boolean; reopen?: Trip | null; create?: boolean;
}

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const initials = (s: string) => s.split(/\s+/).filter(Boolean).map((w) => norm(w)[0]?.toUpperCase() ?? '').join('');

export function ScheduleImport({ day, onClose, onDone }: { day: string; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [txt, setTxt] = useState('');
  const [msg, setMsg] = useState<{ ok: string; warn: string[] } | null>(null);
  const [P, setP] = useState<Parsed | null>(null);
  const [ve, setVe] = useState<VxPayload | null>(null);
  const [sd, setSd] = useState<VxLayout[] | null>(null);
  const [src, setSrc] = useState('');
  const [opt, setOpt] = useState({ e: true, v: true, n: true });
  const [base, setBase] = useState<{ routes: Route[]; vehicles: Veh[]; staff: Staff[]; types: VType[]; defType: string } | null>(null);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [tripError, setTripError] = useState<string | null>(null);
  const [tripLoading, setTripLoading] = useState(false);
  const loadError = baseError ?? tripError;
  const [trips, setTrips] = useState<Trip[]>([]);
  const [crew, setCrew] = useState<Crew[]>([]);
  const [gone, setGone] = useState<Trip[]>([]);          // chuyến đã hủy cùng ngày (để khôi phục khi có tài xế lại)
  const [busyTrips, setBusyTrips] = useState<Set<string>>(new Set());   // chuyến đã có vé / hàng: không xóa
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [tabBusy, setTabBusy] = useState(false);
  const [autoApplyEnabled, setAutoApplyEnabled] = useState(false);
  const autoApplyKeyRef = useRef<string | null>(null);
  const tabReadSequenceRef = useRef(0);
  const tabReadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void (async () => {
      const [r, v, s, t, d] = await Promise.all([
        supabase.from('routes').select('id, code, name, name_ve, is_active'),
        supabase.from('vehicles').select('id, plate, is_active'),
        supabase.from('staff_members').select('id, full_name, position, is_active'),
        supabase.from('vehicle_types').select('id, name, reg_seats, reg_berths, is_active'),
        supabase.from('tenant_settings').select('value').eq('key', 'chuyen.loai_xe_mac_dinh').maybeSingle(),
      ]);
      const failed = [r, s, t, d].find((x) => x.error);
      if (failed?.error) { setBaseError(`Không tải đủ danh mục nhập lịch: ${failed.error.message}`); return; }
      // Người chỉ có quyền Cấp lệnh có thể không đọc trực tiếp bảng vehicles;
      // khi đó dùng danh sách xe đã được RPC assign_pick_lists cho phép xem.
      const vehs = (v.error ? [] : v.data ?? []) as Veh[];
      const pick = await rpc<{ vehicles: { id: string; plate: string }[] }>('assign_pick_lists').catch(() => null);
      if (v.error && !pick) { setBaseError(`Không tải được danh sách xe để nhập lịch: ${v.error.message}`); return; }
      for (const x of pick?.vehicles ?? []) if (!vehs.some((y) => y.id === x.id)) vehs.push({ id: x.id, plate: x.plate, is_active: true });
      setBase({ routes: (r.data ?? []) as Route[], vehicles: vehs, staff: (s.data ?? []) as Staff[], types: (t.data ?? []) as VType[],
        defType: typeof d.data?.value === 'string' ? d.data.value : '' });
      setBaseError(null);
    })();
  }, []);

  // chuyến + tổ lái của các ngày trong dữ liệu nhập
  const days = useMemo(() => [...new Set((P?.items ?? []).map((x) => x.ngay || day))].sort(), [P, day]);
  useEffect(() => {
    if (!days.length) { setTripLoading(false); return; }
    let active = true;
    setTripLoading(true);
    setTripError(null);
    void (async () => {
      const t = await supabase.from('trips').select('id, route_id, direction, service_date, depart_at, arrive_at, vehicle_id, status, departed_at, edit_unlocked_at')
        .in('service_date', days).in('status', ['mo', 'huy']);
      if (!active) return;
      if (t.error) { setTripError(`Không tải được lịch chuyến TMS: ${t.error.message}`); setTripLoading(false); return; }
      const all = (t.data ?? []) as Trip[];
      const list = all.filter((x) => x.status === 'mo');
      if (all.length) {
        const ids = all.map((x) => x.id);
        const [c, si, sh] = await Promise.all([
          supabase.from('trip_crew').select('trip_id, role, staff_id, active').in('trip_id', ids).eq('active', true),
          supabase.from('seat_inventory').select('trip_id').in('trip_id', ids).in('status', ['giu', 'dat', 'da_tt', 'cho_xep']),
          supabase.from('shipments').select('trip_id').in('trip_id', ids),
        ]);
        if (!active) return;
        const failed = [c, si, sh].find((x) => x.error);
        if (failed?.error) { setTripError(`Không tải đủ tổ lái/vé/hàng để kiểm tra an toàn: ${failed.error.message}`); setTripLoading(false); return; }
        setCrew((c.data ?? []) as Crew[]);
        setBusyTrips(new Set([...(si.data ?? []), ...(sh.data ?? [])].map((x) => (x as { trip_id: string }).trip_id)));
      } else { setCrew([]); setBusyTrips(new Set()); }
      if (!active) return;
      setTrips(list);
      setGone(all.filter((x) => x.status === 'huy'));
      setTripError(null);
      setTripLoading(false);
    })();
    return () => { active = false; };
  }, [days]);

  const rows: Row[] = useMemo(() => {
    if (!P || !base) return [];
    const allOpts = base.routes.flatMap((r) => (['di', 've'] as Dir[]).map((d) => ({ r, d, k: routeKey(dirName(r, d)) })));
    const ambiguousRoutes = new Set<string>();
    const inactiveRoutes = new Set<string>();
    const newRoutes: { k: string; kr: string; name: string; code: string }[] = [];
    const usedCodes = new Set(base.routes.map((r) => r.code.toUpperCase()));
    const resolveRoute = (t: string): Row['route'] => {
      const k = routeKey(t);
      const allMatch = uniqueMatch(allOpts, (o) => o.k === k);
      if (allMatch.count > 1) { ambiguousRoutes.add(k); return null; }
      if (allMatch.value && !allMatch.value.r.is_active && src !== 'lịch Vexere') { inactiveRoutes.add(k); return null; }
      const hit = allMatch.value;
      if (hit) return { id: hit.r.id, dir: hit.d };
      // Vexere chỉ được tạo chuyến trên tuyến đã ánh xạ; không tự tạo danh mục tuyến.
      if (src === 'lịch Vexere' || !opt.n || !t.trim()) return null;
      const nr = newRoutes.find((x) => x.k === k || x.kr === k);
      if (nr) return { id: null, dir: nr.k === k ? 'di' : 've', newName: nr.name, newCode: nr.code };
      const name = t.trim().replace(/\s*[⇄→–—]\s*|\s+-\s+/g, ' - ').replace(/\s+/g, ' ');
      const parts = name.split(' - ');
      let code = parts.map(initials).join('-').slice(0, 20) || 'TUYEN';
      for (let i = 2; usedCodes.has(code.toUpperCase()); i++) code = `${parts.map(initials).join('-')}${i}`;
      usedCodes.add(code.toUpperCase());
      newRoutes.push({ k, kr: routeKey(reverseName(name)), name, code });
      return { id: null, dir: 'di', newName: name, newCode: code };
    };
    const allVehCands = (b: string) => b ? base.vehicles.filter((v) => plateKey(v.plate) === plateKey(b)) : [];
    const vehCands = (b: string) => allVehCands(b).filter((v) => src === 'lịch Vexere' || v.is_active);
    const findVeh = (b: string) => uniqueMatch(vehCands(b), () => true).value;
    const allEmpCands = (n: string) => base.staff.filter((s) => norm(s.full_name) === norm(n));
    const empCands = (n: string) => allEmpCands(n).filter((s) => src === 'lịch Vexere' || s.is_active);
    const driverCands = (n: string) => src === 'lịch Vexere'
      ? empCands(n) // Vexere là nguồn phân công; position nội bộ TMS không được phủ quyết.
      : empCands(n).filter((s) => s.position === 'lai_xe');
    const findEmp = (n: string) => src === 'lịch Vexere'
      ? uniqueVexereDriverMatch(base.staff, n)
      : uniqueMatch(driverCands(n), () => true).value;
    const sourceKeys = P.items.map((it) => {
      const route = resolveRoute(it.tuyen);
      return route && it.gio ? `${it.ngay || day}|${route.id ?? routeKey(route.newName ?? it.tuyen)}|${route.dir}|${it.gio}` : '';
    });
    // Chỉ coi là xung đột khi cùng khóa chuyến nhưng xe/lái khác nhau.
    // Dòng trùng hoàn toàn do copy/DOM lặp chỉ giữ một bản, không khóa cả lịch.
    const duplicateRows = classifyDuplicateRows(sourceKeys, P.items.map((it) => `${plateKey(it.bks)}|${norm(it.lai)}`));
    const out: Row[] = P.items.map((it, index): Row => {
      const ngay = it.ngay || day;
      const route = resolveRoute(it.tuyen);
      const v = findVeh(it.bks), e = findEmp(it.lai);
      // Vexere chỉ cập nhật chuyến và phân công đã ánh xạ; không tự tạo xe/lái trong danh mục TMS.
      const addV = src !== 'lịch Vexere' && !v && allVehCands(it.bks).length === 0 && it.bks && opt.v ? it.bks.toUpperCase() : null;
      const addE = src !== 'lịch Vexere' && !e && allEmpCands(it.lai).length === 0 && it.lai && opt.e ? titleCase(it.lai) : null;
      const tripMatch = uniqueMatch(trips, (t) => !!route?.id && !!it.gio && t.route_id === route.id && t.direction === route.dir && t.service_date === ngay && hhmm(t.depart_at) === it.gio);
      const trip = tripMatch.value;
      const goneMatch = uniqueMatch(gone, (t) => !!route?.id && !!it.gio && t.route_id === route.id && t.direction === route.dir && t.service_date === ngay && hhmm(t.depart_at) === it.gio);
      const tripAmbiguous = tripMatch.count + goneMatch.count > 1;
      const vehicleAmbiguous = !!it.bks && allVehCands(it.bks).length > 1;
      const vehicleInactive = !!it.bks && allVehCands(it.bks).length === 1 && !allVehCands(it.bks)[0]!.is_active;
      const driverMatches = it.lai ? driverCands(it.lai) : [];
      const driverAmbiguous = driverMatches.length > 1;
      const d1 = trip ? crew.find((c) => c.trip_id === trip.id && c.role === 'lai_xe_1') : undefined;
      const curV = trip?.vehicle_id ? base.vehicles.find((x) => x.id === trip.vehicle_id)?.plate ?? '' : '';
      const curE = d1 ? base.staff.find((x) => x.id === d1.staff_id)?.full_name ?? '' : '';
      const r: Row = { ngay, tuyen: it.tuyen, gio: it.gio, rb: it.bks, rl: it.lai, cho: it.cho, route, trip, v, e, addV, addE, curV, curE, same: false, ok: false, st: '', tone: 'bad' };
      const vOk = !!(v || addV), eOk = !!(e || addE);
      if (duplicateRows.conflicts.has(index)) r.st = 'Trùng ngày/tuyến/chiều/giờ nhưng xe hoặc lái xe khác nhau; cần đối chiếu nguồn';
      else if (duplicateRows.repeats.has(index)) { r.st = 'Dòng lặp giống hệt trong nguồn: đã bỏ qua bản sao'; r.tone = 'muted'; }
      else if (ngay !== day) { r.st = `Khác ngày: lịch ngày ${fmtDate(ngay)}, đang xem ${fmtDate(day)} nên không áp dụng`; r.tone = 'muted'; }
      else if (ambiguousRoutes.has(routeKey(it.tuyen))) r.st = 'Tên tuyến khớp nhiều tuyến/chiều trong TMS; cần sửa ánh xạ trước khi nhập';
      else if (src !== 'lịch Vexere' && inactiveRoutes.has(routeKey(it.tuyen))) r.st = 'Tuyến đã ngừng hoạt động; không tự tạo tuyến trùng';
      else if (!route) r.st = 'Không xác định được tuyến';
      else if (!it.gio) r.st = 'Không đọc được giờ';
      else if (tripAmbiguous) r.st = 'TMS có nhiều chuyến (đang mở/đã hủy) trùng ngày/tuyến/chiều/giờ; không tự chọn chuyến';
      else if (vehicleAmbiguous) r.st = `Biển số ${it.bks} khớp nhiều xe; cần chuẩn hóa danh mục xe`;
      else if (src !== 'lịch Vexere' && vehicleInactive) r.st = `Xe ${it.bks} đã ngừng hoạt động; không tự tạo hồ sơ trùng`;
      else if (driverAmbiguous) r.st = `Tên lái xe ${it.lai} khớp nhiều hồ sơ; cần chọn đúng nhân sự`;
      else if ((it.bks && !vOk) || (it.lai && !eOk)) r.st = `Có ${[it.bks && !vOk && 'xe', it.lai && !eOk && 'lái xe'].filter(Boolean).join(', ')} không khớp danh sách, cần ánh xạ đúng hồ sơ`;
      else {
        // Trường xe/lái trống là NULL nguồn Vexere, không phải lệnh TMS giữ lại giá trị cũ.
        const currentCrew = trip ? crew.filter((c) => c.trip_id === trip.id && c.active) : [];
        const hasUnprovidedCrew = currentCrew.some((c) => c.role !== 'lai_xe_1');
        r.same = !!(trip && trip.vehicle_id === (v?.id ?? null)
          && (d1?.staff_id ?? null) === (e?.id ?? null) && !hasUnprovidedCrew);
        if (trip) {
          r.ok = true;
          r.st = trip.departed_at || busyTrips.has(trip.id)
            ? 'Áp dụng lịch Vexere; giữ nguyên vé, phiếu gửi và lịch sử'
            : r.same ? 'Khớp lịch hiện có' : 'Cập nhật chính xác theo Vexere';
          r.tone = r.same ? 'ok' : 'warn';
        }
        else if (route.id && (r.reopen = goneMatch.value)) {
          r.ok = true; r.st = 'Chuyến đã hủy trên TMS, Vexere có lại: mở lại và cập nhật theo nguồn'; r.tone = 'warn';
        }
        else if (opt.n) {
          r.ok = true; r.create = true; r.st = route.id ? 'Tạo chuyến theo Vexere' : 'Tạo chuyến (tuyến mới)'; r.tone = 'warn';
        }
        else r.st = 'Chưa có chuyến này';
        if (r.ok && !r.same && (addE || addV)) r.st += ` + thêm ${[addE && 'lái xe', addV && 'xe'].filter(Boolean).join(', ')} mới`;
      }
      return r;
    });
    // Các dòng Hủy hiển thị rõ từ Vexere được ghép theo tuyến/chiều/giờ chính xác.
    for (const it of P.cancelledItems ?? []) {
      const route = resolveRoute(it.tuyen);
      if (!route?.id || !it.gio) continue;
      const candidates = [...trips, ...gone].filter((t) => t.route_id === route.id
        && t.direction === route.dir && t.service_date === (it.ngay || day) && hhmm(t.depart_at) === it.gio);
      if (candidates.length !== 1) {
        out.push({ ngay: it.ngay || day, tuyen: it.tuyen, gio: it.gio, rb: it.bks, rl: it.lai, cho: it.cho,
          route, trip: null, v: null, e: null, addV: null, addE: null, curV: '', curE: '',
          same: false, ok: false, st: 'Dòng Hủy không khớp duy nhất một chuyến TMS', tone: 'bad' });
      } else if (candidates[0]!.status === 'mo') {
        out.push({ ngay: it.ngay || day, tuyen: it.tuyen, gio: it.gio, rb: it.bks, rl: it.lai, cho: it.cho,
          route, trip: candidates[0]!, v: null, e: null, addV: null, addE: null, curV: '', curE: '',
          same: false, ok: true, del: true, st: 'Vexere xác nhận hủy: cập nhật trạng thái nguồn, giữ nguyên vé và lịch sử', tone: 'warn' });
      }
    }

    // Ghép đổi giờ chỉ khi đúng một chuyến TMS còn dư và đúng một dòng Vexere mới
    // trong cùng tuyến/chiều; các trường hợp nhiều ứng viên vẫn để BLOCKED, không đoán.
    const alreadyUsed = new Set(out.flatMap((r) => [r.trip?.id, r.reopen?.id]).filter((id): id is string => !!id));
    const createRows = out.filter((r) => r.create && r.route?.id && r.ok);
    const routeGroups = new Map<string, Row[]>();
    for (const r of createRows) {
      const key = `${r.route!.id}|${r.route!.dir}`;
      const group = routeGroups.get(key) ?? [];
      group.push(r);
      routeGroups.set(key, group);
    }
    for (const [key, newRows] of routeGroups) {
      const [routeId, direction] = key.split('|');
      const oldTrips = [...trips, ...gone].filter((t) => t.service_date === day
        && t.route_id === routeId && t.direction === direction && !alreadyUsed.has(t.id));
      if (!oldTrips.length) continue;
      if (newRows.length !== 1 || oldTrips.length !== 1) {
        for (const row of newRows) {
          row.ok = false;
          row.st = `Không xác định duy nhất chuyến đổi giờ: TMS còn ${oldTrips.length}, Vexere có ${newRows.length}; không ghép gần nhất`;
          row.tone = 'bad';
        }
        continue;
      }
      const row = newRows[0]!;
      const oldTrip = oldTrips[0]!;
      if (oldTrip.status === 'huy') row.reopen = oldTrip;
      else row.trip = oldTrip;
      row.create = false;
      row.st = 'Cập nhật giờ và phân công đúng theo Vexere';
      row.tone = 'warn';
      alreadyUsed.add(oldTrip.id);
    }

    // Chuyến đang mở của tuyến đã xác minh nhưng không còn trong snapshot Vexere phải chuyển trạng thái theo nguồn.
    // Vé, phiếu gửi, phân công và lịch sử không được dùng làm điều kiện bỏ qua.
    const used = new Set(out.flatMap((r) => [r.trip?.id, r.reopen?.id]).filter((id): id is string => !!id));
    const keys = new Set(out.filter((r) => r.ngay === day && r.route?.id).map((r) => `${r.route!.id}|${r.route!.dir}`));
    // Chỉ reconciliation chuyến dư khi TOÀN BỘ dòng của ngày đều được ánh xạ và xác thực.
    // Một dòng lỗi/không rõ tuyến sẽ chặn mọi thao tác hủy suy đoán trong snapshot.
    const canReconcileMissing = src === 'lịch Vexere' && out.every((r) => r.ngay !== day || (!!r.route?.id && r.ok));
    if (canReconcileMissing) for (const t of trips) {
      const routeKeyForTrip = `${t.route_id}|${t.direction}`;
      if (t.service_date !== day || t.status !== 'mo' || used.has(t.id) || !keys.has(routeKeyForTrip)) continue;
      out.push({ ngay: day, tuyen: dirName(base.routes.find((x) => x.id === t.route_id), t.direction), gio: hhmm(t.depart_at), rb: '', rl: '', cho: 0,
        route: { id: t.route_id, dir: t.direction }, trip: t, v: null, e: null, addV: null, addE: null, curV: '', curE: '', same: false,
        ok: true, del: true, st: `Không có trong snapshot ${src || 'lịch dán'}: áp dụng trạng thái hủy theo nguồn, giữ nguyên vé và lịch sử`, tone: 'warn' });
    }
    return out;
  }, [P, base, trips, crew, opt, day, gone, busyTrips, src]);

  // mặc định chọn các dòng cần áp dụng (bỏ dòng đã khớp)
  useEffect(() => { setPick(new Set(rows.map((r, i) => (r.ok && !r.same ? i : -1)).filter((i) => i >= 0))); }, [rows]);

  /** Đọc bảng lịch / vé từ tab Vexere đang mở (Chrome Extension): chữ đưa vào ô dán rồi đọc như dán tay */
  async function readFromTab() {
    // Mỗi lần chọn ngày có một mã yêu cầu. Các lần đọc được xếp hàng để không
    // cùng lúc điều khiển một tab Vexere; kết quả cũ bị bỏ qua, không thể ghi nhầm ngày.
    const requestId = ++tabReadSequenceRef.current;
    setAutoApplyEnabled(false);
    setP(null); setVe(null); setSd(null); setSrc(''); setTxt('');
    setTabBusy(true);
    setMsg({ ok: 'Đang đọc dữ liệu từ tab kia…', warn: [] });
    const task = tabReadQueueRef.current.then(() => requestId === tabReadSequenceRef.current ? readOtherTab('vexere', day) : null);
    tabReadQueueRef.current = task.then(() => undefined, () => undefined);
    try {
      const r = await task;
      if (requestId !== tabReadSequenceRef.current || !r) return;
      // Chốt lần cuối ngay tại màn nhập: chỉ chuyển text vào parser khi đúng ngày TMS đang chọn
      // và reader đã xác minh snapshot đầy đủ + tất cả tuyến. Không cho auto-apply snapshot lệch ngày.
      if (r.pageDate !== day || r.complete !== true || r.allRoutesVerified !== true) {
        setAutoApplyEnabled(false);
        setMsg({ ok: '', warn: [`VeXeRe chưa xác minh đầy đủ lịch ngày ${fmtDate(day)} và tất cả tuyến. Không đồng bộ.`] });
        return;
      }
      setTxt(r.text);
      setAutoApplyEnabled(true);
    } catch (e) {
      if (requestId !== tabReadSequenceRef.current) return;
      setAutoApplyEnabled(false);
      setMsg({ ok: '', warn: [e instanceof Error ? e.message : errMsg(e)] });
    } finally {
      if (requestId === tabReadSequenceRef.current) setTabBusy(false);
    }
  }

  useEffect(() => () => { tabReadSequenceRef.current++; }, []);

  // Khi cửa sổ nhập mở, tự yêu cầu extension chọn đúng ngày đang xem, đọc lịch và chuyển thẳng vào parser.
  useEffect(() => {
    void readFromTab();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  function readText(raw: string) {
    const lay = parseVxLayoutPayload(raw);
    if (lay) { setAutoApplyEnabled(false); setP(null); setVe(null); setSd(lay); setSrc(''); setMsg({ ok: `Đọc được ${lay.length} sơ đồ ghế Vexere.`, warn: [] }); return; }
    setSd(null);
    const vx = parseVxPayload(raw);
    if (vx) { setAutoApplyEnabled(false); setP(null); setVe(vx); setSrc(''); setMsg({ ok: `Đọc được vé Vexere ${vx.chuyen.length} chuyến, ngày ${fmtDate(vx.ngay)}.`, warn: [] }); return; }
    setVe(null);
    const v = parseVexere(raw);
    if (v.items.length) {
      setTripLoading(true); setTripError(null);
      setP(v); setSrc('lịch Vexere');
      setMsg({ ok: `Đọc được ${v.items.length} chuyến, ${v.routes} tuyến${v.ngay ? `, ngày ${fmtDate(v.ngay)}` : ''}${v.nHuy ? `, bỏ ${v.nHuy} chuyến hủy` : ''}.`,
        warn: [...(v.ngay && v.ngay !== day ? [`Lịch dán là ngày ${fmtDate(v.ngay)} nhưng đang xem ngày ${fmtDate(day)}: không áp dụng. Chọn đúng ngày ở Điều hành hoặc dán lịch đúng ngày.`] : []), ...v.warn] });
      return;
    }
    const t = parseRows(textToRows(raw));
    if (t.items.length) { setAutoApplyEnabled(false); setTripLoading(true); setTripError(null); setP(t); setSrc('bảng dán từ Excel'); setMsg({ ok: `Đọc được ${t.items.length} chuyến, ${t.routes} tuyến.`, warn: [] }); return; }
    setAutoApplyEnabled(false);
    setP(null); setSrc('');
    setMsg({ ok: '', warn: ['Không nhận ra bảng lịch. Mở trang Điều hành xe của Vexere, chọn Chọn tất cả, Sao chép rồi dán lại; hoặc dán bảng từ Excel có cột Tuyến, Giờ, Biển số, Lái xe.'] });
  }
  // Dán vào là đọc + so sánh ngay; ô dán tự xóa để dán lần khác (so sánh nhiều lần)
  useEffect(() => {
    if (!txt.trim()) return;
    const t = setTimeout(() => { readText(txt); setTxt(''); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txt]);

  async function readFile(f: File) {
    try {
      const data: unknown[][] = /\.csv$/i.test(f.name) ? textToRows(await f.text()) : (await readXlsxFile(f)) as unknown[][];
      const t = parseRows(data.filter((r) => r.some((c) => String(c ?? '').trim() !== '')));
      if (!t.items.length) { setP(null); setTripLoading(false); setMsg({ ok: '', warn: ['Không nhận ra dữ liệu. Cần cột Tuyến, Giờ và Biển số hoặc Lái xe, hoặc bảng có hàng tiêu đề là các giờ chạy. Bấm "Tải file mẫu" để xem cách ghi.'] }); return; }
      setTripLoading(true); setTripError(null); setP(t); setSrc(`file ${f.name}`);
      setMsg({ ok: `Đọc được ${t.items.length} chuyến từ ${f.name} (${t.kind === 'grid' ? 'bảng điều hành' : 'danh sách'}).`, warn: [] });
    } catch (e) {
      toast('error', `Không đọc được file: ${errMsg(e)}`);
    }
  }
  function template() {
    const csv = templateCsv([[fmtDate(day), 'Biên Hòa - Vũng Tàu', '06:00', '60F-004.39', 'Nguyễn Văn A']]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'Mau nhap dieu hanh xe.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  async function apply(automaticRows?: Row[]): Promise<boolean> {
    if (!base || loadError || tripLoading) { toast('error', loadError ?? 'Đang tải dữ liệu đối chiếu TMS; vui lòng chờ trước khi nhập lịch'); return false; }
    if (P?.warn.length) { toast('error', `Dữ liệu nguồn có cảnh báo, chưa cho phép ghi: ${P.warn.join(' · ')}`); return false; }
    const sel = automaticRows ?? rows.filter((r, i) => pick.has(i) && r.ok && !r.same);
    const tripIds = sel.map((r) => r.trip?.id ?? r.reopen?.id).filter(Boolean) as string[];
    if (new Set(tripIds).size !== tripIds.length) { toast('error', 'Nhiều dòng đang cùng tác động một chuyến TMS; chưa ghi dữ liệu.'); return false; }
    if (!sel.length) { toast('error', 'Chưa chọn dòng nào để áp dụng'); return false; }

    let up = 0, nw = 0, warnN = 0, del = 0, back = 0;
    const plan: { trip_id: string; route_id: string; direction: Dir; vehicle_id: string | null; driver1: string | null; depart_at?: string; arrive_at?: string; label: string }[] = [];
    const newRoutes: { id: string; code: string; name: string }[] = [];
    const newVehicles: { id: string; plate: string; vehicle_type_id: string }[] = [];
    const newStaff: { id: string; full_name: string; position: 'lai_xe'; joined_on: string; note: string }[] = [];
    const newTrips: { id: string; route_id: string; direction: Dir; service_date: string; depart_time: string; note: string | null }[] = [];
    const errs: string[] = [], cancelIds: string[] = [], reopenIds: string[] = [];
    const madeE: string[] = [], madeV: string[] = [], madeR: string[] = [];
    let assignmentUnconfirmed = false, writeCommitted = false, successN = 0, failedN = 0, preflightN = 0, attemptedN = 0;
    const routeIds = new Map<string, string>(), vehIds = new Map<string, string>(), empIds = new Map<string, string>();
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
    const pickType = (cho: number) => {
      const act = base.types.filter((t) => t.is_active);
      const tot = (t: VType) => t.reg_seats + t.reg_berths;
      return (cho ? act.find((t) => [cho, cho + 1, cho + 2].includes(tot(t))) : undefined)
        ?? act.find((t) => t.id === base.defType) ?? act.find((t) => tot(t) === 16) ?? act[0];
    };

    for (const r of sel) {
      const label = `${fmtDate(r.ngay)} ${r.gio} ${r.tuyen}`;
      setBusy(`Đang chuẩn bị ${label}…`);
      if (r.del && r.trip) {
        if (!r.route?.id) {
          preflightN++;
          errs.push(`${label}: không xác định được tuyến nguồn để hủy đúng phạm vi`);
          continue;
        }
        cancelIds.push(r.trip.id);
        continue;
      }
      try {
        let routeId = r.route?.id ?? null;
        if (!routeId && r.route?.newName && r.route.newCode) {
          routeId = routeIds.get(r.route.newCode) ?? null;
          if (!routeId) {
            routeId = crypto.randomUUID();
            routeIds.set(r.route.newCode, routeId);
            newRoutes.push({ id: routeId, code: r.route.newCode, name: r.route.newName });
          }
        }
        if (!routeId || !r.route) throw new Error('Không xác định được tuyến');

        let vehId = r.v?.id ?? vehIds.get(plateKey(r.rb)) ?? null;
        if (!vehId && r.addV) {
          const ty = pickType(r.cho);
          if (!ty) throw new Error('Chưa có loại xe nào để thêm xe mới');
          vehId = crypto.randomUUID();
          vehIds.set(plateKey(r.rb), vehId);
          newVehicles.push({ id: vehId, plate: r.addV, vehicle_type_id: ty.id });
        }

        let empId = r.e?.id ?? empIds.get(norm(r.rl)) ?? null;
        if (src === 'lịch Vexere' && r.rb?.trim() && !vehId) {
          throw new Error(`Không ánh xạ duy nhất xe nguồn "${r.rb}" vào danh mục xe của nhà xe`);
        }
        if (src === 'lịch Vexere' && r.rl?.trim() && !empId) {
          throw new Error(`Không ánh xạ duy nhất lái xe nguồn "${r.rl}" vào hồ sơ nhân sự`);
        }
        if (!empId && r.addE) {
          empId = crypto.randomUUID();
          empIds.set(norm(r.rl), empId);
          newStaff.push({ id: empId, full_name: r.addE, position: 'lai_xe', joined_on: today,
            note: `Thêm tự động từ ${src} ngày ${fmtDate(r.ngay)}, cần bổ sung hồ sơ` });
        }

        let tripId = r.trip?.id ?? null;
        let isReopen = false, isNew = false;
        let newTrip: typeof newTrips[number] | null = null;
        if (!tripId && r.reopen) { tripId = r.reopen.id; isReopen = true; }
        else if (!tripId) {
          tripId = crypto.randomUUID();
          isNew = true;
          newTrip = { id: tripId, route_id: routeId, direction: r.route.dir, service_date: r.ngay, depart_time: r.gio, note: null };
        }
        const baseTrip = r.trip ?? r.reopen ?? null;
        const sourceDepartAt = new Date(`${r.ngay}T${r.gio}:00+07:00`);
        const durationMs = baseTrip ? Date.parse(baseTrip.arrive_at) - Date.parse(baseTrip.depart_at) : NaN;
        if (src === 'lịch Vexere' && baseTrip
            && (!Number.isFinite(sourceDepartAt.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0)) {
          throw new Error('Không xác định được thời lượng chuyến cũ để cập nhật giờ Vexere; dòng này được giữ nguyên');
        }
        plan.push({ trip_id: tripId, route_id: routeId, direction: r.route.dir, vehicle_id: vehId, driver1: empId,
          ...(baseTrip && Number.isFinite(sourceDepartAt.getTime()) && Number.isFinite(durationMs) && durationMs > 0
            ? { depart_at: sourceDepartAt.toISOString(), arrive_at: new Date(sourceDepartAt.getTime() + durationMs).toISOString() }
            : {}),
          label });
        if (isReopen) { reopenIds.push(tripId); back++; }
        else if (isNew && newTrip) { newTrips.push(newTrip); nw++; }
        else up++;
      } catch (e) {
        const m = errMsg(e);
        preflightN++;
        errs.push(`${label}: ${/no_overlap/.test(m) ? 'xe hoặc lái xe trùng giờ với chuyến khác' : m}`);
      }
    }
    attemptedN = plan.length + preflightN;
    failedN = preflightN;

    if ((!errs.length || src === 'lịch Vexere') && (plan.length || cancelIds.length || reopenIds.length || newRoutes.length || newVehicles.length || newStaff.length || newTrips.length)) {
      setBusy(`Đang ghi nguyên tử ${plan.length} phân công, ${newTrips.length} chuyến mới và danh mục…`);
      try {
        const res = await rpc<{ trip_id: string; ok: boolean; warnings?: string[]; error?: string }[]>(src === 'lịch Vexere' ? 'import_schedule_atomic_auto' : 'import_schedule_atomic_full',
          { p_rows: plan.map(({ trip_id, route_id, direction, vehicle_id, driver1, depart_at, arrive_at }) => ({ trip_id, route_id, direction, vehicle_id, driver1, depart_at, arrive_at })),
            p_src: src,
            // Vexere gửi danh sách tuyến của snapshot để backend khóa đúng phạm vi;
            // import_schedule không được dùng danh sách này để gỡ phân công chuyến khác.
            p_scope: src === 'lịch Vexere'
              ? [...new Set(rows.filter((r) => r.ngay === day && r.route?.id).map((r) => r.route!.id!))]
              : [...new Set(plan.map(({ route_id }) => route_id).filter(Boolean))],
            p_reopen_ids: reopenIds, p_cancel_ids: cancelIds,
            p_cancel_reason: src === 'lịch Vexere' ? 'Hủy theo trạng thái nguồn Vexere' : `Không có tài xế trên ${src}`,
            p_new_routes: newRoutes, p_new_vehicles: newVehicles, p_new_staff: newStaff, p_new_trips: newTrips });
        if (!Array.isArray(res) || res.length !== plan.length) {
          throw new Error('RPC trả về ' + (Array.isArray(res) ? res.length : 'không hợp lệ') + ' kết quả cho ' + plan.length + ' phân công; chưa xác nhận được việc ghi lịch');
        }
        const successfulPlan: typeof plan = [];
        for (const p of plan) {
          const x = res.find((item) => item.trip_id === p.trip_id);
          if (!x || x.ok !== true) {
            errs.push(p.label + ': ' + (x?.error ?? 'RPC không xác nhận lưu phân công'));
            continue;
          }
          successfulPlan.push(p);
          if (x.warnings?.length) warnN++;
        }
        successN = successfulPlan.length;
        failedN = attemptedN - successN;
        // Vexere commits successful rows independently. Re-read those rows even if
        // another source row failed; never label the whole batch as rolled back.
        const hasVexereCommit = src === 'lịch Vexere'
          && (successfulPlan.length > 0 || cancelIds.length > 0 || reopenIds.length > 0 || newTrips.length > 0);
        if (hasVexereCommit || !errs.length) writeCommitted = true;
        const verifyPlan = src === 'lịch Vexere' ? successfulPlan : (errs.length ? [] : plan);
        if (verifyPlan.length) {
          const ids = verifyPlan.map((p) => p.trip_id);
          const [savedTrips, savedCrew] = await Promise.all([
            supabase.from('trips').select('id, route_id, direction, vehicle_id, status, depart_at, arrive_at').in('id', ids),
            supabase.from('trip_crew').select('trip_id, staff_id, role, active').in('trip_id', ids).eq('active', true),
          ]);
          if (savedTrips.error || savedCrew.error) {
            throw new Error('RPC đã trả kết quả nhưng không đọc xác nhận được lịch sau khi ghi: ' + ((savedTrips.error ?? savedCrew.error)?.message ?? 'lỗi đọc dữ liệu'));
          }
          const tripById = new Map((savedTrips.data ?? []).map((t) => [t.id, t]));
          const crewByTrip = new Map<string, NonNullable<typeof savedCrew.data>>();
          for (const c of savedCrew.data ?? []) {
            const rows = crewByTrip.get(c.trip_id) ?? [];
            rows.push(c);
            crewByTrip.set(c.trip_id, rows);
          }
          for (const p of verifyPlan) {
            const actual = tripById.get(p.trip_id);
            const actualCrew = crewByTrip.get(p.trip_id) ?? [];
            const driverMatches = p.driver1
              ? actualCrew.length === 1 && actualCrew[0]?.role === 'lai_xe_1' && actualCrew[0]?.staff_id === p.driver1
              : actualCrew.length === 0;
            const timeMatches = !!actual
              && (!p.depart_at || Date.parse(actual.depart_at) === Date.parse(p.depart_at))
              && (!p.arrive_at || Date.parse(actual.arrive_at) === Date.parse(p.arrive_at));
            if (!actual || actual.status !== 'mo' || actual.route_id !== p.route_id || actual.direction !== p.direction || actual.vehicle_id !== p.vehicle_id || !driverMatches || !timeMatches) {
              throw new Error('TMS chưa xác nhận đúng tuyến/chiều, xe/lái xe và thời gian theo Vexere: ' + p.label + '; hãy tải lại lịch trước khi thử lại');
            }
          }
        }
        if (reopenIds.length) {
          const reopened = await supabase.from('trips').select('id, status').in('id', reopenIds);
          if (reopened.error) throw new Error('Không đọc xác nhận được trạng thái mở lại chuyến: ' + reopened.error.message);
          const reopenedIds = new Set((reopened.data ?? []).filter((t) => t.status === 'mo').map((t) => t.id));
          if (reopenIds.some((id) => !reopenedIds.has(id))) throw new Error('TMS chưa xác nhận đầy đủ các chuyến mở lại theo Vexere');
        }
        if (newTrips.length) {
          const created = await supabase.from('trips').select('id, status, route_id, direction, service_date, depart_at').in('id', newTrips.map((t) => t.id));
          if (created.error) throw new Error('Không đọc xác nhận được chuyến mới Vexere: ' + created.error.message);
          const createdById = new Map((created.data ?? []).map((t) => [t.id, t]));
          if (newTrips.some((t) => {
            const actual = createdById.get(t.id);
            const expectedDepart = Date.parse(`${t.service_date}T${t.depart_time}:00+07:00`);
            return !actual || actual.status !== 'mo' || actual.route_id !== t.route_id
              || actual.direction !== t.direction || actual.service_date !== t.service_date
              || !Number.isFinite(expectedDepart) || Date.parse(actual.depart_at) !== expectedDepart;
          })) throw new Error('TMS chưa xác nhận đúng tuyến/giờ các chuyến mới theo Vexere');
        }
        if (cancelIds.length) {
          const cancelled = await supabase.from('trips').select('id, status').in('id', cancelIds);
          if (cancelled.error) throw new Error('Không đọc xác nhận được trạng thái hủy chuyến: ' + cancelled.error.message);
          const cancelledIds = new Set((cancelled.data ?? []).filter((t) => t.status === 'huy').map((t) => t.id));
          if (cancelIds.some((id) => !cancelledIds.has(id))) throw new Error('TMS chưa xác nhận đầy đủ các chuyến cần hủy');
        }
        del = cancelIds.length;
        for (const x of newRoutes) madeR.push(x.name);
        for (const x of newVehicles) madeV.push(x.plate);
        for (const x of newStaff) madeE.push(x.full_name);
        if (!errs.length) {
          // Chỉ xóa snapshot khi toàn bộ dòng đã đạt; nếu partial, giữ lại để thử lại dòng lỗi.
          setP(null);
          setSrc('');
          setMsg({ ok: 'Đã ghi và đọc xác nhận lại dữ liệu từ TMS. Có thể dán lịch mới để đối chiếu tiếp.', warn: [] });
        } else if (writeCommitted) {
          setMsg({ ok: `Đã cập nhật một phần: ${successN}/${attemptedN} phân công thành công.`, warn: errs });
        }
      } catch (e) { assignmentUnconfirmed = true; errs.push(errMsg(e)); }
    }

    setBusy(null);
    const done = errs.length
      ? writeCommitted && !assignmentUnconfirmed
        ? `ĐÃ CẬP NHẬT MỘT PHẦN: ${successN}/${attemptedN} phân công thành công, ${failedN} dòng cần xử lý${del ? `, đã hủy ${del} chuyến theo nguồn` : ''}.`
        : writeCommitted
          ? 'RPC đã ghi một phần nhưng bước đọc xác nhận bị lỗi; dữ liệu có thể đã được ghi. Tải lại lịch và đối chiếu trước khi thử lại.'
          : assignmentUnconfirmed
            ? 'CHƯA XÁC NHẬN HOÀN TẤT: RPC báo lỗi hoặc chưa xác nhận kết quả; tải lại lịch trước khi thử lại.'
            : `CHƯA CẬP NHẬT: ${failedN}/${attemptedN} phân công lỗi; dữ liệu nguồn chưa được áp dụng.`
      : `Đã nhập lịch nguyên tử: cập nhật ${up} chuyến, tạo mới ${nw} chuyến`
        + (madeE.length ? `, thêm ${madeE.length} lái xe` : '') + (madeV.length ? `, thêm ${madeV.length} xe` : '')
        + (madeR.length ? `, thêm ${madeR.length} tuyến` : '')
        + (warnN ? `, ${warnN} chuyến có cảnh báo (đã ghi lý do)` : '')
        + (del ? `, hủy ${del} chuyến theo nguồn` : '')
        + (back ? `, khôi phục ${back} chuyến` : '');
    toast(errs.length ? 'error' : 'ok', errs.length ? `${done}. ${errs.length} dòng lỗi: ${errs.slice(0, 3).join(' · ')}` : done);
    await onDone();
    setP((p) => (p ? { ...p } : p));
    // Giữ khóa nếu RPC có thể đã ghi (kể cả mất phản hồi/read-back lỗi); chỉ cho retry tự động khi chắc chắn lỗi xảy ra trước RPC.
    return errs.length === 0 || assignmentUnconfirmed || writeCommitted;
  }

  // Auto-apply các dòng có danh tính chuyến/tuyến xác định duy nhất trong snapshot đúng ngày.
  // Xe/lái trống, chuyến mới, hủy/mở lại, vé/hàng và lịch sử xuất bến không phải lý do chặn nguồn.
  useEffect(() => {
    if (!autoApplyEnabled || !P || !base || src !== 'lịch Vexere' || tripLoading || loadError || busy || P.warn.length || !isSafeAutoApplyDate(P.ngay, day)) return;
    // Vé/ghế/phiếu gửi/lịch sử được bảo toàn; xung đột chỉ tạo cảnh báo, không chặn auto-apply.
    const matched = rows.filter((r) => isSafeAutoApplyRow(r, busyTrips));
    setAutoApplyEnabled(false);
    if (!matched.length) return;
    const key = [day, ...matched.map((r) => String(r.trip?.id ?? r.reopen?.id ?? `new:${r.ngay}:${r.route?.id ?? r.tuyen}:${r.route?.dir ?? ''}:${r.gio}`) + ':' + String(r.v?.id ?? '') + ':' + String(r.e?.id ?? '')).sort()].join('|');
    if (autoApplyKeyRef.current === key) return;
    autoApplyKeyRef.current = key;
    void apply(matched).then((keepKey) => {
      // Chỉ mở khóa để thử lại khi chắc chắn chưa gọi/ghi RPC; trạng thái không rõ phải kiểm tra DB trước.
      if (!keepKey && autoApplyKeyRef.current === key) autoApplyKeyRef.current = null;
    }).catch(() => {
      // Promise lỗi ngoài dự kiến: không biết RPC đã commit hay chưa, nên fail-closed và giữ khóa.
    });
  }, [autoApplyEnabled, P, base, src, tripLoading, loadError, busy, rows, day]);
  const nSame = rows.filter((r) => r.same).length;
  const nDiff = rows.filter((r) => r.ok && r.trip && !r.same && r.st.startsWith('Khác')).length;
  const nNew = rows.filter((r) => r.ok && !r.trip && !r.reopen).length;
  const nBad = rows.filter((r) => !r.ok && r.tone === 'bad').length;
  const nDel = rows.filter((r) => r.del).length;
  const cell = (r: Row, k: 'v' | 'e') => {
    const o = k === 'v' ? r.v?.plate : r.e?.full_name, raw = k === 'v' ? r.rb : r.rl, add = k === 'v' ? r.addV : r.addE, cur = k === 'v' ? r.curV : r.curE;
    return (
      <>
        {o ? <span className="state-con_han">{o}</span> : add ? <span className="state-sap_het" title="Chưa có trong danh sách, sẽ được thêm">+ {add} (mới)</span>
          : raw ? <span className="state-het_han" title="Không khớp danh sách">{raw} ?</span> : <span className="muted">—</span>}
        {r.trip && !r.same && cur && <div className="small muted">App: {cur}</div>}
      </>
    );
  };

  return (
    <Modal xwide title="Nhập điều hành xe (Vexere / Excel)" onClose={onClose}>
      <div className="form">
        <div>
          <b>Dán lịch từ Vexere</b>
          <p className="small muted">Chỉ áp dụng lịch đúng ngày <b>{fmtDate(day)}</b>. Tiện ích tự chọn ngày Vexere, lấy lịch và chuyển vào đây. Các chuyến khớp duy nhất, đủ xe/lái xe sẽ tự cập nhật; dòng mới hoặc có xung đột sẽ chờ xử lý. Cũng hỗ trợ dán bảng từ Excel.</p>
          <textarea rows={8} className="paste-box" value={txt} onChange={(e) => { tabReadSequenceRef.current++; setTabBusy(false); setAutoApplyEnabled(false); setTxt(e.target.value); }} aria-label="Nội dung dán từ Vexere"
                    placeholder="Dán nội dung trang Vexere vào đây: dán xong tự đọc và so sánh với lịch ngày đang xem. Dán lại bao nhiêu lần cũng được." />
          <div className="actions"><button type="button" className="btn small" disabled={tabBusy} onClick={() => void readFromTab()}>{tabBusy ? 'Đang đọc tab kia…' : '⇩ Lấy từ tab Vexere đang mở'}</button></div>
          {msg && <div className="small">{msg.ok && <span className="state-con_han">{msg.ok}</span>}{msg.warn.map((w) => <div key={w} className="state-het_han">{w}</div>)}</div>}
        </div>
        <div className="chips small">
          <label className="check"><input type="checkbox" checked={opt.e} onChange={(e) => setOpt({ ...opt, e: e.target.checked })} /> Thêm lái xe chưa có trong danh sách</label>
          <label className="check"><input type="checkbox" checked={opt.v} onChange={(e) => setOpt({ ...opt, v: e.target.checked })} /> Thêm biển số chưa có trong danh sách</label>
          <label className="check"><input type="checkbox" checked={opt.n} onChange={(e) => setOpt({ ...opt, n: e.target.checked })} /> Cho phép tạo tuyến / chuyến mới</label>
        </div>
        <div className={drag ? 'drop-zone on' : 'drop-zone'} role="button" tabIndex={0} onClick={() => fileRef.current?.click()}
             onKeyDown={(e) => { if (e.key === 'Enter') fileRef.current?.click(); }}
             onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
             onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) void readFile(f); }}>
          <b>📄 Bấm để chọn file Excel (.xlsx) hoặc CSV, hoặc kéo thả vào đây</b>
          <div className="small muted">Nhận 2 kiểu: <b>danh sách</b> (cột Ngày, Tuyến, Giờ, Biển số, Lái xe) hoặc <b>bảng điều hành</b> (hàng = tuyến, cột = giờ, ô = biển số + lái xe).
            Không có cột Ngày thì nhập vào ngày <b>{fmtDate(day)}</b>.</div>
          <input ref={fileRef} type="file" hidden accept=".xlsx,.csv" aria-label="File lịch điều hành"
                 onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readFile(f); }} />
        </div>

        {sd && <VexereSeatSync data={sd} />}
        {ve && base && <VexereTicketSync data={ve} routes={base.routes} onDone={onDone} />}
        {P && rows.length > 0 && (
          <>
            <div>
              <b>{src}</b> · <b>{rows.length}</b> chuyến · {days.length === 1 ? `ngày ${fmtDate(days[0])}` : `${days.length} ngày (${fmtDate(days[0])} → ${fmtDate(days[days.length - 1])})`}
              <span className="muted small"> · chữ đỏ là chỗ không khớp danh sách, sẽ không được điền; chữ cam là tên / xe mới sẽ được thêm</span>
              <div className="small">Khớp lịch hiện có <b>{nSame}</b> · Khác lịch hiện có <b className="state-sap_het">{nDiff}</b> · Chuyến mới <b>{nNew}</b> · Hủy mềm (không có tài xế) <b className="state-sap_het">{nDel}</b> · Không áp dụng được <b className="state-het_han">{nBad}</b></div>
            </div>
            <div className="table-wrap import-tbl">
              <table className="plist">
                <thead><tr>
                  <th><input type="checkbox" aria-label="Chọn tất cả" checked={rows.every((r, i) => !r.ok || pick.has(i))}
                             onChange={(e) => setPick(new Set(e.target.checked ? rows.map((r, i) => (r.ok ? i : -1)).filter((i) => i >= 0) : []))} /></th>
                  <th>Ngày</th><th>Tuyến</th><th>Giờ</th><th>Xe</th><th>Lái xe</th><th>Kết quả</th>
                </tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td><input type="checkbox" aria-label={`Chọn dòng ${r.gio} ${r.tuyen}`} disabled={!r.ok} checked={pick.has(i)}
                                 onChange={(e) => setPick((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} /></td>
                      <td>{fmtDate(r.ngay)}</td>
                      <td>{r.route?.id && base ? dirName(base.routes.find((x) => x.id === r.route?.id), r.route.dir) : r.tuyen}</td>
                      <td>{r.gio || '?'}</td>
                      <td>{cell(r, 'v')}</td>
                      <td>{cell(r, 'e')}</td>
                      <td><span className={`imp-st ${r.tone}`}>{r.st}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {tripLoading && <p className="small state-sap_het">Đang tải lịch chuyến, tổ lái, vé và hàng để đối chiếu an toàn…</p>}
        {loadError && <p className="small state-het_han">{loadError}. Không cho phép nhập khi dữ liệu đối chiếu chưa tải đầy đủ.</p>}
        {busy && <p className="small state-sap_het">{busy}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={template}>⬇ Tải file mẫu</button>
          <button type="button" className="btn link" onClick={onClose}>Đóng</button>
          {rows.some((r) => r.ok) && <button type="button" className="btn primary" disabled={!!busy || !!loadError || tripLoading || !!P?.warn.length} onClick={() => void apply()}>✔ Áp dụng các dòng đã chọn ({rows.filter((r, i) => pick.has(i) && r.ok && !r.same).length})</button>}
        </div>
      </div>
    </Modal>
  );
}