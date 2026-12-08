// Cửa sổ nổi (popup): nền mờ, tiêu đề, nút đóng, nội dung cuộn được; Esc để đóng.
// Có `anchor` (phần tử vừa chạm): popup neo sát phần tử đó, không lớp mờ, chạm ra ngoài thì đóng.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

type Pos = { top: number; left: number; width: number; maxH: number };

export function Modal({ title, onClose, children, wide, xwide, solid, anchor }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; xwide?: boolean; solid?: boolean; anchor?: HTMLElement | null }) {
  const pop = !!anchor;
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    // Popup neo ô: không khóa cuộn trang (người dùng vẫn cuộn để thấy ô khác)
    const prev = document.body.style.overflow;
    if (!pop) document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = prev; };
  }, [onClose, pop]);

  // Chạm ra ngoài popup neo thì đóng (chạm lại chính ô đó không đóng, để ô vẫn xử lý bình thường)
  useEffect(() => {
    if (!pop) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (boxRef.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [pop, anchor, onClose]);

  // Đặt popup sát ô: ưu tiên phía dưới, thiếu chỗ thì lên trên; ngang theo mép ô, không tràn màn hình
  useLayoutEffect(() => {
    if (!pop) { setPos(null); return; }
    const place = () => {
      const box = boxRef.current;
      if (!anchor || !box || !anchor.isConnected) { setPos(null); return; }
      const r = anchor.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const M = 8;
      const reserve = window.matchMedia('(max-width: 719px)').matches ? 84 : 8;   // chừa thanh tab dưới trên điện thoại
      const width = Math.min(360, vw - 2 * M);
      const h = box.offsetHeight;
      const below = vh - reserve - r.bottom - M;
      const above = r.top - M;
      let top: number, avail: number;
      if (below >= above) { avail = below; top = r.bottom + M; }
      else { avail = above; top = r.top - M - Math.min(h, avail); }
      avail = Math.max(120, Math.min(avail, vh * 0.85));
      top = Math.max(M, Math.min(top, vh - reserve - Math.min(h, avail) - M));
      const left = Math.max(M, Math.min(r.left, vw - width - M));
      setPos({ top, left, width, maxH: avail });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const ro = typeof ResizeObserver !== 'undefined' && boxRef.current ? new ResizeObserver(place) : null;
    if (ro && boxRef.current) ro.observe(boxRef.current);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); ro?.disconnect(); };
  }, [pop, anchor, title]);

  const style = pop ? { visibility: pos ? 'visible' as const : 'hidden' as const, ...(pos ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxH } : {}) } : undefined;
  return (
    <div className={pop ? 'modal-back pop-anchor' : 'modal-back'} onMouseDown={pop ? undefined : (e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={boxRef} style={style} className={['modal', xwide ? 'wide xwide' : wide ? 'wide' : '', solid ? 'solid' : ''].filter(Boolean).join(' ')} role="dialog" aria-modal={pop ? undefined : true} aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="modal-x" aria-label="Đóng cửa sổ" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
