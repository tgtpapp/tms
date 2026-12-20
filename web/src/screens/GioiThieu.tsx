// Giới thiệu nhà xe (trong app): hồ sơ "Về chúng tôi" dựng từ số liệu thật trong app, khâu trước khi đón khách, liên hệ. Chưa công khai ra ngoài.
// Số liệu đọc qua hàm company_overview: mọi vai trò trong nhà xe thấy cùng một con số (không bị giới hạn "chỉ xe của mình").
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { confirmInApp } from '../lib/confirm';
import { errMsg, rpc, supabase } from '../lib/supabase';
import { contacts, useBrand } from '../lib/brand';
import { BannerSlider } from '../components/BannerSlider';
import { BannerDesigner } from '../components/BannerDesigner';
import { BannerCanvasStudio } from '../components/BannerCanvasStudio';
import { CompanyPhotoLibrary } from '../components/CompanyPhotoLibrary';
import { AiStudioScreen } from '../components/AiStudioScreen';
import type { StudioAccess } from '../lib/aiStudioLogic';

interface Facts {
  vehicles: { total: number; types: { name: string; count: number }[] };
  routes: { name: string; km: number | null; di: number; ve: number; first: string | null; last: string | null }[];
  staff: { lanes: number; crew: number; office: number };
  stops: number;
  offices: string[];
  extra: string;
  can_edit: boolean;
}

/** Đọc số liệu giới thiệu (hàm trong database) */
const loadFacts = () => rpc<Facts>('company_overview');

/** Dòng "mua vé / gửi hàng" chỉ ghi khi nhà xe có khai báo phòng vé */
const officeLine = (offices: string[]) => {
  const ten = offices.map((n) => n.replace(/^phòng vé\s+/i, '').trim()).filter(Boolean).join(', ');
  return ten ? `Khách mua vé và gửi hàng tại phòng vé ${ten}.` : '';
};

/** Câu về nhân sự: chỉ ghi loại có người, không tự thêm "gồm lái xe và nhân viên điều hành" khi không đúng */
const staffText = (s: Facts['staff']) => {
  const phan = [
    s.lanes ? `${s.lanes} lái xe` : '',
    s.crew ? `${s.crew} phụ xe` : '',
    s.office ? `${s.office} nhân viên văn phòng` : '',
  ].filter(Boolean);
  return phan.length ? `${s.lanes + s.crew + s.office} nhân sự đang làm việc, gồm ${phan.join(', ')}.` : '';
};

const hm = (t: string | null) => (t ? t.slice(0, 5) : '');

