// Giới thiệu nhà xe (trong app): logo, tên, số liệu lấy từ app (đếm lên khi hiện), tuyến đang chạy, liên hệ.
// Chuyển động bằng CSS và IntersectionObserver; tắt khi máy bật "giảm chuyển động". Chưa công khai ra ngoài.
import { useEffect, useRef, useState } from 'react';
import { errMsg, supabase } from '../lib/supabase';
import { contacts, useBrand } from '../lib/brand';
import { dirName, type Dir } from '../lib/routes';

interface Stats { xe: number; tuyen: number; nguoi: number; diemDung: number }
interface Route { id: string; code: string; name: string; name_ve: string | null; distance_km: number | null }
interface Sched { id: string; route_id: string; direction: Dir; depart_time: string; days_of_week: number[]; day_rule: 'thu' | 'chan' | 'le'; valid_from: string; valid_to: string | null }
interface Time { time: string; today: boolean; rule: string }

const TZ = 'Asia/Ho_Chi_Minh';

/** Ngày hôm nay theo giờ Việt Nam: YYYY-MM-DD */
function todayVN(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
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

export function GioiThieuScreen() {
  const brand = useBrand();
  const [stats, setStats] = useState<Stats | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [scheds, setScheds] = useState<Sched[]>([]);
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
        if (alive) { setStats(s); setRoutes(rs); setScheds(sc); }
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
