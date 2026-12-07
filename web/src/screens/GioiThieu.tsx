// Giới thiệu nhà xe (trong app): logo, tên, số liệu lấy từ app (đếm lên khi hiện), tuyến đang chạy, liên hệ.
// Chuyển động bằng CSS và IntersectionObserver; tắt khi máy bật "giảm chuyển động". Chưa công khai ra ngoài.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errMsg, supabase } from '../lib/supabase';
import { contacts, useBrand } from '../lib/brand';
import { dirName, type Dir } from '../lib/routes';

interface Stats { xe: number; tuyen: number; nguoi: number; diemDung: number }
interface Route { id: string; code: string; name: string; name_ve: string | null; distance_km: number | null }
interface Sched { id: string; route_id: string; direction: Dir; depart_time: string; days_of_week: number[]; day_rule: 'thu' | 'chan' | 'le'; valid_from: string; valid_to: string | null }
interface Time { time: string; today: boolean; rule: string }
interface Bus { id: string; route_id: string; direction: Dir; time: string; plate: string | null; driver: string | null; departed: boolean }
interface TripRow { id: string; route_id: string; direction: Dir; depart_at: string; vehicle_id: string | null }

const TZ = 'Asia/Ho_Chi_Minh';

/** Ngày hôm nay theo giờ Việt Nam: YYYY-MM-DD */
function todayVN(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Giờ HH:MM theo giờ Việt Nam */
function hhmmVN(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/** Nhãn quy tắc ngày, rỗng nếu chạy hằng ngày */
function ruleLabel(s: Sched): string {
  if (s.day_rule === 'chan') return 'ngày chẵn';
  if (s.day_rule === 'le') return 'ngày lẻ';
  if (s.days_of_week.length >= 7) return '';
  const names = ['', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
  return [...s.days_of_week].sort((a, b) => a - b).map((d) => names[d]).join(' ');
}

/** Chạy hôm nay không? (đúng quy tắc ngày, trong thời hạn lịch) */
function runsOn(s: Sched, ymd: string): boolean {
  if (ymd < s.valid_from) return false;
  if (s.valid_to && ymd > s.valid_to) return false;
  const [y, m, d] = ymd.split('-').map(Number);
  if (s.day_rule === 'chan') return d % 2 === 0;
  if (s.day_rule === 'le') return d % 2 === 1;
  const isoDow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
  return s.days_of_week.includes(isoDow);
}

async function loadStats(): Promise<Stats> {
  const [xe, tuyen, nguoi, dd] = await Promise.all([
    supabase.from('vehicles').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('routes').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('staff_members').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('stops').select('id', { count: 'exact', head: true }).eq('is_active', true),
  ]);
  for (const r of [xe, tuyen, nguoi, dd]) if (r.error) throw r.error;
  return { xe: xe.count ?? 0, tuyen: tuyen.count ?? 0, nguoi: nguoi.count ?? 0, diemDung: dd.count ?? 0 };
}

/** Số đếm lên từ 0 khi cuộn tới; máy bật giảm chuyển động thì hiện luôn số cuối */
function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!el || reduce || typeof IntersectionObserver === 'undefined') { setN(to); return; }
    let raf = 0;
    let started = false;
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting || started) return;
      started = true;
      io.disconnect();
      const t0 = performance.now();
      const tick = (now: number) => {
        const p = Math.min(1, (now - t0) / 1100);
        setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [to]);
  return <span ref={ref}>{n}</span>;
}

/** Xe khách nhỏ, không tự chạy (chuyển động do khung cha) */
function BusIcon({ className = 'gt-bus-svg' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 56" aria-hidden="true">
      <rect x="2" y="6" width="112" height="38" rx="6" fill="#ffffff" />
      <rect x="10" y="12" width="20" height="13" rx="2" className="gt-glass" />
      <rect x="36" y="12" width="20" height="13" rx="2" className="gt-glass" />
      <rect x="62" y="12" width="20" height="13" rx="2" className="gt-glass" />
      <rect x="88" y="12" width="20" height="13" rx="2" className="gt-glass" />
      <rect x="2" y="32" width="112" height="4" fill="#f5b400" />
      <rect x="110" y="30" width="6" height="8" rx="1" fill="#ffd23f" />
      <circle cx="26" cy="46" r="7" fill="#111" />
      <circle cx="94" cy="46" r="7" fill="#111" />
      <circle cx="26" cy="46" r="3" fill="#bbb" />
      <circle cx="94" cy="46" r="3" fill="#bbb" />
    </svg>
  );
}

