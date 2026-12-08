// Banner trình chiếu ở đầu trang Giới thiệu nhà xe: 5 ảnh/ngày chọn từ kho 14 ảnh (xem lib/bannerPick).
// Tự chuyển sau ~4,5 giây; tạm dừng khi người dùng chạm/vuốt/bấm; vuốt trái/phải trên điện thoại; chấm và nút trái/phải.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bannerSrc, pickDaily } from '../lib/bannerPick';

const INTERVAL_MS = 4500;
const RESUME_MS = 6000;

export function BannerSlider({ day, name }: { day: string; name: string }) {
  const slides = useMemo(() => pickDaily(day), [day]);
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const resumeTimer = useRef<number | undefined>(undefined);
  const touchX = useRef<number | null>(null);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const go = useCallback((i: number) => setAt(((i % slides.length) + slides.length) % slides.length), [slides.length]);

  // Người dùng tương tác: dừng tự chuyển, tiếp tục sau một lúc
  const hold = useCallback(() => {
    setPaused(true);
    window.clearTimeout(resumeTimer.current);
    resumeTimer.current = window.setTimeout(() => setPaused(false), RESUME_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(resumeTimer.current), []);

  useEffect(() => {
    if (paused || reduce || slides.length < 2) return;
    const id = window.setInterval(() => setAt((i) => (i + 1) % slides.length), INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [paused, reduce, slides.length]);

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
            <div className="bn-slide" key={n} aria-hidden={i !== at} role="group" aria-roledescription="ảnh" aria-label={`${i + 1} / ${slides.length}`}>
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
            <button key={n} type="button" className={i === at ? 'on' : ''} aria-label={`Ảnh ${i + 1}`}
                    aria-current={i === at ? 'true' : undefined} onClick={() => { hold(); go(i); }} />
          ))}
        </div>
      )}
    </section>
  );
}
