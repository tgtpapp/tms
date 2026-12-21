// Điều hành: lọc theo tuyến đường / nhóm tuyến đường (như Vexere), dạng bảng (hàng = tuyến theo chiều, cột = giờ),
// và danh sách xe chưa điều / đã điều trong ngày.
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';
import { dirName, type Dir } from '../lib/routes';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';

export interface BRoute { id: string; code: string; name: string; name_ve: string | null; is_active: boolean }
export interface BTrip { id: string; route_id: string; direction: Dir; depart_at: string; status: string; vehicle_id: string | null; vehicle_type_id: string | null; departed_at: string | null; edit_unlocked_at: string | null }
export interface BCrew { trip_id: string; role: string; staff_id: string; active: boolean }
export interface BVeh { id: string; plate: string; is_active: boolean }
export interface BStaff { id: string; full_name: string }
export interface Group { id: string; name: string; routes: string[] }

const TZ = 'Asia/Ho_Chi_Minh';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const GKEY = 'dieu_hanh.nhom_tuyen';
const store = { get: (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* bỏ qua */ } } };
/** Mã ngắn theo chiều: BH-VT / VT-BH */
const short = (r: BRoute | undefined, d: Dir) => {
  const n = dirName(r, d);
  const parts = n.split(/\s+[-–—⇄]\s+/);
  const ini = (s: string) => s.replace(/^(BX|Bến xe)\s+/i, '').split(/\s+/).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return parts.length >= 2 ? `${ini(parts[0])}-${ini(parts[parts.length - 1])}` : n;
};

/** Thứ tự tuyến: từng cặp tuyến, chiều đi rồi chiều về (Biên Hòa - Vũng Tàu, Vũng Tàu - Biên Hòa, Hố Nai - Vũng Tàu, Vũng Tàu - Hố Nai…) */
export const byPair = (pa: string, da: string, pb: string, db: string) => pa.localeCompare(pb, 'vi') || (da === 'di' ? 0 : 1) - (db === 'di' ? 0 : 1);

/* ===== Dò nhanh (highlight đồng bộ) theo xe / tài xế =====
   Chọn 1 thẻ chuyến → sáng TẤT CẢ thẻ cùng xe / tài xế trên toàn lưới (mọi tuyến, mọi khung giờ,
   cả 2 dạng xem, kể cả cột đang cuộn ngang) và đánh dấu xe tương ứng ở thanh Xe chưa điều / đã điều.
   Khóa xe / tài xế được chuẩn hóa ở tầng memo (hlInfo trong Trips) — từng ô chỉ nhận prop
   số/boolean (selHl, hlCount) nên việc click chọn không làm quét lại dữ liệu trong từng ô.
   Không đổi bố cục lưới: highlight bằng outline/box-shadow (không chiếm chỗ), badge đếm chuyến
   đặt absolute nên không đổi chiều cao hàng hay vị trí cột. */
export type HlMode = 'vehicle' | 'driver' | 'both';
/** Khóa xe chuẩn hóa: bỏ khoảng trắng, viết hoa — so khớp ĐẦY ĐỦ biển số (tránh hai xe khác đầu số nhưng cùng đuôi bị dò nhầm là một) */
export const vehicleKeyOf = (plate: string | null | undefined): string => (plate ?? '').replace(/\s+/g, '').toUpperCase();
/** Khóa tài xế chuẩn hóa: trim + lowercase */
export const driverKeyOf = (name: string): string => name.trim().toLowerCase();
/** Lựa chọn hiện tại: xuất phát từ 1 thẻ chuyến; label để hiển thị trên thanh công cụ */
export interface HlSel { tripId: string; vehicleKey: string | null; driverKeys: string[]; label: string }
export type HlSelState = HlSel | null;
/** Trạng thái highlight của một thẻ: 1 = khớp (sáng), -1 = không khớp (làm mờ), 0 = không có lựa chọn */
export type HlCellState = 0 | 1 | -1;

/** Thanh công cụ dò nhanh: chuyển chế độ Xe / Tài xế / Cả hai; khi đang chọn hiện thẻ đã chọn,
    số chuyến khớp, nút cuộn tới chuyến khớp kế tiếp / trước đó và nút bỏ chọn. */