/** Cảnh phòng vé: biển đèn nhấp nháy, vé trượt ra, hộp hàng nhún, xe chạy qua phía sau */
function OfficeScene({ name, parcel }: { name: string; parcel: boolean }) {
  return (
    <div className="gt-scene" aria-hidden="true">
      <div className="gt-scene-pass"><BusIcon className="gt-scene-bus" /></div>
      <div className="gt-scene-win">
        <span className="gt-scene-sign">{name}</span>
        <i className="gt-ticket">VÉ</i>
        <span className="gt-counter" />
      </div>
      {parcel ? (
        <svg className="gt-parcel" viewBox="0 0 40 36">
          <rect x="4" y="10" width="32" height="24" rx="2" fill="#c98b3c" />
          <rect x="4" y="16" width="32" height="4" fill="#e7b46b" />
          <path d="M4 10 L12 2 H28 L36 10 Z" fill="#e0a85a" />
        </svg>
      ) : null}
    </div>
  );
}

function Truck() {
  return (
    <svg className="gt-truck" viewBox="0 0 120 56" aria-hidden="true">
      <rect x="2" y="6" width="74" height="36" rx="4" fill="#ffffff" />
      <path d="M80 16h22l12 14v12H80z" fill="#ffffff" />
      <rect x="86" y="20" width="18" height="10" rx="2" className="gt-glass" />
      <circle cx="24" cy="46" r="7" fill="#111" />
      <circle cx="92" cy="46" r="7" fill="#111" />
      <circle cx="24" cy="46" r="3" fill="#bbb" />
      <circle cx="92" cy="46" r="3" fill="#bbb" />
    </svg>
  );
}

interface Branch { id: string; code: string; name: string; address: string | null; phone: string | null }
interface Office { id: string; branch_id: string; code: string; name: string; address: string | null; phone: string | null }

/** Các khâu của lái xe trước khi đón và trả khách. Bốn khâu đầu theo checklist trước chuyến. */
const STEPS: { title: string; text: string }[] = [
  { title: 'Nhận lệnh điều hành', text: 'Nhận chuyến, tuyến, giờ chạy và nhiệm vụ rõ ràng trước khi rời bến.' },
  { title: 'Kiểm tra giấy tờ', text: 'Giấy phép lái xe, khám sức khỏe và tập huấn còn hiệu lực; xe đủ đăng ký, kiểm định, bảo hiểm, phù hiệu.' },
  { title: 'Kiểm tra xe', text: 'Phanh, lốp, lái, đèn, còi; thiết bị giám sát hành trình và camera hoạt động.' },
  { title: 'Rà soát giờ lái và cảnh báo', text: 'Giờ lái, nghỉ đủ theo quy định; các cảnh báo còn tồn đọng đã được xử lý.' },
  { title: 'Đón khách', text: 'Đến điểm đón đúng giờ, xếp khách và hàng hóa lên xe gọn gàng.' },
  { title: 'Trả khách', text: 'Trả khách đúng điểm, bàn giao hàng hóa và kiểm tra xe lần cuối trước khi rời.' },
];

