// Giới thiệu nhà xe (trong app): logo, tên, số liệu lấy từ app (đếm lên khi hiện), tuyến đang chạy, liên hệ.
// Chuyển động bằng CSS và IntersectionObserver; tắt khi máy bật "giảm chuyển động". Chưa công khai ra ngoài.
import { useEffect, useRef, useState } from 'react';
import { errMsg, supabase } from '../lib/supabase';
import { contacts, useBrand } from '../lib/brand';

interface Stats { xe: number; tuyen: number; nguoi: number; diemDung: number }
interface Route { id: string; code: string; name: string; distance_km: number | null }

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
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [s, r] = await Promise.all([
          loadStats(),
          supabase.from('routes').select('id, code, name, distance_km').eq('is_active', true).order('code').limit(8),
        ]);
        if (r.error) throw r.error;
        if (alive) { setStats(s); setRoutes((r.data ?? []) as Route[]); }
      } catch (e) {
        if (alive) setErr(errMsg(e));
      }
    })();
    return () => { alive = false; };
  }, []);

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
        <h3>Tuyến đang chạy</h3>
        {routes.length === 0 && !err ? <p className="muted small">Chưa có tuyến.</p> : null}
        <ul className="gt-routes">
          {routes.map((r, i) => (
            <li key={r.id} style={{ animationDelay: `${i * 70}ms` }}>
              <span>{r.name}</span>
              {r.distance_km ? <small className="muted">{r.distance_km} km</small> : null}
            </li>
          ))}
        </ul>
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
