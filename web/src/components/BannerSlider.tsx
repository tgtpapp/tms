// Băng ảnh giới thiệu ở đầu màn Giới thiệu nhà xe.
// Kho: 14 ảnh gốc (repo) + ảnh admin tải lên (bucket banner-kho, riêng tư, đọc bằng URL có chữ ký).
// Mỗi ngày: danh sách ảnh lấy từ banner_daily; thiếu hoặc không còn hợp lệ (ảnh đã tắt/gỡ) thì tính lại bằng pickDaily và lưu (người có settings.edit).
// Số ảnh/ngày (3–10) lưu ở banner_settings; đổi thì áp dụng từ ngày kế tiếp.
// Tự chuyển ~4,5 giây; tạm dừng khi người dùng tương tác; vuốt trên điện thoại; chấm và nút trái/phải.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { activeSlots, BANNER_PER_DAY, BUILTIN_SLOTS, bannerSrc, clampPerDay, pickDaily, type KhoRow } from '../lib/bannerPick';
import { errMsg, supabase } from '../lib/supabase';
import { BannerKhoPanel, KHO_BUCKET, type KhoDb } from './BannerKhoPanel';
import { BannerAiPanel } from './BannerAiPanel';

const INTERVAL_MS = 4500;
const RESUME_MS = 6000;
const todayVN = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