/** Hiện dần khi cuộn tới; máy bật giảm chuyển động thì hiện luôn */
function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const el = ref.current;
    if (shown || !el || typeof IntersectionObserver === 'undefined') { setShown(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { setShown(true); io.disconnect(); } }, { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  return <div ref={ref} className={`gt-rv${shown ? ' in' : ''} ${className}`.trim()} style={{ transitionDelay: `${delay}ms` }}>{children}</div>;
}

/** Đường chạy: xe của các chuyến hôm nay chạy qua, mỗi xe kèm giờ, biển số và tên lái xe */
function Road({ buses }: { buses: Bus[] }) {
  const n = Math.max(buses.length, 1);
  return (
    <div className="gt-road2" aria-label={buses.length ? `${buses.length} xe chạy hôm nay` : 'Hôm nay chưa có xe chạy'}>
      {buses.length === 0 ? <span className="gt-road-empty">Hôm nay chưa có xe chạy</span> : null}
      {buses.map((b, i) => (
        <div key={b.id} className={`gt-bus${b.departed ? ' gone' : ''}`} style={{ animationDelay: `-${((i * 16) / n).toFixed(2)}s` }} title={`${b.time} · ${b.plate ?? 'Xe đang xếp'} · ${b.driver ?? 'Chưa xếp lái xe'}`}>
          <span className="gt-bus-tag"><b>{b.time}</b> {b.plate ?? 'Xe đang xếp'}<small>{b.driver ?? 'Chưa xếp lái xe'}</small></span>
          <BusIcon />
        </div>
      ))}
    </div>
  );
}

export function GioiThieuScreen() {
  const brand = useBrand();
  const [stats, setStats] = useState<Stats | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [scheds, setScheds] = useState<Sched[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [offices, setOffices] = useState<Office[]>([]);
  const [buses, setBuses] = useState<Bus[]>([]);
  const [err, setErr] = useState('');
  const today = todayVN();

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [s, r] = await Promise.all([
          loadStats(),
          supabase.from('routes').select('id, code, name, name_ve, distance_km').eq('is_active', true).order('code').limit(8),
        ]);
        if (r.error) throw r.error;
        const rs = (r.data ?? []) as Route[];
        let sc: Sched[] = [];
        if (rs.length) {
          const q = await supabase.from('schedules')
            .select('id, route_id, direction, depart_time, days_of_week, day_rule, valid_from, valid_to')
            .eq('is_active', true).in('route_id', rs.map((x) => x.id)).order('depart_time');
          if (q.error) throw q.error;
          sc = (q.data ?? []) as Sched[];
        }
        const [bq, oq] = await Promise.all([
          supabase.from('branches').select('id, code, name, address, phone').eq('is_active', true).order('code'),
          supabase.from('ticket_offices').select('id, branch_id, code, name, address, phone').eq('is_active', true).order('code'),
        ]);
        if (bq.error) throw bq.error;
        if (oq.error) throw oq.error;
        // Xe chạy hôm nay: chuyến đã mở, biển số và tên lái xe chính (theo quyền xem của người dùng)
        let bs: Bus[] = [];
        if (rs.length) {
          const tq = await supabase.from('trips').select('id, route_id, direction, depart_at, vehicle_id')
            .eq('service_date', today).eq('status', 'mo').in('route_id', rs.map((x) => x.id)).order('depart_at');
          if (tq.error) throw tq.error;
          const trips = (tq.data ?? []) as TripRow[];
          const tripIds = trips.map((t) => t.id);
          const vIds = [...new Set(trips.map((t) => t.vehicle_id).filter((x): x is string => !!x))];
          let crew: { trip_id: string; staff_id: string }[] = [];
          if (tripIds.length) {
            const cq = await supabase.from('trip_crew').select('trip_id, staff_id').in('trip_id', tripIds).eq('role', 'lai_xe_1').eq('active', true);
            if (cq.error) throw cq.error;
            crew = (cq.data ?? []) as { trip_id: string; staff_id: string }[];
          }
          const plates = new Map<string, string>();
          if (vIds.length) {
            const vq = await supabase.from('vehicles').select('id, plate').in('id', vIds);
            if (vq.error) throw vq.error;
            for (const v of (vq.data ?? []) as { id: string; plate: string }[]) plates.set(v.id, v.plate);
          }
          const staffIds = [...new Set(crew.map((c) => c.staff_id))];
          const names = new Map<string, string>();
          if (staffIds.length) {
            const nq = await supabase.from('staff_members').select('id, full_name').in('id', staffIds);
            if (nq.error) throw nq.error;
            for (const n of (nq.data ?? []) as { id: string; full_name: string }[]) names.set(n.id, n.full_name);
          }
          const drv = new Map(crew.map((c) => [c.trip_id, c.staff_id]));
          const now = Date.now();
          bs = trips.map((t) => {
            const sid = drv.get(t.id);
            return {
              id: t.id, route_id: t.route_id, direction: t.direction, time: hhmmVN(t.depart_at),
              plate: t.vehicle_id ? plates.get(t.vehicle_id) ?? null : null,
              driver: sid ? names.get(sid) ?? null : null,
              departed: new Date(t.depart_at).getTime() <= now,
            };
          });
        }
        if (alive) { setStats(s); setRoutes(rs); setScheds(sc); setBranches((bq.data ?? []) as Branch[]); setOffices((oq.data ?? []) as Office[]); setBuses(bs); }
      } catch (e) {
        if (alive) setErr(errMsg(e));
      }
    })();
    return () => { alive = false; };
  }, []);

  /** Giờ chạy của một tuyến theo chiều; giờ chạy hôm nay được đánh dấu */
  const timesOf = (routeId: string, dir: Dir): Time[] => {
    const seen = new Map<string, Time>();
    for (const s of scheds) {
      if (s.route_id !== routeId || s.direction !== dir) continue;
      const time = s.depart_time.slice(0, 5);
      const rule = ruleLabel(s);
      const cur = seen.get(time);
      const on = runsOn(s, today);
      if (!cur) seen.set(time, { time, today: on, rule });
      else if (on && !cur.today) seen.set(time, { time, today: true, rule: cur.rule });
    }
    return [...seen.values()].sort((a, b) => a.time.localeCompare(b.time));
  };

  const figures: { label: string; value: number }[] = stats
    ? [{ label: 'Xe đang hoạt động', value: stats.xe }, { label: 'Tuyến đang chạy', value: stats.tuyen },
       { label: 'Lái xe & nhân viên', value: stats.nguoi }, { label: 'Điểm đón trả', value: stats.diemDung }]
    : [];

  return (
    <div className="gt">
      <section className="gt-hero">
        <div className="gt-hero-top">
          {brand?.logo ? <img className="gt-logo" src={brand.logo} alt="" /> : null}
          <div>
            <h2 className="gt-name">{brand?.name || 'Nhà xe'}</h2>
            {brand?.address ? <p className="gt-sub">{brand.address}</p> : null}
          </div>
        </div>
        <div className="gt-road" aria-hidden="true"><Truck /></div>
      </section>

      {err ? <p className="nsx-expired">{err}</p> : null}

      <section className="gt-stats">
        {figures.map((f, i) => (
          <div className="gt-stat" key={f.label} style={{ animationDelay: `${i * 90}ms` }}>
            <b><CountUp to={f.value} /></b>
            <span>{f.label}</span>
          </div>
        ))}
      </section>

      <section className="gt-card">
        <h3>Lịch chạy theo tuyến</h3>
        <p className="muted small gt-note">Giờ được tô đậm là giờ chạy hôm nay ({new Date(today + 'T12:00:00+07:00').toLocaleDateString('vi-VN', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}).</p>
        {routes.length === 0 && !err ? <p className="muted small">Chưa có tuyến.</p> : null}
        <div className="gt-tt-list">
          {routes.map((r, i) => (
            <article key={r.id} className="gt-tt" style={{ animationDelay: `${i * 70}ms` }}>
              <header>
                <b>{r.name}</b>
                {r.distance_km ? <small className="muted">{r.distance_km} km</small> : null}
              </header>
              {(['di', 've'] as Dir[]).map((d) => {
                const list = timesOf(r.id, d);
                return (
                  <div key={d} className="gt-dir">
                    <span className="gt-dir-n">{dirName(r, d)}</span>
                    <Road buses={buses.filter((b) => b.route_id === r.id && b.direction === d)} />
                    {list.length === 0 ? <span className="muted small">Chưa có giờ chạy</span> : (
                      <div className="gt-times">
                        {list.map((t) => (
                          <span key={t.time} className={`gt-time${t.today ? ' on' : ''}`} title={t.rule ? `Chạy ${t.rule}` : 'Chạy hằng ngày'}>
                            {t.time}{t.rule ? <small> {t.rule}</small> : null}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </article>
          ))}
        </div>
      </section>

      <section className="gt-card">
        <h3>Phòng vé</h3>
        <p className="muted small gt-note">Khách đến mua vé và gửi hàng tại các phòng vé dưới đây.</p>
        {branches.filter((b) => offices.some((o) => o.branch_id === b.id)).map((b) => (
          <div key={b.id} className="gt-branch">
            <div className="gt-branch-h"><b>{b.name}</b>{b.address ? <small className="muted">{b.address}</small> : null}</div>
            <div className="gt-signs">
              {offices.filter((o) => o.branch_id === b.id).map((o, i) => (
                <Reveal key={o.id} delay={i * 80} className="gt-sign-wrap">
                  <article className="gt-place">
                    <OfficeScene name={`Phòng vé ${o.name}`} parcel />
                    <div className="gt-place-b">
                      <b className="gt-place-t">Phòng vé {o.name}</b>
                      {o.address ? <p className="muted small gt-place-a">{o.address}</p> : null}
                      <div className="gt-tags"><i>Bán vé</i><i>Gửi hàng</i></div>
                      <div className="gt-place-act">
                        {o.phone ? <a className="btn small" href={`tel:${o.phone.replace(/\s+/g, '')}`}>Gọi {o.phone}</a> : null}
                        {o.address ? <a className="btn small" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address)}`}>Chỉ đường</a> : null}
                      </div>
                    </div>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        ))}
        {branches.length === 0 && !err ? <p className="muted small">Chưa có phòng vé.</p> : null}
      </section>

      <section className="gt-card">
        <h3>Trước khi đón khách</h3>
        <p className="muted small gt-note">Lái xe hoàn tất các khâu này trước mỗi chuyến.</p>
        <ol className="gt-steps">
          {STEPS.map((st, i) => (
            <li key={st.title}>
              <Reveal delay={i * 90} className="gt-step">
                <span className="gt-step-n">{i + 1}</span>
                <div>
                  <b>{st.title}</b>
                  <p className="muted small">{st.text}</p>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
      </section>

      {brand ? (
        <section className="gt-card">
          <h3>Liên hệ</h3>
          {[...(brand.phone ? [`ĐT: ${brand.phone}`] : []), ...contacts(brand).filter((x) => !x.startsWith('ĐT:'))].map((line) => (
            <p key={line} className="gt-line">{line}</p>
          ))}
        </section>
      ) : null}
    </div>
  );
}