export function HlBar(props: { mode: HlMode; setMode: (m: HlMode) => void; sel: HlSelState; count: number; onClear: () => void; onNext: () => void; onPrev: () => void }) {
  const { mode, sel, count } = props;
  const modes: { id: HlMode; label: string; title: string }[] = [
    { id: 'vehicle', label: 'Xe', title: 'Dò theo xe (biển số)' },
    { id: 'driver', label: 'Tài xế', title: 'Dò theo tài xế' },
    { id: 'both', label: 'Cả hai', title: 'Dò cả xe và tài xế' },
  ];
  return (
    <div className="dh-hl-bar" data-hl-keep role="group" aria-label="Dò nhanh theo xe / tài xế">
      <span className="dh-hl-cap">Dò nhanh:</span>
      <div className="seg dh-hl-seg" role="group" aria-label="Chế độ dò">
        {modes.map((m) => (
          <button key={m.id} type="button" className={mode === m.id ? 'on' : ''} aria-pressed={mode === m.id}
            title={m.title} onClick={() => props.setMode(m.id)}>{m.label}</button>
        ))}
      </div>
      {sel && (
        <span className="dh-hl-info">
          <b className="dh-hl-key" title="Thẻ đang chọn">{sel.label}</b>
          <span className={count ? 'dh-hl-badge' : 'dh-hl-badge zero'} role="status">{count} chuyến</span>
          <button type="button" className="btn small" disabled={!count} title="Nhảy tới chuyến khớp kế tiếp (phím →)" onClick={props.onNext}>Cuộn tới chuyến tiếp ⟶</button>
          <button type="button" className="btn small" disabled={!count} title="Chuyến khớp trước đó (phím ←)" onClick={props.onPrev}>⟵ Trước</button>
          <button type="button" className="btn small link" title="Bỏ dò nhanh (Esc)" onClick={props.onClear}>Bỏ chọn ×</button>
        </span>
      )}
    </div>
  );
}

export interface Filter { mode: 'tuyen' | 'nhom'; keys: string[]; group: string }
export function useBoardFilter() {
  const [f, setF] = useState<Filter>(() => {
    try { return JSON.parse(store.get('dh.loc', '')) as Filter; } catch { return { mode: 'tuyen', keys: [], group: '' }; }
  });
  useEffect(() => store.set('dh.loc', JSON.stringify(f)), [f]);
  const [view, setView] = useState<'ds' | 'bang'>(() => (store.get('dh.dang', 'ds') === 'bang' ? 'bang' : 'ds'));
  useEffect(() => store.set('dh.dang', view), [view]);
  // Ẩn/hiện chuyến đã hủy (mặc định ẩn)
  const [showHuy, setShowHuy] = useState<boolean>(() => store.get('dh.huy', '') === '1');
  useEffect(() => store.set('dh.huy', showHuy ? '1' : ''), [showHuy]);
  return { f, setF, view, setView, showHuy, setShowHuy };
}