/** Đoạn văn "Về chúng tôi": chỉ ghi số liệu có trong app; mục trống thì bỏ qua, không thêm câu quảng cáo cố định */
function aboutParagraphs(name: string, f: Facts): string[] {
  const out: string[] = [];
  const ten = name || 'Nhà xe';
  if (f.routes.length) {
    const ds = f.routes.map((r) => `${r.name}${r.km ? ` (${Number(r.km)} km)` : ''}`);
    out.push(`${ten} vận hành ${f.routes.length} tuyến khách cố định: ${ds.join('; ')}.`);
  }
  if (f.vehicles.total) {
    const loai = f.vehicles.types.filter((t) => t.name).map((t) => `${t.name}: ${t.count} xe`).join(', ');
    out.push(`Đội xe đang hoạt động gồm ${f.vehicles.total} xe${loai ? ` (${loai})` : ''}.`);
  }
  const ns = staffText(f.staff);
  if (ns) out.push(ns);
  for (const r of f.routes) {
    if (!r.di && !r.ve) continue;
    const gio = r.first && r.last ? `, xuất bến từ ${hm(r.first)} đến ${hm(r.last)}` : '';
    out.push(`Tuyến ${r.name}: ${r.di} chuyến chiều đi và ${r.ve} chuyến chiều về trong lịch chạy${gio}.`);
  }
  const pv = officeLine(f.offices);
  if (pv) out.push(pv);
  if (f.stops) out.push(`Hệ thống đang quản lý ${f.stops} điểm đón, trả khách.`);
  // Nhà xe tự viết thêm: mỗi dòng là một đoạn
  for (const line of f.extra.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) out.push(line);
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

/** Nhà xe tự viết thêm phần giới thiệu (cấu hình gioi_thieu.them). Người có settings.edit sửa; người khác chỉ xem. */
function ExtraTab({ canEdit, value, onSaved }: { canEdit: boolean; value: string; onSaved: () => void }) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { setText(value); }, [value]);

  const save = async () => {
    setBusy(true); setMsg('');
    try {
      const { error } = await supabase.from('tenant_settings').upsert(
        { key: 'gioi_thieu.them', value: text.trim() }, { onConflict: 'tenant_id,key' });
      if (error) throw new Error(error.message);
      setMsg('Đã lưu.');
      onSaved();
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="gt-card">
      <h3>Giới thiệu thêm</h3>
      {canEdit ? (
        <>
          <p className="muted small">Phần này hiện trong tab Giới thiệu, ngay dưới các số liệu tự tính. Mỗi dòng là một đoạn.</p>
          <textarea className="gt-extra" rows={8} value={text} disabled={busy}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={'Ví dụ: Nhà xe có phòng chờ máy lạnh tại bến, giữ hàng miễn phí 2 ngày…'} />
          <div className="gt-video-act">
            <button type="button" className="btn small" disabled={busy} onClick={() => void save()}>Lưu giới thiệu</button>
            {value ? <button type="button" className="btn small" disabled={busy} onClick={() => setText(value)}>Hoàn tác</button> : null}
          </div>
        </>
      ) : value ? <>{value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((x) => <p key={x}>{x}</p>)}</>
        : <p className="muted small">Nhà xe chưa viết phần giới thiệu thêm.</p>}
      {busy ? <p className="muted small">Đang lưu…</p> : null}
      {msg ? <p className="muted small">{msg}</p> : null}
    </section>
  );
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
    if (!await confirmInApp('Xóa video giới thiệu? Không thể hoàn tác.')) return;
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

export function GioiThieuScreen({ tenantId, canManage, studio }: { tenantId: string; canManage: boolean; studio: StudioAccess }) {
  const brand = useBrand();
  const [view, setView] = useState<'gt' | 'video' | 'them' | 'thietke' | 'canvas' | 'creative' | 'aistudio'>('gt');
  const [facts, setFacts] = useState<Facts | null>(null);
  const [err, setErr] = useState('');

  const reload = useCallback(async () => {
    try {
      setFacts(await loadFacts());
      setErr('');
    } catch (e) {
      setErr(errMsg(e));
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const ten = brand?.name || 'Nhà xe';   // tên thường dùng (không phải tên pháp lý in hoa)
  const paras = facts ? aboutParagraphs(ten, facts) : [];

  return (
    <div className="gt">
      <BannerSlider tenantId={tenantId} canManage={canManage} name={ten} />
      <section className="gt-hero">
        <div className="gt-hero-top">
          {brand?.logo ? <img className="gt-logo" src={brand.logo} alt="" /> : null}
          <div>
            <h2 className="gt-name">{ten}</h2>
            {brand?.address ? <p className="gt-sub">{brand.address}</p> : null}
          </div>
        </div>
      </section>

      <div className="gt-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'gt'} className={view === 'gt' ? 'on' : ''} onClick={() => setView('gt')}>Giới thiệu</button>
        <button type="button" role="tab" aria-selected={view === 'video'} className={view === 'video' ? 'on' : ''} onClick={() => setView('video')}>Video</button>
        <button type="button" role="tab" aria-selected={view === 'them'} className={view === 'them' ? 'on' : ''} onClick={() => setView('them')}>Giới thiệu thêm</button>
        {canManage ? <>
          <button type="button" role="tab" aria-selected={view === 'thietke'} className={view === 'thietke' ? 'on' : ''} onClick={() => setView('thietke')}>Banner cổ điển</button>
          <button type="button" role="tab" aria-selected={view === 'canvas'} className={view === 'canvas' ? 'on' : ''} onClick={() => setView('canvas')}>Creative Studio · Canvas</button>
          <button type="button" role="tab" aria-selected={view === 'creative'} className={view === 'creative' ? 'on' : ''} onClick={() => setView('creative')}>Thư viện ảnh nhà xe</button>
        </> : null}
        {/* AI Studio thuộc quyền AI (`ai.use`), không phải quyền sửa Cài đặt: người được cấp dùng AI
            vẫn mở được dù không sửa được cài đặt; thiếu quyền thì tab vẫn bấm được để đọc lý do. */}
        {studio.canOpen || canManage ? (
          <button type="button" role="tab" aria-selected={view === 'aistudio'} className={view === 'aistudio' ? 'on' : ''}
            title={studio.blockedReason || undefined}
            onClick={() => setView('aistudio')}>AI Studio{studio.canOpen ? '' : ' (thiếu quyền)'}</button>
        ) : null}
      </div>

      {view === 'aistudio' && !studio.canOpen ? (
          <section className="gt-card"><h3>AI Studio chưa mở được</h3><p className="muted small">{studio.blockedReason}</p></section>
        )
        : view === 'aistudio' ? <AiStudioScreen tenantId={tenantId} access={studio} />
        : view === 'creative' && canManage ? <CompanyPhotoLibrary tenantId={tenantId} canManage={canManage} />
        : view === 'canvas' && canManage ? <BannerCanvasStudio tenantId={tenantId} />
        : view === 'thietke' && canManage ? <BannerDesigner tenantId={tenantId} />
        : view === 'video' ? <VideoTab tenantId={tenantId} canManage={canManage} />
        : view === 'them' ? <ExtraTab canEdit={canManage || !!facts?.can_edit} value={facts?.extra ?? ''} onSaved={() => void reload()} />
        : <>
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
