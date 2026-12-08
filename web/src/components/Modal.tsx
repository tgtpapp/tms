// Cửa sổ nổi (popup): nền mờ, tiêu đề, nút đóng, nội dung cuộn được; Esc để đóng.
import { useEffect, useRef, type ReactNode } from 'react';
import { focusFirstField } from '../lib/editFocus';

export function Modal({ title, onClose, children, wide, xwide, solid }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; xwide?: boolean; solid?: boolean }) {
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
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={['modal', xwide ? 'wide xwide' : wide ? 'wide' : '', solid ? 'solid' : ''].filter(Boolean).join(' ')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="modal-x" aria-label="Đóng cửa sổ" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