/** Thanh lọc: Tuyến đường (chọn nhiều tuyến theo chiều) / Nhóm tuyến đường (thẻ nhóm) */
export function RouteFilterBar(props: { routes: BRoute[]; trips: BTrip[]; crew: BCrew[]; f: Filter; setF: (f: Filter) => void; canEditGroups: boolean;
  view: 'ds' | 'bang'; setView: (v: 'ds' | 'bang') => void; showHuy: boolean; setShowHuy: (v: boolean) => void; onGroups: (g: Group[]) => void; stats: string }) {
  const { routes, trips, crew, f, setF } = props;
  const toast = useToast();
  const [groups, setGroups] = useState<Group[]>([]);
  const [edit, setEdit] = useState<Group | null>(null);
  const [more, setMore] = useState(false);   // Bộ lọc mở rộng: kiểu lọc (tuyến / nhóm) và hiện chuyến đã hủy
  useEffect(() => {
    void supabase.from('tenant_settings').select('value').eq('key', GKEY).maybeSingle().then(({ data }) => {
      if (Array.isArray(data?.value)) { setGroups(data.value as Group[]); props.onGroups(data.value as Group[]); }
    });
  }, []);
  const opts = useMemo(() => {
    const keys = [...new Set(trips.map((t) => `${t.route_id}|${t.direction}`))];
    return keys.map((k) => { const [id, d] = k.split('|'); const r = routes.find((x) => x.id === id); return { k, label: dirName(r, d as Dir), short: short(r, d as Dir), pair: r?.name ?? '', d }; })
      .sort((a, b) => byPair(a.pair, a.d, b.pair, b.d));
  }, [trips, routes]);
  // Chưa tạo nhóm nào: mỗi tuyến (cả 2 chiều) là 1 nhóm
  const shownGroups: Group[] = groups.length ? groups
    : [...new Set(trips.map((t) => t.route_id))].map((id) => ({ id: `auto:${id}`, name: (routes.find((r) => r.id === id)?.name ?? '').replace(/\s+[-–—]\s+/, ' ⇄ '), routes: [id] }));
  const stat = (g: Group) => {
    const l = trips.filter((t) => t.status === 'mo' && g.routes.includes(t.route_id));
    const ok = l.filter((t) => t.vehicle_id && crew.some((c) => c.trip_id === t.id && c.role === 'lai_xe_1' && c.active)).length;
    return { n: l.length, ok };
  };
  async function saveGroups(list: Group[]) {
    const { error } = await supabase.from('tenant_settings').upsert([{ key: GKEY, value: list }], { onConflict: 'tenant_id,key' });
    if (error) return toast('error', /row-level|42501|permission/i.test(error.message) ? 'Chỉ quản trị (quyền Cấu hình) mới tạo / sửa nhóm tuyến' : errMsg(error));
    setGroups(list);
    props.onGroups(list);
    setEdit(null);
    toast('ok', 'Đã lưu nhóm tuyến đường');
  }
  return (
    <div className="dh-filter">
      {/* Tầng 3: thống kê, chế độ xem và Bộ lọc (kiểu lọc, hiện chuyến đã hủy nằm trong Bộ lọc) */}
      <div className="dh-bar">
        <span className="dh-stats">{props.stats}</span>
        <div className="dh-bar-ctl">
          <div className="seg dh-seg" role="group" aria-label="Kiểu xem">
            <button type="button" className={props.view === 'ds' ? 'on' : ''} aria-pressed={props.view === 'ds'} onClick={() => props.setView('ds')}>Dạng thẻ</button>
            <button type="button" className={props.view === 'bang' ? 'on' : ''} aria-pressed={props.view === 'bang'} onClick={() => props.setView('bang')}>Dạng bảng</button>
          </div>
          <button type="button" className="btn small" aria-expanded={more} aria-controls="dh-more" onClick={() => setMore(!more)}>
            Bộ lọc ▾{(f.keys.length > 0 || f.group || props.showHuy) && <b className="dh-badge">{(f.keys.length > 0 ? 1 : 0) + (f.group ? 1 : 0) + (props.showHuy ? 1 : 0)}</b>}
          </button>
        </div>
      </div>
      {more && (
        <div id="dh-more" className="dh-more">
          <label className="check"><input type="radio" checked={f.mode === 'tuyen'} onChange={() => setF({ ...f, mode: 'tuyen' })} /> Tuyến đường</label>
          <label className="check"><input type="radio" checked={f.mode === 'nhom'} onChange={() => setF({ ...f, mode: 'nhom' })} /> Nhóm tuyến đường</label>
          <label className="check"><input type="checkbox" checked={props.showHuy} onChange={() => props.setShowHuy(!props.showHuy)} /> Hiện chuyến đã hủy</label>
        </div>
      )}
      {/* Tầng 4: một hàng ngang duy nhất, cuộn ngang khi dài (không rớt dòng) */}
      {f.mode === 'tuyen' ? (
        <div className="chips dh-rail">
          <button type="button" className={f.keys.length === 0 ? 'chip on' : 'chip'} onClick={() => setF({ ...f, keys: [] })}>Tất cả</button>
          {opts.map((o) => {
            const on = f.keys.includes(o.k);
            return (
              <button key={o.k} type="button" className={on ? 'chip on' : 'chip'} title={o.label}
                      onClick={() => setF({ ...f, keys: on ? f.keys.filter((x) => x !== o.k) : [...f.keys, o.k] })}>{o.label}</button>
            );
          })}
        </div>
      ) : (
        <div className="route-cards dh-groups dh-rail">
          {shownGroups.map((g) => {
            const s = stat(g);
            const on = f.group === g.id;
            return (
              <div key={g.id} className={on ? 'route-card on' : 'route-card'}>
                <button type="button" className="dh-gbtn" onClick={() => setF({ ...f, group: on ? '' : g.id })}>
                  <b>{g.name}</b>
                  <small>{s.n} chuyến · {s.ok} đủ xe + lái{s.n - s.ok ? ` · ${s.n - s.ok} chưa xếp` : ''}</small>
                </button>
                {props.canEditGroups && !g.id.startsWith('auto:') && <button type="button" className="btn small link" onClick={() => setEdit(g)}>Sửa</button>}
              </div>
            );
          })}
          {props.canEditGroups && <button type="button" className="btn small" onClick={() => setEdit({ id: crypto.randomUUID(), name: '', routes: [] })}>+ Nhóm tuyến</button>}
        </div>
      )}
      {edit && (
        <Modal title={groups.some((g) => g.id === edit.id) ? 'Sửa nhóm tuyến đường' : 'Nhóm tuyến đường mới'} onClose={() => setEdit(null)}>
          <form className="form" onSubmit={(e) => {
            e.preventDefault();
            if (!edit.name.trim() || !edit.routes.length) return toast('error', 'Nhập tên nhóm và chọn ít nhất 1 tuyến');
            const g = { ...edit, name: edit.name.trim() };
            void saveGroups(groups.some((x) => x.id === g.id) ? groups.map((x) => (x.id === g.id ? g : x)) : [...groups, g]);
          }}>
            <label>Tên nhóm<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="vd: Biên Hòa – Hố Nai – Vũng Tàu" autoFocus /></label>
            <fieldset className="checklist">
              <legend className="small muted">Các tuyến trong nhóm (cả 2 chiều)</legend>
              {routes.filter((r) => r.is_active).map((r) => (
                <label key={r.id} className="check">
                  <input type="checkbox" checked={edit.routes.includes(r.id)}
                         onChange={(e) => setEdit({ ...edit, routes: e.target.checked ? [...edit.routes, r.id] : edit.routes.filter((x) => x !== r.id) })} /> {r.name}
                </label>
              ))}
            </fieldset>
            <div className="actions">
              <button className="btn primary">Lưu nhóm</button>
              {groups.some((g) => g.id === edit.id) && <button type="button" className="btn link danger-text" onClick={() => void saveGroups(groups.filter((g) => g.id !== edit.id))}>Xóa nhóm</button>}
              <button type="button" className="btn link" onClick={() => setEdit(null)}>Thôi</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/** Lọc chuyến theo thanh lọc */
export function applyFilter<T extends BTrip>(trips: T[], f: Filter, groupRoutes: (id: string) => string[] | null): T[] {
  if (f.mode === 'tuyen') return f.keys.length ? trips.filter((t) => f.keys.includes(`${t.route_id}|${t.direction}`)) : trips;
  if (!f.group) return trips;
  if (f.group.startsWith('auto:')) return trips.filter((t) => t.route_id === f.group.slice(5));
  const rs = groupRoutes(f.group);
  return rs ? trips.filter((t) => rs.includes(t.route_id)) : trips;
}

/** Vé đã giữ / đã bán và số chỗ bán được của từng chuyến: một nguồn cho Dạng bảng và Dạng thẻ */
export function useTripSeats(trips: BTrip[], enabled = true) {
  const [sold, setSold] = useState<Record<string, number>>({});
  const [cap, setCap] = useState<Record<string, number>>({});
  const ids = trips.map((t) => t.id).join(',');
  // tải lại số ghế khi loại xe của chuyến đổi (đổi xe khác sơ đồ, vd 16 chỗ → 29 chỗ), không chỉ khi danh sách chuyến đổi
  const typeKey = [...new Set(trips.map((t) => t.vehicle_type_id).filter(Boolean))].sort().join(',');
  useEffect(() => {
    const list = enabled && ids ? ids.split(',') : [];
    if (!list.length) return;
    void supabase.from('seat_inventory').select('trip_id').in('trip_id', list).in('status', ['dat', 'da_tt', 'cho_xep']).then(({ data }) => {
      const m: Record<string, number> = {};
      for (const r of (data ?? []) as { trip_id: string }[]) m[r.trip_id] = (m[r.trip_id] ?? 0) + 1;
      setSold(m);
    });
    const types = typeKey ? typeKey.split(',') : [];
    if (types.length) {
      void supabase.from('vehicle_type_seats').select('vehicle_type_id').in('vehicle_type_id', types).eq('is_sellable', true).then(({ data }) => {
        const m: Record<string, number> = {};
        for (const r of (data ?? []) as { vehicle_type_id: string }[]) m[r.vehicle_type_id] = (m[r.vehicle_type_id] ?? 0) + 1;
        setCap(m);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, typeKey, enabled]);
  return { sold, cap };
}

/** Dạng bảng: hàng = tuyến theo chiều, cột = giờ; ô = biển số | lái xe | vé đã bán / số ghế */
const GridTripCell = memo(function GridTripCell({ trip, route, direction, vehicle, driverIds, driverName, helperName, sold, capacity, highlight, selHl = 0, hlCount = 0, canEdit, onOpen, onHover }: {
  trip: BTrip; route?: BRoute; direction: Dir; vehicle?: BVeh; driverIds: string[]; driverName: string; helperName: string;
  sold: number; capacity?: number; highlight: boolean; selHl?: HlCellState; hlCount?: number; canEdit: boolean;
  onOpen: (trip: BTrip) => void; onHover: (staffId: string | null) => void;
}) {
  const ready = trip.status === 'mo' && !!vehicle && driverIds.length > 0;
  return (
    <button type="button" className={['dh-cell', trip.status === 'huy' ? 'huy' : ready ? 'ok' : 'thieu', highlight ? 'dh-cung' : '', selHl === 1 ? 'sel-hl' : selHl === -1 ? 'sel-dim' : ''].join(' ')}
      aria-label={`Chuyến ${hhmm(trip.depart_at)} ${dirName(route, direction)}`} data-trip={trip.id}
      aria-pressed={selHl === 1 ? true : undefined}
      disabled={!canEdit || (trip.status !== 'mo' && trip.status !== 'huy')} onClick={() => onOpen(trip)}>
      {selHl === 1 && hlCount > 0 && <span className="dh-hl-count" aria-hidden="true">{hlCount} chuyến</span>}
      <span className="dh-top"><span className="dh-t">{hhmm(trip.depart_at)}<svg className={`dh-lock-state ${trip.departed_at && !trip.edit_unlocked_at ? 'is-locked' : 'is-unlocked'}`} viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-label={trip.departed_at && !trip.edit_unlocked_at ? 'Đang khóa sửa' : 'Đã mở khóa sửa'} role="img">
        {trip.departed_at && !trip.edit_unlocked_at
          ? <><rect x="3" y="7" width="10" height="8" rx="1.5" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></>
          : <><path d="M5 7V5a3 3 0 0 1 5.8-1" /><rect x="3" y="7" width="10" height="8" rx="1.5" /></>}
      </svg></span><span className="dh-ve"><b>{sold}</b>/{capacity ?? '?'}</span></span>
      <span className="dh-pl">{vehicle ? vehicle.plate : '—'}</span>
      <span className="dh-who" onMouseEnter={() => onHover(driverIds[0] ?? null)} onMouseLeave={() => onHover(null)}>
        {driverName || '—'}{helperName && <small className="dh-helper">Phụ: {helperName}</small>}
      </span>
    </button>
  );
});

/** Bảng điều hành: lập chỉ mục theo ID/ô giờ và memo từng ô để giảm render khi dữ liệu chuyến không đổi. */
export function GridView(props: { routes: BRoute[]; trips: BTrip[]; crew: BCrew[]; vehicles: BVeh[]; staff: BStaff[]; onOpen: (t: BTrip) => void; canEdit: boolean;
  selMap?: Map<string, HlCellState>; hlCount?: number }) {
  const { routes, trips, crew, vehicles, staff, onOpen } = props;
  const { sold, cap } = useTripSeats(trips);
  const [hoverStaff, setHoverStaff] = useState<string | null>(null);
  const onHoverStaff = useCallback((id: string | null) => setHoverStaff(id), []);
  const routeById = useMemo(() => new Map(routes.map((route) => [route.id, route] as const)), [routes]);
  const vehicleById = useMemo(() => new Map(vehicles.map((vehicle) => [vehicle.id, vehicle] as const)), [vehicles]);
  const staffById = useMemo(() => new Map(staff.map((member) => [member.id, member] as const)), [staff]);
  const crewByTrip = useMemo(() => {
    const map = new Map<string, BCrew[]>();
    for (const member of crew) {
      const rows = map.get(member.trip_id) ?? [];
      rows.push(member);
      map.set(member.trip_id, rows);
    }
    return map;
  }, [crew]);
  const rowsKeys = useMemo(() => [...new Set(trips.map((trip) => `${trip.route_id}|${trip.direction}`))]
    .map((key) => { const [id, direction] = key.split('|'); return { k: key, r: routeById.get(id), d: direction as Dir }; })
    .sort((a, b) => byPair(a.r?.name ?? '', a.d, b.r?.name ?? '', b.d)), [trips, routeById]);
  const hours = useMemo(() => [...new Set(trips.map((trip) => hhmm(trip.depart_at).slice(0, 2)))].sort(), [trips]);
  const cells = useMemo(() => {
    const map = new Map<string, BTrip[]>();
    for (const trip of trips) {
      const key = `${trip.route_id}|${trip.direction}|${hhmm(trip.depart_at).slice(0, 2)}`;
      const rows = map.get(key) ?? [];
      rows.push(trip);
      map.set(key, rows);
    }
    for (const rows of map.values()) rows.sort((a, b) => a.depart_at.localeCompare(b.depart_at));
    return map;
  }, [trips]);
  if (!trips.length) return <p className="muted">Không có chuyến.</p>;
  return (
    <div className={props.hlCount ? 'table-wrap dh-grid-wrap sel-on' : 'table-wrap dh-grid-wrap'}>
      <table className="dh-grid">
        <thead><tr><th />{hours.map((hour) => <th key={hour}>{hour}:00</th>)}</tr></thead>
        <tbody>
          {rowsKeys.map(({ k, r, d }) => (
            <tr key={k}>
              <th title={dirName(r, d)}>{short(r, d)}<small>{dirName(r, d)}</small></th>
              {hours.map((hour) => {
                const cell = cells.get(`${k}|${hour}`) ?? [];
                return (
                  <td key={hour}>
                    {cell.map((trip) => {
                      const members = (crewByTrip.get(trip.id) ?? []).filter((member) => member.active || trip.status === 'huy');
                      const drivers = members.filter((member) => member.role.startsWith('lai_xe'));
                      const driverIds = drivers.map((member) => member.staff_id);
                      const driverName = drivers.map((member) => staffById.get(member.staff_id)?.full_name).filter(Boolean).join(', ');
                      const helper = members.find((member) => member.role === 'phu_xe');
                      const helperName = helper ? staffById.get(helper.staff_id)?.full_name ?? '' : '';
                      const vehicle = trip.vehicle_id ? vehicleById.get(trip.vehicle_id) : undefined;
                      const selHl: HlCellState = props.selMap?.get(trip.id) ?? 0;
                      return <GridTripCell key={trip.id} trip={trip} route={r} direction={d} vehicle={vehicle}
                        driverIds={driverIds} driverName={driverName} helperName={helperName}
                        sold={sold[trip.id] ?? 0} capacity={trip.vehicle_type_id ? cap[trip.vehicle_type_id] : undefined}
                        highlight={!!hoverStaff && driverIds.includes(hoverStaff)} selHl={selHl} hlCount={selHl === 1 ? props.hlCount ?? 0 : 0}
                        canEdit={props.canEdit}
                        onOpen={onOpen} onHover={onHoverStaff} />;
                    })}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Xe chưa điều / xe đã điều trong ngày (số trong ngoặc = số chuyến).
    hlVehicleKey: khóa xe đang dò nhanh (vehicleKeyOf) — chip trùng biển số được đánh dấu sáng. */
export function VehicleUsage({ trips, vehicles, hlVehicleKey }: { trips: BTrip[]; vehicles: BVeh[]; hlVehicleKey?: string | null }) {
  const used: Record<string, number> = {};
  for (const t of trips) if (t.status === 'mo' && t.vehicle_id) used[t.vehicle_id] = (used[t.vehicle_id] ?? 0) + 1;
  const act = vehicles.filter((v) => v.is_active).sort((a, b) => a.plate.localeCompare(b.plate));
  const free = act.filter((v) => !used[v.id]), busy = act.filter((v) => used[v.id]);
  const hl = (v: BVeh) => !!hlVehicleKey && vehicleKeyOf(v.plate) === hlVehicleKey;
  return (
    <div className="dh-usage small" data-hl-keep>
      <div><b>Xe chưa điều ({free.length}):</b> {free.length ? free.map((v) => <span key={v.id} className={hl(v) ? 'dh-veh free hl' : 'dh-veh free'}>{v.plate}</span>) : <span className="muted">không có</span>}</div>
      <div><b>Xe đã điều ({busy.length}):</b> {busy.length ? busy.map((v) => <span key={v.id} className={hl(v) ? 'dh-veh busy hl' : 'dh-veh busy'}>{v.plate} ({used[v.id]})</span>) : <span className="muted">chưa có</span>}</div>
    </div>
  );
}
