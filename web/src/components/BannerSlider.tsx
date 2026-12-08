// Băng ảnh giới thiệu ở đầu màn Giới thiệu nhà xe. Kho 14 ảnh (xem lib/bannerPick).
// Mỗi ngày: danh sách ảnh lấy từ banner_daily; nếu chưa có thì tính bằng pickDaily và lưu (người có settings.edit).
// Số ảnh/ngày (3–10) lưu ở banner_settings; đổi thì áp dụng từ ngày kế tiếp.
// Tự chuyển ~4,5 giây; tạm dừng khi người dùng tương tác; vuốt trên điện thoại; chấm và nút trái/phải.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bannerSrc, clampPerDay, pickDaily, BANNER_PER_DAY } from '../lib/bannerPick';
import { errMsg, supabase } from '../lib/supabase';

const INTERVAL_MS = 4500;
const RESUME_MS = 6000;
const todayVN = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

export function BannerSlider({ tenantId, canManage, name }: { tenantId: string; canManage: boolean; name: string }) {
  const day = useMemo(todayVN, []);
  const [perDay, setPerDay] = useState(BANNER_PER_DAY);
  const [slides, setSlides] = useState<number[]>(() => pickDaily(day, BANNER_PER_DAY));
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [msg, setMsg] = useState('');
  const resumeTimer = useRef<number | undefined>(undefined);
  const touchX = useRef<number | null>(null);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // Đọc cấu hình và danh sách của hôm nay
  useEffect(() => {
    if (!tenantId) return;
    let alive = true;
    (async () => {
      const st = await supabase.from('banner_settings').select('per_day').eq('tenant_id', tenantId).maybeSingle();
      const n = clampPerDay(st.data?.per_day ?? BANNER_PER_DAY);
      if (!alive) return;
      setPerDay(n);
      const dl = await supabase.from('banner_daily').select('slots').eq('tenant_id', tenantId).eq('day', day).maybeSingle();
      if (!alive) return;
      if (dl.data?.slots?.length) { setSlides(dl.data.slots as number[]); return; }
      const picked = pickDaily(day, n);
      setSlides(picked);
      if (canManage) {
        await supabase.from('banner_daily').upsert(
          { tenant_id: tenantId, day, slots: picked }, { onConflict: 'tenant_id,day', ignoreDuplicates: true });
      }
    })();
    return () => { alive = false; };
  }, [tenantId, day, canManage]);

  const hold = useCallback(() => {
    setPaused(true);
    window.clearTimeout(resumeTimer.current);
    resumeTimer.current = window.setTimeout(() => setPaused(false), RESUME_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(resumeTimer.current), []);

  const go = useCallback((i: number) => setAt(((i % slides.length) + slides.length) % slides.length), [slides.length]);

  useEffect(() => {
    if (paused || reduce || slides.length < 2) return;
    const id = window.setInterval(() => setAt((i) => (i + 1) % slides.length), INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [paused, reduce, slides.length]);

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
          {slides.map((n, i) => (
            <div className="bn-slide" key={`${n}-${i}`} aria-hidden={i !== at} role="group" aria-roledescription="ảnh" aria-label={`${i + 1} / ${slides.length}`}>
              <img src={bannerSrc(n)} alt={`${name} — ảnh ${i + 1}`} width={1200} height={750}
                   loading={i === 0 ? 'eager' : 'lazy'} decoding="async" draggable={false} />
            </div>
          ))}
        </div>
        {slides.length > 1 && (
          <>
            <button type="button" className="bn-nav bn-prev" aria-label="Ảnh trước" onClick={() => { hold(); go(at - 1); }}>‹</button>
            <button type="button" className="bn-nav bn-next" aria-label="Ảnh sau" onClick={() => { hold(); go(at + 1); }}>›</button>
          </>
        )}
      </div>
      {slides.length > 1 && (
        <div className="bn-dots" role="group" aria-label="Chọn ảnh">
          {slides.map((n, i) => (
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
          {msg && <span className="bn-msg" role="status">{msg}</span>}
        </div>
      )}
    </section>
  );
}
