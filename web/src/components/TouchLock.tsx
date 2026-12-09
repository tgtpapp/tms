// Khóa chống chạm (dùng ở Giải trí / Phát trên xe): lớp phủ trong suốt toàn màn hình chặn chạm, cuộn và kéo làm mới;
// thanh trượt nằm sát đáy màn hình cho dễ vuốt bằng ngón tay cái.
// Mở khóa: vuốt núm qua phải đủ 75% thanh trượt rồi thả tay. Chưa đủ thì núm trở về vị trí đầu và hiện nhắc nhẹ.
import { useEffect, useRef, useState, type PointerEvent as PE } from 'react';

/** Tỉ lệ tối thiểu của thanh trượt để mở khóa */
const NGUONG = 0.75;
/** Khoảng đệm giữa núm và mép thanh (px) */
const PAD = 4;

export function TouchLock({ onUnlock }: { onUnlock: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x0: number; max: number } | null>(null);
  const xRef = useRef(0);
  const [x, setX] = useState(0);
  const [moving, setMoving] = useState(false);
  const [nhac, setNhac] = useState(false);

  // Khi đang khóa: ẩn mọi thanh / nút điều hướng (xem CSS body.tl-on) để không còn nút nào lộ ra dưới lớp khóa.
  // Phải ẩn bằng display, không chỉ visibility: máy tính / tablet màn rộng vẫn hiện thanh bên và thanh trên,
  // nếu chỉ ẩn bằng visibility thì chúng vẫn chiếm chỗ, thanh vuốt bị đẩy lên cao.
  useEffect(() => {
    document.body.classList.add('tl-on');
    return () => document.body.classList.remove('tl-on');
  }, []);

  // Khi đang khóa: không cuộn trang nền, không kéo làm mới trình duyệt (trả lại khi mở khóa)
  useEffect(() => {
    const body = document.body;
    const html = document.documentElement;
    const oBody = body.style.overflow;
    const oHtml = html.style.overscrollBehavior;
    body.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    return () => { body.style.overflow = oBody; html.style.overscrollBehavior = oHtml; };
  }, []);

  // Chặn cuộn bằng cảm ứng và con lăn chuột trên lớp phủ (listener không bị động để gọi được preventDefault)
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const stop = (e: Event) => { if (e.cancelable) e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    el.addEventListener('wheel', stop, { passive: false });
    return () => { el.removeEventListener('touchmove', stop); el.removeEventListener('wheel', stop); };
  }, []);

  const setPos = (v: number) => { xRef.current = v; setX(v); };

  function down(e: PE<HTMLDivElement>) {
    const th = thumb.current;
    const tr = track.current;
    if (!th || !tr) return;
    th.setPointerCapture(e.pointerId);
    drag.current = { x0: e.clientX - xRef.current, max: Math.max(0, tr.clientWidth - th.offsetWidth - 2 * PAD) };
    setMoving(true);
    setNhac(false);
  }
  function move(e: PE<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    // Chỉ kéo sang phải; vuốt ngược thì núm dừng ở vị trí đầu
    setPos(Math.min(d.max, Math.max(0, e.clientX - d.x0)));
  }
  function up() {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setMoving(false);
    if (d.max > 0 && xRef.current >= NGUONG * d.max) { onUnlock(); return; }
    setPos(0);
    setNhac(true);
  }
  function cancel() {
    drag.current = null;
    setMoving(false);
    setPos(0);
    setNhac(true);
  }

  return (
    <div ref={root} className="touch-lock" role="dialog" aria-modal="true" aria-label="Khóa chống chạm">
      <div className="tl-bottom">
        <div ref={track} className="tl-track">
          <span className="tl-label">Vuốt qua phải để mở khóa &gt;&gt;&gt;</span>
          <div
            ref={thumb}
            className={`tl-thumb${moving ? ' on' : ''}`}
            role="presentation"
            aria-label="Núm mở khóa"
            style={{ transform: `translateX(${x}px)` }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={cancel}
          >»</div>
        </div>
        <p className={`tl-nhac${nhac ? ' on' : ''}`} aria-live="polite">Vuốt núm sang hết bên phải để mở khóa</p>
      </div>
    </div>
  );
}
