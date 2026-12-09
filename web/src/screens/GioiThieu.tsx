// Giới thiệu nhà xe (trong app): hồ sơ "Về chúng tôi" dựng từ số liệu thật trong app, khâu trước khi đón khách, liên hệ. Chưa công khai ra ngoài.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { errMsg, supabase } from '../lib/supabase';
import { contacts, useBrand } from '../lib/brand';
import { type Dir } from '../lib/routes';
import { BannerSlider } from '../components/BannerSlider';
import { BannerDesigner } from '../components/BannerDesigner';

interface Route { id: string; name: string; name_ve: string | null; distance_km: number | null }
interface Sched { route_id: string; direction: Dir; depart_time: string }
interface Facts {
  xeTong: number;
  xeLoai: { name: string; n: number }[];
  routes: Route[];
  sched: Sched[];
  nhanSu: number;
  diemDung: number;
  phongVe: string[];
}

async function loadFacts(): Promise<Facts> {
  const [vq, rq, sq, nq, dq, bq] = await Promise.all([
    supabase.from('vehicles').select('vehicle_type_id').eq('is_active', true),
    supabase.from('routes').select('id, name, name_ve, distance_km').eq('is_active', true).order('name'),
    supabase.from('schedules').select('route_id, direction, depart_time').eq('is_active', true),
    supabase.from('staff_members').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('stops').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('branches').select('name').eq('is_active', true).order('name'),
  ]);
  for (const r of [vq, rq, sq, nq, dq, bq]) if (r.error) throw r.error;
  // Phòng vé: chi nhánh có tên "Phòng vé …" (bỏ "Phòng Lái Xe" và các phòng khác)
  const phongVe = ((bq.data ?? []) as { name: string }[])
    .map((b) => b.name.trim())
    .filter((n) => /^phòng vé\s/i.test(n))
    .map((n) => n.replace(/^phòng vé\s+/i, ''));
  const vehicles = (vq.data ?? []) as { vehicle_type_id: string | null }[];
  const typeIds = [...new Set(vehicles.map((v) => v.vehicle_type_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (typeIds.length) {
    const tq = await supabase.from('vehicle_types').select('id, name').in('id', typeIds);
    if (tq.error) throw tq.error;
    for (const t of (tq.data ?? []) as { id: string; name: string }[]) names.set(t.id, t.name);
  }
  const counts = new Map<string, number>();
  for (const v of vehicles) if (v.vehicle_type_id && names.has(v.vehicle_type_id)) counts.set(v.vehicle_type_id, (counts.get(v.vehicle_type_id) ?? 0) + 1);
  const xeLoai = [...counts].map(([id, n]) => ({ name: names.get(id) ?? '', n })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  return {
    xeTong: vehicles.length,
    xeLoai,
    routes: (rq.data ?? []) as Route[],
    sched: (sq.data ?? []) as Sched[],
    nhanSu: nq.count ?? 0,
    diemDung: dq.count ?? 0,
    phongVe,
  };
}

const hm = (t: string) => t.slice(0, 5);

/** Đoạn văn "Về chúng tôi": chỉ ghi số liệu có trong app; mục trống thì bỏ qua */
function aboutParagraphs(name: string, f: Facts): string[] {
  const out: string[] = [];
  if (f.routes.length) {
    const ten = f.routes.map((r) => `${r.name}${r.distance_km ? ` (${Number(r.distance_km)} km)` : ''}`);
    out.push(`${name || 'Nhà xe'} vận hành ${f.routes.length} tuyến khách cố định: ${ten.join('; ')}.`);
  }
  if (f.xeTong) {
    const loai = f.xeLoai.filter((t) => t.name).map((t) => `${t.name}: ${t.n} xe`).join(', ');
    out.push(`Đội xe đang hoạt động gồm ${f.xeTong} xe${loai ? ` (${loai})` : ''}.`);
  }
  if (f.nhanSu) out.push(`${f.nhanSu} nhân sự đang làm việc, gồm lái xe và nhân viên điều hành.`);
  for (const r of f.routes) {
    const cua = f.sched.filter((s) => s.route_id === r.id);
    if (!cua.length) continue;
    const di = cua.filter((s) => s.direction === 'di').length;
    const ve = cua.filter((s) => s.direction === 've').length;
    const times = cua.map((s) => s.depart_time).sort();
    out.push(`Tuyến ${r.name}: ${di} chuyến chiều đi và ${ve} chuyến chiều về trong lịch chạy, xuất bến từ ${hm(times[0])} đến ${hm(times[times.length - 1])}.`);
  }
  out.push('Đội xe 16 chỗ đời mới, có điều hòa, được bảo dưỡng định kỳ hàng quý.');
  out.push('Dịch vụ gửi hàng hóa, bưu kiện hỏa tốc trong ngày, có biên nhận.');
  out.push('Cam kết xuất bến đúng giờ và không nhồi khách.');
  if (f.phongVe.length) out.push(`Khách mua vé và gửi hàng tại phòng vé ${f.phongVe.join(', ')}.`);
  out.push('Trước mỗi chuyến, lái xe hoàn tất các khâu: nhận lệnh điều hành, kiểm tra giấy tờ và xe, rà soát giờ lái, rồi mới đón khách. Vé được in trên máy in nhiệt; khách có thể thanh toán bằng chuyển khoản qua mã QR.');
  if (f.diemDung) out.push(`Hệ thống đang quản lý ${f.diemDung} điểm đón, trả khách.`);
  return out;
}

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

const VIDEO_BUCKET = 'gioi-thieu';
const VIDEO_MAX_MB = 100;

/** Video giới thiệu: tải lên, xem, xóa. Tệp nằm trong bucket riêng của nhà xe; quyền ghi do RLS kiểm tra. */
function VideoTab({ tenantId, canManage }: { tenantId: string; canManage: boolean }) {
  const path = `${tenantId}/gioi-thieu-60s.mp4`;
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const r = await supabase.storage.from(VIDEO_BUCKET).createSignedUrl(path, 3600);
    setUrl(r.error || !r.data ? null : r.data.signedUrl);
    setLoading(false);
  }, [path]);

  useEffect(() => { if (tenantId) void load(); }, [tenantId, load]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.type !== 'video/mp4') { setMsg('Chỉ nhận tệp MP4.'); return; }
    if (f.size > VIDEO_MAX_MB * 1024 * 1024) { setMsg(`Tệp quá ${VIDEO_MAX_MB} MB.`); return; }
    setBusy('Đang tải lên…'); setMsg('');
    try {
      const up = await supabase.storage.from(VIDEO_BUCKET).upload(path, f, { upsert: true, contentType: 'video/mp4' });
      if (up.error) throw up.error;
      await load();
      setMsg('Đã lưu video.');
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setBusy('');
    }
  };

  const remove = async () => {
    if (!window.confirm('Xóa video giới thiệu? Không thể hoàn tác.')) return;
    setBusy('Đang xóa…'); setMsg('');
    try {
      const r = await supabase.storage.from(VIDEO_BUCKET).remove([path]);
      if (r.error) throw r.error;
      setUrl(null);
      setMsg('Đã xóa video.');
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="gt-card">
      <h3>Video giới thiệu</h3>
      {loading ? <p className="muted small">Đang tải…</p>
        : url ? <video className="gt-video" controls preload="metadata" src={url} />
        : <p className="muted small">Chưa có video.</p>}
      {canManage ? (
        <div className="gt-video-act">
          <label className="btn small">
            Tải video lên (MP4, tối đa {VIDEO_MAX_MB} MB)
            <input type="file" accept="video/mp4" hidden disabled={!!busy}
                   onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {url ? <button type="button" className="btn small" disabled={!!busy} onClick={() => void remove()}>Xóa video</button> : null}
        </div>
      ) : null}
      {busy ? <p className="muted small">{busy}</p> : null}
      {msg ? <p className="muted small">{msg}</p> : null}
    </section>
  );
}

export function GioiThieuScreen({ tenantId, canManage }: { tenantId: string; canManage: boolean }) {
  const brand = useBrand();
  const [view, setView] = useState<'gt' | 'video' | 'thietke'>('gt');
  const [facts, setFacts] = useState<Facts | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const f = await loadFacts();
        if (alive) setFacts(f);
      } catch (e) {
        if (alive) setErr(errMsg(e));
      }
    })();
    return () => { alive = false; };
  }, []);

  const paras = facts ? aboutParagraphs(brand?.name ?? '', facts) : [];

  return (
    <div className="gt">
      <BannerSlider tenantId={tenantId} canManage={canManage} name={brand?.name || 'Nhà xe'} />
      <section className="gt-hero">
        <div className="gt-hero-top">
          {brand?.logo ? <img className="gt-logo" src={brand.logo} alt="" /> : null}
          <div>
            <h2 className="gt-name">{brand?.name || 'Nhà xe'}</h2>
            {brand?.address ? <p className="gt-sub">{brand.address}</p> : null}
          </div>
        </div>
      </section>

      <div className="gt-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'gt'} className={view === 'gt' ? 'on' : ''} onClick={() => setView('gt')}>Giới thiệu</button>
        <button type="button" role="tab" aria-selected={view === 'video'} className={view === 'video' ? 'on' : ''} onClick={() => setView('video')}>Video</button>
        {canManage ? <button type="button" role="tab" aria-selected={view === 'thietke'} className={view === 'thietke' ? 'on' : ''} onClick={() => setView('thietke')}>Thiết kế banner</button> : null}
      </div>

      {view === 'thietke' && canManage ? <BannerDesigner tenantId={tenantId} /> : view === 'video' ? <VideoTab tenantId={tenantId} canManage={canManage} /> : <>
      {err ? <p className="nsx-expired">{err}</p> : null}

      <section className="gt-card gt-about">
        <h3>Về chúng tôi</h3>
        {facts && paras.length === 0 ? <p className="muted small">Chưa có dữ liệu để giới thiệu.</p> : null}
        {paras.map((p) => <p key={p}>{p}</p>)}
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
      </>}
    </div>
  );
}
