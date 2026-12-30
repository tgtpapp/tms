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
import { VexereTicketSync } from './VexereTicketSync';
import { classifyDuplicateRows, isSafeAutoApplyDate, isSafeAutoApplyRow, isExplicitVexereUnassignedDriver, norm, parseRows, parseVexere, plateKey, routeKey, templateCsv, textToRows, titleCase, uniqueMatch, type Parsed } from '../lib/scheduleImport';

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
  /** del: Vexere ghi rõ Hủy; unassigned: Vexere xác nhận thiếu xe/lái nhưng chuyến vẫn hoạt động */
  del?: boolean; unassigned?: boolean; blocked?: boolean; reopen?: Trip | null;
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
  const [gone, setGone] = useState<Trip[]>([]);          // chuyến đã hủy cùng ngày (để khôi phục theo Vexere)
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
        const c = await supabase.from('trip_crew').select('trip_id, role, staff_id, active').in('trip_id', ids);
        if (!active) return;
        if (c.error) { setTripError(`Không tải được tổ lái: ${c.error.message}`); setTripLoading(false); return; }
        setCrew((c.data ?? []) as Crew[]);
      } else { setCrew([]); }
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
      if (allMatch.value && !allMatch.value.r.is_active) { inactiveRoutes.add(k); return null; }
      const hit = allMatch.value;
      if (hit) return { id: hit.r.id, dir: hit.d };
      if (!opt.n || !t.trim()) return null;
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
    const vehCands = (b: string) => allVehCands(b).filter((v) => v.is_active);
    const findVeh = (b: string) => uniqueMatch(vehCands(b), () => true).value;
    const allEmpCands = (n: string) => base.staff.filter((s) => norm(s.full_name) === norm(n));
    const empCands = (n: string) => allEmpCands(n).filter((s) => s.is_active);
    const driverCands = (n: string) => empCands(n).filter((s) => s.position === 'lai_xe');
    const findEmp = (n: string) => uniqueMatch(driverCands(n), () => true).value;
    const sourceKeys = P.items.map((it) => {
      const route = resolveRoute(it.tuyen);
      return route && it.gio ? `${it.ngay || day}|${route.id ?? routeKey(route.newName ?? it.tuyen)}|${route.dir}|${it.gio}` : '';
    });
    // Chỉ coi là xung đột khi cùng khóa chuyến nhưng xe/lái khác nhau.
    // Dòng trùng hoàn toàn do copy/DOM lặp chỉ giữ một bản, không khóa cả lịch.
    const duplicateRows = classifyDuplicateRows(sourceKeys, P.items.map((it) => `${plateKey(it.bks)}|${norm(it.lai)}`));
    const usedTripIds = new Set<string>();
    const out: Row[] = P.items.map((it, index): Row => {
      const ngay = it.ngay || day;
      const route = resolveRoute(it.tuyen);
      const v = findVeh(it.bks), e = findEmp(it.lai);
      const addV = !v && allVehCands(it.bks).length === 0 && it.bks && opt.v ? it.bks.toUpperCase() : null;
      const addE = !e && allEmpCands(it.lai).length === 0 && it.lai && opt.e ? titleCase(it.lai) : null;
      const tripMatch = uniqueMatch(trips, (t) => !!route?.id && !!it.gio && t.route_id === route.id && t.direction === route.dir && t.service_date === ngay && hhmm(t.depart_at) === it.gio);
      const goneMatch = uniqueMatch(gone, (t) => !!route?.id && !!it.gio && t.route_id === route.id && t.direction === route.dir && t.service_date === ngay && hhmm(t.depart_at) === it.gio);
      let trip = tripMatch.value;
      let goneTrip = goneMatch.value;
      let timeIdentityAmbiguous = false;
      const driverIdFor = (candidate: Trip) => {
        const matches = crew.filter((x) => x.trip_id === candidate.id && x.role === 'lai_xe_1'
          && (candidate.status === 'mo' ? x.active : !x.active));
        return matches.length === 1 ? matches[0]!.staff_id : null;
      };
      const identityCandidates = [...trips, ...gone].filter((candidate) =>
        !!route?.id && candidate.route_id === route.id && candidate.direction === route.dir && candidate.service_date === ngay);
      if (!trip && !goneTrip && src === 'lịch Vexere' && route?.id && (v || e)) {
        const eligibleCandidates = it.xacNhanHuy ? identityCandidates.filter((candidate) => candidate.status === 'mo') : identityCandidates;
        const sameAssignment = eligibleCandidates.filter((candidate) => !!v && !!e
          && candidate.vehicle_id === v.id && driverIdFor(candidate) === e.id);
        const assignmentMatches = sameAssignment.length ? sameAssignment : eligibleCandidates.filter((candidate) =>
          (!!v && candidate.vehicle_id === v.id) || (!!e && driverIdFor(candidate) === e.id));
        if (assignmentMatches.some((candidate) => usedTripIds.has(candidate.id)) || assignmentMatches.length > 1) timeIdentityAmbiguous = true;
        else if (assignmentMatches.length === 1) {
          if (assignmentMatches[0]!.status === 'mo') trip = assignmentMatches[0]!;
          else goneTrip = assignmentMatches[0]!;
        }
      } else if ((trip || goneTrip) && src === 'lịch Vexere' && v && e) {
        const exact = trip ?? goneTrip!;
        if (identityCandidates.some((candidate) => candidate.id !== exact.id
          && candidate.vehicle_id === v.id && driverIdFor(candidate) === e.id)) timeIdentityAmbiguous = true;
      }
      if (trip && usedTripIds.has(trip.id)) timeIdentityAmbiguous = true;
      if (goneTrip && usedTripIds.has(goneTrip.id)) timeIdentityAmbiguous = true;
      if (trip) usedTripIds.add(trip.id);
      if (goneTrip) usedTripIds.add(goneTrip.id);
      const tripAmbiguous = tripMatch.count + goneMatch.count > 1 || timeIdentityAmbiguous;
      const vehicleAmbiguous = !!it.bks && allVehCands(it.bks).length > 1;
      const vehicleInactive = !!it.bks && allVehCands(it.bks).length === 1 && !allVehCands(it.bks)[0]!.is_active;
      const driverMatches = it.lai ? driverCands(it.lai) : [];
      const driverAmbiguous = driverMatches.length > 1;
      const d1 = trip ? crew.find((x) => x.trip_id === trip!.id && x.role === 'lai_xe_1' && x.active)
        : goneTrip ? crew.find((x) => x.trip_id === goneTrip!.id && x.role === 'lai_xe_1' && !x.active) : undefined;
      const curV = (trip ?? goneTrip)?.vehicle_id ? base.vehicles.find((x) => x.id === (trip ?? goneTrip)!.vehicle_id)?.plate ?? '' : '';
      const curE = d1 ? base.staff.find((x) => x.id === d1.staff_id)?.full_name ?? '' : '';
      const r: Row = { ngay, tuyen: it.tuyen, gio: it.gio, rb: it.bks, rl: it.lai, cho: it.cho, route, trip, v, e, addV, addE, curV, curE, same: false, ok: false, st: '', tone: 'bad' };
      const vOk = !!(v || addV), eOk = !!(e || addE);
      if (duplicateRows.conflicts.has(index)) r.st = 'Trùng ngày/tuyến/chiều/giờ nhưng xe hoặc lái xe khác nhau; cần đối chiếu nguồn';
      else if (duplicateRows.repeats.has(index)) { r.st = 'Dòng lặp giống hệt trong nguồn: đã bỏ qua bản sao'; r.tone = 'muted'; }
      else if (ngay !== day) { r.st = `Khác ngày: lịch ngày ${fmtDate(ngay)}, đang xem ${fmtDate(day)} nên không áp dụng`; r.tone = 'muted'; }
      else if (ambiguousRoutes.has(routeKey(it.tuyen))) r.st = 'Tên tuyến khớp nhiều tuyến/chiều trong TMS; cần sửa ánh xạ trước khi nhập';
      else if (inactiveRoutes.has(routeKey(it.tuyen))) r.st = 'Tuyến đã ngừng hoạt động; không tự tạo tuyến trùng';
      else if (!route) r.st = 'Không xác định được tuyến';
      else if (!it.gio) r.st = 'Không đọc được giờ';
      else if (tripAmbiguous) { r.blocked = true; r.st = timeIdentityAmbiguous
        ? 'BLOCKED: giờ Vexere đổi nhưng xe/lái khớp nhiều chuyến hoặc xung đột với dòng khác; cần mã chuyến ổn định, không ghép gần nhất'
        : 'BLOCKED: TMS có nhiều chuyến (đang mở/đã hủy) trùng ngày/tuyến/chiều/giờ; không tự chọn chuyến'; }
      else if (vehicleAmbiguous) r.st = `Biển số ${it.bks} khớp nhiều xe; cần chuẩn hóa danh mục xe`;
      else if (vehicleInactive) r.st = `Xe ${it.bks} đã ngừng hoạt động; không tự tạo hồ sơ trùng`;
      else if (driverAmbiguous) r.st = `Tên lái xe ${it.lai} khớp nhiều hồ sơ; cần chọn đúng nhân sự`;
      else if (src === 'lịch Vexere' && it.xacNhanHuy) {
        if (trip) { r.ok = true; r.del = true; r.st = 'Vexere xác nhận Hủy: cập nhật trạng thái chuyến, giữ nguyên vé / hàng / lịch sử'; r.tone = 'warn'; }
        else if (goneTrip) {
          const sourceMatches = hhmm(goneTrip.depart_at) === it.gio
            && (!v || goneTrip.vehicle_id === v.id)
            && (!e || d1?.staff_id === e.id);
          if (sourceMatches) { r.ok = true; r.same = true; r.st = 'Chuyến đã Hủy và khớp trạng thái/xe/lái Vexere'; r.tone = 'muted'; }
          else { r.ok = false; r.blocked = true; r.st = 'BLOCKED: chuyến đã Hủy trong TMS nhưng giờ/xe/lái khác Vexere; cần Vexere mở lại hoặc mã chuyến ổn định để đồng bộ đúng'; r.tone = 'bad'; }
        }
        else { r.ok = false; r.blocked = true; r.st = 'BLOCKED: Vexere ghi Hủy nhưng TMS không có chuyến trùng giờ; cần mã chuyến ổn định, không ghép gần nhất'; r.tone = 'bad'; }
      }
      else if ((it.bks && !vOk) || (it.lai && !eOk)) r.st = `Có ${[it.bks && !vOk && 'xe', it.lai && !eOk && 'lái xe'].filter(Boolean).join(', ')} không khớp danh sách, nhập tay`;
      else if (!it.bks || !it.lai) {
        // "Chưa xếp xe/lái" là trạng thái phân công, không phải trạng thái Hủy chuyến.
        // Chỉ chấp nhận ô trống có nhãn xác nhận rõ từ Vexere; Excel/CSV trống vẫn BLOCKED.
        const noVehicleConfirmed = src === 'lịch Vexere' && !it.bks && it.xacNhanChuaXe === true;
        const noDriverConfirmed = src === 'lịch Vexere' && !it.lai && isExplicitVexereUnassignedDriver(src, it);
        const confirmed = (!it.bks ? noVehicleConfirmed : true) && (!it.lai ? noDriverConfirmed : true);
        if (!confirmed) { r.st = 'Thiếu xe/lái nhưng nguồn chưa xác nhận trạng thái Chưa xếp tương ứng'; r.tone = 'bad'; }
        else if (!trip && !goneMatch.value && !opt.n && src !== 'lịch Vexere') { r.st = 'Nguồn chưa có chuyến TMS và chưa bật tạo chuyến'; r.tone = 'muted'; }
        else {
          r.unassigned = true;
          r.reopen = !trip ? goneTrip : null;
          r.same = !!trip && trip.vehicle_id === (v?.id ?? null) && (d1?.staff_id ?? null) === (e?.id ?? null) && hhmm(trip.depart_at) === it.gio;
          r.ok = !!trip || !!goneMatch.value || opt.n || src === 'lịch Vexere';
          r.st = 'Vexere xác nhận Chưa xếp xe/lái: cập nhật phân công, giữ trạng thái chuyến và toàn bộ vé / lịch sử';
          r.tone = 'warn';
        }
      }
      else if (!vOk || !eOk) r.st = !vOk && !eOk ? 'Thiếu cả lái xe và xe' : !eOk ? 'Thiếu lái xe: không có lái xe thì xe không chạy được' : 'Thiếu xe: lái xe chưa biết chạy xe nào';
      else {
        r.same = !!(trip && v && e && trip.vehicle_id === v.id && d1?.staff_id === e.id && hhmm(trip.depart_at) === it.gio);
        // Vexere là nguồn chuẩn lịch: đồng bộ xe/lái cả khi chuyến có vé/hàng hoặc lịch sử xuất bến.
        // Backend chỉ đổi lịch/phân công; không sửa vé, ghế, thanh toán, phiếu gửi hay lịch sử.
        if (trip) { r.ok = true; r.st = r.same ? 'Khớp lịch Vexere' : 'Cập nhật theo Vexere, giữ nguyên vé / hàng / lịch sử'; r.tone = r.same ? 'ok' : 'warn'; }
        else if (route.id && (r.reopen = goneTrip)) {
          r.ok = true; r.st = 'Vexere mở lại chuyến: khôi phục trạng thái và cập nhật, giữ nguyên vé / hàng / lịch sử'; r.tone = 'warn';
        }
        else if (opt.n || src === 'lịch Vexere') { r.ok = true; r.st = route.id ? 'Tạo chuyến mới theo Vexere' : 'Tạo chuyến (tuyến mới)'; r.tone = 'warn'; }
        else r.st = 'Chưa có chuyến này';
        if (r.ok && !r.same && (addE || addV)) r.st += ` + thêm ${[addE && 'lái xe', addV && 'xe'].filter(Boolean).join(', ')} mới`;
      }
      return r;
    });
    // Nếu Vexere có chuyến mới nhưng TMS còn chuyến cùng tuyến chưa ghép được,
    // có thể đó là chuyến đổi giờ. Không tạo trùng; BLOCKED đến khi định danh duy nhất.
    const sourceNew = out.filter((r) => r.ngay === day && !!r.route?.id && !r.trip && !r.reopen && !r.del && r.ok && !r.same);
    const unresolvedAssignmentRoutes = new Set<string>();
    for (const r of sourceNew) {
      if ([...trips, ...gone].some((t) => t.service_date === r.ngay && t.route_id === r.route!.id
        && t.direction === r.route!.dir && !usedTripIds.has(t.id))) unresolvedAssignmentRoutes.add(`${r.route!.id}|${r.route!.dir}`);
    }
    return out.map((r) => r.route?.id && unresolvedAssignmentRoutes.has(`${r.route.id}|${r.route.dir}`)
      ? { ...r, ok: false, blocked: true, tone: 'bad' as const,
          st: 'BLOCKED: TMS còn chuyến cùng tuyến chưa ghép được nhưng Vexere có chuyến mới/đổi giờ; cần mã chuyến ổn định hoặc xe/lái khớp duy nhất.' }
      : r);
  }, [P, base, trips, crew, opt, day, gone, src]);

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
    if (v.items.length || v.nHuy) {
      setTripLoading(true); setTripError(null);
      setP(v); setSrc('lịch Vexere');
      setMsg({ ok: `Đọc được ${v.items.length} dòng chuyến, ${v.routes} tuyến${v.ngay ? `, ngày ${fmtDate(v.ngay)}` : ''}${v.nHuy ? `, Vexere báo ${v.nHuy} chuyến Hủy (${v.items.filter((x) => x.xacNhanHuy).length} dòng Hủy đã nhận diện)` : ''}.`,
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
    if (rows.some((r) => r.blocked || (!r.ok && r.tone === 'bad'))) { toast('error', 'Snapshot có dòng lỗi hoặc định danh/xếp lịch mơ hồ; dừng toàn bộ ngày, không ghi một phần. Hãy sửa dữ liệu nguồn hoặc ánh xạ rồi đồng bộ lại.'); return false; }
    if (!base || loadError || tripLoading) { toast('error', loadError ?? 'Đang tải dữ liệu đối chiếu TMS; vui lòng chờ trước khi nhập lịch'); return false; }
    if (P?.warn.length) { toast('error', `Dữ liệu nguồn có cảnh báo, chưa cho phép ghi: ${P.warn.join(' · ')}`); return false; }
    const sel = automaticRows ?? rows.filter((r, i) => pick.has(i) && r.ok && !r.same);
    const tripIds = sel.map((r) => r.trip?.id ?? r.reopen?.id).filter(Boolean) as string[];
    if (new Set(tripIds).size !== tripIds.length) { toast('error', 'Nhiều dòng đang cùng tác động một chuyến TMS; chưa ghi dữ liệu.'); return false; }
    if (!sel.length) { toast('error', 'Chưa chọn dòng nào để áp dụng'); return false; }

    let up = 0, nw = 0, warnN = 0, del = 0, back = 0;
    const conflictWarnings: string[] = [];
    const plan: { trip_id: string; route_id: string; vehicle_id: string | null; driver1: string | null; depart_at?: string; arrive_at?: string; cancel_after_assignment?: boolean; expected_departed_at?: string | null; label: string }[] = [];
    const newRoutes: { id: string; code: string; name: string }[] = [];
    const newVehicles: { id: string; plate: string; vehicle_type_id: string }[] = [];
    const newStaff: { id: string; full_name: string; position: 'lai_xe'; joined_on: string; note: string }[] = [];
    const newTrips: { id: string; route_id: string; direction: Dir; service_date: string; depart_time: string; note: string | null }[] = [];
    const errs: string[] = [], cancelIds: string[] = [], reopenIds: string[] = [];
    const madeE: string[] = [], madeV: string[] = [], madeR: string[] = [];
    let assignmentUnconfirmed = false, writeCommitted = false;
    const routeIds = new Map<string, string>(), vehIds = new Map<string, string>(), empIds = new Map<string, string>();
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
    const pickType = (cho: number) => {
      const act = base.types.filter((t) => t.is_active);
      const tot = (t: VType) => t.reg_seats + t.reg_berths;
      return (cho ? act.find((t) => [cho, cho + 1, cho + 2].includes(tot(t))) : undefined)
        ?? act.find((t) => t.id === base.defType) ?? act.find((t) => tot(t) === 16) ?? act[0];
    };

    for (const r of sel) {
      if (errs.length) break;
      const label = `${fmtDate(r.ngay)} ${r.gio} ${r.tuyen}`;
      setBusy(`Đang chuẩn bị ${label}…`);
      if (r.del && r.trip) {
        cancelIds.push(r.trip.id);
        const sourceDepartAt = new Date(`${r.ngay}T${r.gio}:00+07:00`);
        const durationMs = Date.parse(r.trip.arrive_at) - Date.parse(r.trip.depart_at);
        const timeChanged = hhmm(r.trip.depart_at) !== r.gio;
        if (timeChanged && (!Number.isFinite(sourceDepartAt.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0)) {
          errs.push(`${label}: không xác định được thời lượng chuyến bị Hủy để cập nhật lịch an toàn; dừng toàn bộ ngày`);
          continue;
        }
        const currentDriver = crew.find((x) => x.trip_id === r.trip!.id && x.role === 'lai_xe_1' && x.active)?.staff_id ?? null;
        plan.push({ trip_id: r.trip.id, route_id: r.route?.id ?? r.trip.route_id,
          vehicle_id: r.v?.id ?? r.trip.vehicle_id, driver1: r.e?.id ?? currentDriver,
          ...(timeChanged ? { depart_at: sourceDepartAt.toISOString(), arrive_at: new Date(sourceDepartAt.getTime() + durationMs).toISOString() } : {}),
          cancel_after_assignment: true, expected_departed_at: r.trip.departed_at ?? null, label });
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
        if (!empId && r.addE) {
          empId = crypto.randomUUID();
          empIds.set(norm(r.rl), empId);
          newStaff.push({ id: empId, full_name: r.addE, position: 'lai_xe', joined_on: today,
            note: `Thêm tự động từ ${src} ngày ${fmtDate(r.ngay)}, cần bổ sung hồ sơ` });
        }

        let tripId = r.trip?.id ?? null;
        if (!tripId && r.reopen) { reopenIds.push(r.reopen.id); tripId = r.reopen.id; back++; }
        else if (!tripId) {
          tripId = crypto.randomUUID();
          newTrips.push({ id: tripId, route_id: routeId, direction: r.route.dir, service_date: r.ngay, depart_time: r.gio, note: null });
          nw++;
        } else up++;
        const baseTrip = r.trip ?? r.reopen ?? null;
        const sourceDepartAt = new Date(`${r.ngay}T${r.gio}:00+07:00`);
        const durationMs = baseTrip ? Date.parse(baseTrip.arrive_at) - Date.parse(baseTrip.depart_at) : NaN;
        plan.push({ trip_id: tripId, route_id: routeId, vehicle_id: vehId, driver1: empId,
          ...(baseTrip && Number.isFinite(sourceDepartAt.getTime()) && Number.isFinite(durationMs) && durationMs > 0
            ? { depart_at: sourceDepartAt.toISOString(), arrive_at: new Date(sourceDepartAt.getTime() + durationMs).toISOString() }
            : {}),
          expected_departed_at: baseTrip?.departed_at ?? null,
          label });
      } catch (e) {
        const m = errMsg(e);
        errs.push(`${label}: ${/no_overlap/.test(m) ? 'xe hoặc lái xe trùng giờ với chuyến khác' : m}`);
      }
    }

    if (!errs.length && (plan.length || cancelIds.length || reopenIds.length || newRoutes.length || newVehicles.length || newStaff.length || newTrips.length)) {
      setBusy(`Đang ghi nguyên tử ${plan.length} phân công, ${newTrips.length} chuyến mới và danh mục…`);
      try {
        const res = await rpc<{ trip_id: string; ok: boolean; warnings?: string[]; error?: string }[]>(automaticRows ? 'import_schedule_atomic_auto' : 'import_schedule_atomic_full',
          { p_rows: plan.map(({ trip_id, vehicle_id, driver1, depart_at, arrive_at, cancel_after_assignment }) => ({ trip_id, vehicle_id, driver1, depart_at, arrive_at, ...(cancel_after_assignment ? { cancel_after_assignment: true } : {}) })),
            p_src: src,
            // Chỉ cho phép dọn phân công chồng giờ trong các tuyến thực sự có trong snapshot đã dán.
            p_scope: src.toLowerCase().includes('vexere') ? [] : [...new Set(plan.map(({ route_id }) => route_id).filter(Boolean))],
            p_reopen_ids: reopenIds, p_cancel_ids: cancelIds,
            p_cancel_reason: `Hủy theo trạng thái nguồn ${src}`,
            p_new_routes: newRoutes, p_new_vehicles: newVehicles, p_new_staff: newStaff, p_new_trips: newTrips });
        if (!Array.isArray(res) || res.length !== plan.length) {
          throw new Error('RPC trả về ' + (Array.isArray(res) ? res.length : 'không hợp lệ') + ' kết quả cho ' + plan.length + ' phân công; chưa xác nhận được việc ghi lịch');
        }
        for (const p of plan) {
          const x = res.find((item) => item.trip_id === p.trip_id);
          if (!x || x.ok !== true) {
            errs.push(p.label + ': ' + (x?.error ?? 'RPC không xác nhận lưu phân công'));
            continue;
          }
          if (x.warnings?.length) conflictWarnings.push(...x.warnings.map((warning) => `${p.label}: ${warning}`));
        }
        if (!errs.length) {
          // RPC đã trả đủ xác nhận thành công; lỗi đọc phía dưới không có nghĩa transaction đã rollback.
          writeCommitted = true;
          // Không chỉ tin phản hồi RPC: đọc lại chuyến và tổ lái để xác nhận dữ liệu thực sự đã lưu.
          const ids = plan.map((p) => p.trip_id);
          if (ids.length || newTrips.length) {
            const savedTrips = await supabase.from('trips')
              .select('id, route_id, direction, service_date, vehicle_id, status, depart_at, arrive_at, departed_at')
              .eq('service_date', day);
            if (savedTrips.error) throw new Error('RPC đã trả kết quả nhưng không đọc được lịch trong ngày: ' + savedTrips.error.message);
            const savedTripIds = (savedTrips.data ?? []).map((t) => t.id);
            const savedCrew = await supabase.from('trip_crew')
              .select('trip_id, staff_id, role, active')
              .in('trip_id', savedTripIds.length ? savedTripIds : ids)
              .eq('role', 'lai_xe_1');
            if (savedCrew.error) throw new Error('RPC đã trả kết quả nhưng không đọc được tổ lái sau khi ghi: ' + savedCrew.error.message);
            const tripById = new Map((savedTrips.data ?? []).map((t) => [t.id, t]));
            const driverByTrip = new Map((savedCrew.data ?? []).filter((c) => c.active).map((c) => [c.trip_id, c.staff_id]));
            const touchedIds = new Set([...plan.map((p) => p.trip_id), ...newTrips.map((t) => t.id)]);
            const activeDriverByTrip = driverByTrip;
            const allSavedTrips = savedTrips.data ?? [];
            for (let i = 0; i < allSavedTrips.length; i++) {
              const a = allSavedTrips[i]!;
              if (a.status !== 'mo') continue;
              const aStart = Date.parse(a.depart_at), aEnd = Date.parse(a.arrive_at);
              if (!Number.isFinite(aStart) || !Number.isFinite(aEnd) || aEnd <= aStart) continue;
              for (let j = i + 1; j < allSavedTrips.length; j++) {
                const b = allSavedTrips[j]!;
                if (b.status !== 'mo' || (!touchedIds.has(a.id) && !touchedIds.has(b.id))) continue;
                const bStart = Date.parse(b.depart_at), bEnd = Date.parse(b.arrive_at);
                if (!Number.isFinite(bStart) || !Number.isFinite(bEnd) || bEnd <= bStart || aStart >= bEnd || bStart >= aEnd) continue;
                const aLabel = `${hhmm(a.depart_at)} ${dirName(base.routes.find((x) => x.id === a.route_id), a.direction)}`;
                const bLabel = `${hhmm(b.depart_at)} ${dirName(base.routes.find((x) => x.id === b.route_id), b.direction)}`;
                if (a.vehicle_id && a.vehicle_id === b.vehicle_id) {
                  const plate = base.vehicles.find((v) => v.id === a.vehicle_id)?.plate ?? a.vehicle_id;
                  conflictWarnings.push(`Xe ${plate} trùng giờ giữa ${aLabel} và ${bLabel}; lịch Vexere đã được áp dụng, không tự đổi chuyến khác.`);
                }
                const aDriver = activeDriverByTrip.get(a.id), bDriver = activeDriverByTrip.get(b.id);
                if (aDriver && aDriver === bDriver) {
                  const name = base.staff.find((s) => s.id === aDriver)?.full_name ?? aDriver;
                  conflictWarnings.push(`Lái xe ${name} trùng giờ giữa ${aLabel} và ${bLabel}; lịch Vexere đã được áp dụng, cần điều hành xử lý.`);
                }
              }
            }
            warnN = new Set(conflictWarnings).size;
            for (const p of plan) {
              const actual = tripById.get(p.trip_id);
              const expectedStatus = p.cancel_after_assignment ? 'huy' : 'mo';
              const timeOk = !!actual
                && (!p.depart_at || Date.parse(actual.depart_at) === Date.parse(p.depart_at))
                && (!p.arrive_at || Date.parse(actual.arrive_at) === Date.parse(p.arrive_at));
              const departureHistoryOk = !!actual && (p.expected_departed_at === undefined
                || (p.expected_departed_at === null ? actual.departed_at === null
                  : Date.parse(actual.departed_at ?? '') === Date.parse(p.expected_departed_at)));
              const crewOk = p.cancel_after_assignment
                ? (p.driver1 ? (savedCrew.data ?? []).some((x) => x.trip_id === p.trip_id && x.staff_id === p.driver1 && !x.active)
                  : !(savedCrew.data ?? []).some((x) => x.trip_id === p.trip_id && x.active))
                : (driverByTrip.get(p.trip_id) ?? null) === p.driver1;
              if (!actual || actual.status !== expectedStatus || actual.vehicle_id !== p.vehicle_id
                  || !timeOk || !departureHistoryOk || !crewOk) {
                throw new Error('TMS chưa xác nhận đúng trạng thái/xe/lái/giờ hoặc lịch sử xuất bến sau khi ghi: ' + p.label + '; hãy tải lại lịch trước khi thử lại');
              }
            }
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
          // Xóa snapshot cũ trong modal để người dùng không nhầm dữ liệu trước khi ghi với dữ liệu hiện tại.
          setP(null);
          setSrc('');
          setMsg({ ok: 'Đã ghi và đọc xác nhận lại dữ liệu từ TMS. Có thể dán lịch mới để đối chiếu tiếp.', warn: conflictWarnings.slice(0, 10) });
        }
      } catch (e) { assignmentUnconfirmed = true; errs.push(errMsg(e)); }
    }

    setBusy(null);
    const done = errs.length
      ? `CHƯA XÁC NHẬN HOÀN TẤT (${writeCommitted ? 'RPC đã ghi thành công nhưng bước đọc xác nhận bị lỗi; dữ liệu có thể đã được ghi. Tải lại lịch và kiểm tra trước khi thử lại' : assignmentUnconfirmed ? 'RPC báo lỗi hoặc chưa xác nhận kết quả; tải lại lịch trước khi thử lại' : 'dữ liệu chưa được ghi'}).`
      : `Đã nhập lịch nguyên tử: cập nhật ${up} chuyến, tạo mới ${nw} chuyến`
        + (madeE.length ? `, thêm ${madeE.length} lái xe` : '') + (madeV.length ? `, thêm ${madeV.length} xe` : '')
        + (madeR.length ? `, thêm ${madeR.length} tuyến` : '')
        + (warnN ? `, ${warnN} cảnh báo vận hành: ${[...new Set(conflictWarnings)].slice(0, 2).join(' · ')}` : '')
        + (del ? `, hủy mềm ${del} chuyến không có lái xe` : '')
        + (back ? `, khôi phục ${back} chuyến` : '');
    toast(errs.length ? 'error' : 'ok', errs.length ? `${done}. ${errs.length} dòng lỗi: ${errs.slice(0, 3).join(' · ')}` : done);
    await onDone();
    setP((p) => (p ? { ...p } : p));
    // Giữ khóa nếu RPC có thể đã ghi (kể cả mất phản hồi/read-back lỗi); chỉ cho retry tự động khi chắc chắn lỗi xảy ra trước RPC.
    return errs.length === 0 || assignmentUnconfirmed || writeCommitted;
  }

  // Chỉ tự ghi những chuyến đã khớp duy nhất với chuyến TMS và xe/lái xe đều nhận diện được.
  // Chuyến mới, dòng hủy, thiếu dữ liệu hoặc xung đột vẫn để người dùng xem xét.
  useEffect(() => {
    if (!autoApplyEnabled || !P || !base || src !== 'lịch Vexere' || tripLoading || loadError || busy || P.warn.length || !isSafeAutoApplyDate(P.ngay, day)) return;
    // Vexere là nguồn chuẩn: cho phép cập nhật cả chuyến có vé/hàng và chuyến đã xuất bến.
    // Backend bảo toàn dữ liệu vé/giao dịch và kiểm tra tương thích sơ đồ ghế.
    if (rows.some((r) => r.blocked || (!r.ok && r.tone === 'bad'))) return;
    const matched = rows.filter((r) => isSafeAutoApplyRow(r));
    setAutoApplyEnabled(false);
    if (!matched.length) return;
    const key = [day, ...matched.map((r) => String(r.trip?.id ?? r.reopen?.id ?? '') + ':' + r.gio + ':' + String(r.v?.id ?? '-') + ':' + String(r.e?.id ?? '-')).sort()].join('|');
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
  const nDiff = rows.filter((r) => r.ok && r.trip && !r.same && !r.del).length;
  const nNew = rows.filter((r) => r.ok && !r.trip && !r.reopen && !r.del && !r.same).length;
  const nBad = rows.filter((r) => !r.ok && r.tone === 'bad').length;
  const nDel = rows.filter((r) => r.del).length;
  const nUnassigned = rows.filter((r) => r.ok && r.unassigned).length;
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
          <p className="small muted">Chỉ áp dụng lịch đúng ngày <b>{fmtDate(day)}</b>. Tiện ích tự chọn ngày Vexere, lấy lịch và chuyển vào đây. Chuyến khớp duy nhất sẽ theo lịch Vexere; trạng thái Chưa xếp xe/lái chỉ cập nhật phân công, còn Hủy chỉ đổi trạng thái khi nguồn ghi rõ. Cũng hỗ trợ dán bảng từ Excel.</p>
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
              <div className="small">Khớp lịch hiện có <b>{nSame}</b> · Khác lịch hiện có <b className="state-sap_het">{nDiff}</b> · Chuyến mới <b>{nNew}</b> · Chưa xếp xe/lái <b className="state-sap_het">{nUnassigned}</b> · Hủy theo Vexere <b className="state-sap_het">{nDel}</b> · Không áp dụng được <b className="state-het_han">{nBad}</b></div>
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