export function BannerSlider({ tenantId, canManage, name }: { tenantId: string; canManage: boolean; name: string }) {
  const [day, setDay] = useState(todayVN);
  const [perDay, setPerDay] = useState(BANNER_PER_DAY);
  const [kho, setKho] = useState<KhoDb[]>([]);
  const [slides, setSlides] = useState<number[]>(() => pickDaily(day, BANNER_PER_DAY));
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [msg, setMsg] = useState('');
  const [showKho, setShowKho] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const resumeTimer = useRef<number | undefined>(undefined);
  const touchX = useRef<number | null>(null);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // Cập nhật ngày Việt Nam khi qua nửa đêm, không giữ ngày cũ suốt phiên mở màn hình.
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = todayVN();
      setDay((current) => current === next ? current : next);
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Đọc kho, cấu hình và danh sách hôm nay; sửa danh sách nếu không còn hợp lệ
  const refresh = useCallback(async () => {
    if (!tenantId) return;
    const [st, kr, dl] = await Promise.all([
      supabase.from('banner_settings').select('per_day').eq('tenant_id', tenantId).maybeSingle(),
      supabase.from('banner_kho').select('slot, storage_path, is_active, removed').eq('tenant_id', tenantId),
      supabase.from('banner_daily').select('slots').eq('tenant_id', tenantId).eq('day', day).maybeSingle(),
    ]);
    const queryError = st.error ?? kr.error ?? dl.error;
    if (queryError) {
      setMsg(`Không tải được dữ liệu banner: ${errMsg(queryError)}`);
      return;
    }
    const n = clampPerDay(st.data?.per_day ?? BANNER_PER_DAY);
    const rows = (kr.data ?? []) as KhoDb[];
    setPerDay(n);
    setKho(rows);
    const upActive = rows.filter((r) => r.storage_path && !r.removed && r.is_active).map((r) => r.slot);
    const pool = activeSlots(rows as KhoRow[], upActive);
    const stored = (dl.data?.slots ?? null) as number[] | null;
    const minNeed = Math.min(3, pool.length);
    const valid = !!stored && stored.length >= minNeed && stored.length <= 10
      && stored.every((s) => pool.includes(s)) && new Set(stored).size === stored.length;
    let list: number[];
    if (valid) {
      list = stored!;
    } else {
      list = pickDaily(day, n, pool);
      if (canManage) {
        const up = await supabase.from('banner_daily').upsert(
          { tenant_id: tenantId, day, slots: list }, { onConflict: 'tenant_id,day' });
        if (up.error) setMsg(errMsg(up.error));
      }
    }
    setSlides(list);
    // Ảnh tải lên: lấy URL có chữ ký (hết hạn sau 1 giờ)
    const want = rows.filter((r) => r.storage_path && list.includes(r.slot));
    if (want.length) {
      const sg = await supabase.storage.from(KHO_BUCKET).createSignedUrls(want.map((r) => r.storage_path!), 3600);
      if (sg.error) {
        setMsg(`Không lấy được liên kết ảnh banner: ${errMsg(sg.error)}`);
        return;
      }
      const m: Record<number, string> = {};
      for (const x of sg.data ?? []) {
        const row = want.find((r) => r.storage_path === x.path);
        if (row && x.signedUrl) m[row.slot] = x.signedUrl;
      }
      setUrls(m);
    } else {
      setUrls({});
    }
  }, [tenantId, day, canManage]);

  useEffect(() => { void refresh(); }, [refresh]);

  // URL ảnh riêng tư hết hạn sau 1 giờ; làm mới trước khi hết hạn khi màn hình vẫn mở.
  useEffect(() => {
    const id = window.setInterval(() => { void refresh(); }, 50 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Chỉ hiện ảnh đã có nguồn (ảnh gốc luôn có; ảnh tải lên đợi URL)
  const shown = useMemo(() => slides.filter((s) => s <= BUILTIN_SLOTS.length || urls[s]), [slides, urls]);
  useEffect(() => { setAt((i) => (shown.length ? i % shown.length : 0)); }, [shown.length]);

  const hold = useCallback(() => {
    setPaused(true);
    window.clearTimeout(resumeTimer.current);
    resumeTimer.current = window.setTimeout(() => setPaused(false), RESUME_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(resumeTimer.current), []);

  const go = useCallback((i: number) => setAt(((i % shown.length) + shown.length) % shown.length), [shown.length]);

  useEffect(() => {
    if (paused || reduce || shown.length < 2) return;
    const id = window.setInterval(() => setAt((i) => (i + 1) % shown.length), INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [paused, reduce, shown.length]);

  async function savePerDay(n: number) {
    const v = clampPerDay(n);
    setMsg('');
    const r = await supabase.from('banner_settings').upsert({ tenant_id: tenantId, per_day: v }, { onConflict: 'tenant_id' });
    if (r.error) { setMsg(errMsg(r.error)); return; }
    setPerDay(v);
    setMsg(`Đã lưu: ${v} ảnh/ngày, áp dụng từ ngày mai.`);
  }

  return (
    <section className="bn" aria-roledescription="băng chiếu" aria-label={`Ảnh giới thiệu ${name}`}
             onPointerDown={hold} onFocus={hold}>
      <div className="bn-view"
           onTouchStart={(e) => { touchX.current = e.touches[0]?.clientX ?? null; hold(); }}
           onTouchEnd={(e) => {
             const x0 = touchX.current; touchX.current = null;
             const x1 = e.changedTouches[0]?.clientX;
             if (x0 == null || x1 == null) return;
             if (Math.abs(x1 - x0) > 40) go(at + (x1 < x0 ? 1 : -1));
           }}>
        <div className="bn-track" style={{ transform: `translateX(-${at * 100}%)` }}>
          {shown.map((n, i) => (
            <div className="bn-slide" key={`${n}-${i}`} aria-hidden={i !== at} role="group" aria-roledescription="ảnh" aria-label={`${i + 1} / ${shown.length}`}>
              <img src={n <= BUILTIN_SLOTS.length ? bannerSrc(n) : urls[n]} alt={`${name} — ảnh ${i + 1}`} width={1200} height={750}
                   loading={i === 0 ? 'eager' : 'lazy'} decoding="async" draggable={false} />
            </div>
          ))}
        </div>
        {shown.length > 1 && (
          <>
            <button type="button" className="bn-nav bn-prev" aria-label="Ảnh trước" onClick={() => { hold(); go(at - 1); }}>‹</button>
            <button type="button" className="bn-nav bn-next" aria-label="Ảnh sau" onClick={() => { hold(); go(at + 1); }}>›</button>
          </>
        )}
      </div>
      {shown.length > 1 && (
        <div className="bn-dots" role="group" aria-label="Chọn ảnh">
          {shown.map((n, i) => (
            <button key={`${n}-${i}`} type="button" className={i === at ? 'on' : ''} aria-label={`Ảnh ${i + 1}`}
                    aria-current={i === at ? 'true' : undefined} onClick={() => { hold(); go(i); }} />
          ))}
        </div>
      )}
      {canManage && (
        <div className="bn-admin">
          <label>Số ảnh mỗi ngày{' '}
            <select value={perDay} onChange={(e) => void savePerDay(Number(e.target.value))}>
              {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button type="button" className="btn small" onClick={() => setShowKho(true)}>Quản lý kho ảnh</button>
          <button type="button" className="btn small" onClick={() => setShowAi(true)}>Ảnh AI</button>
          {msg && <span className="bn-msg" role="status">{msg}</span>}
        </div>
      )}
      {showAi && canManage && (
        <BannerAiPanel tenantId={tenantId} onChanged={refresh} onClose={() => setShowAi(false)} />
      )}
      {showKho && canManage && (
        <BannerKhoPanel tenantId={tenantId} rows={kho} onChanged={refresh} onClose={() => setShowKho(false)} />
      )}
    </section>
  );
}
