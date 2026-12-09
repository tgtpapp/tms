// Cửa sổ nổi (popup): nền đục, tiêu đề, nút đóng, nội dung cuộn được; Esc để đóng.
// Gắn thẳng vào <body> (portal): popup luôn nằm trên toàn màn hình, không bị thẻ chứa nhốt lại.
// Thẻ, khung có kính mờ (backdrop-filter) hoặc chuyển động sẽ tạo khung tham chiếu riêng cho
// position: fixed — popup đặt trong đó chỉ phủ đúng phạm vi thẻ và bị chính lớp kính đó che mờ.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { focusFirstField } from '../lib/editFocus';

let seq = 0;   // thứ tự mở popup trong phiên này

export function Modal({ title, onClose, children, wide, xwide, solid }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; xwide?: boolean; solid?: boolean }) {
  // Tăng dần để popup mở sau (hộp thoại con) luôn nằm trên popup mở trước, không phụ thuộc thứ tự DOM
  const [layer] = useState(() => { seq += 1; return seq; });
  const box = useRef<HTMLDivElement>(null);
  // Mở popup: focus ô chọn / nhập đầu tiên để thao tác nhanh (nút bấm không được focus)
  useEffect(() => {
    const id = window.requestAnimationFrame(() => focusFirstField(box.current));
    return () => window.cancelAnimationFrame(id);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = prev; };
  }, [onClose]);
  return createPortal(
    <div className="modal-back" style={{ zIndex: 9990 + layer }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} style={{ zIndex: 9995 + layer }} className={['modal', xwide ? 'wide xwide' : wide ? 'wide' : '', solid ? 'solid' : ''].filter(Boolean).join(' ')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="modal-x" aria-label="Đóng cửa sổ" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
