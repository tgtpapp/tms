// Bottom-sheet chọn Tài xế / Biển số xe — component CHUNG cho mọi module (Điều hành, Bán vé,
// Lệnh vận chuyển, Nhiên liệu, Bảo dưỡng, An toàn giao thông, Nhập km…).
// Chuẩn UI: sheet bo góc trên (mobile ~70dvh), nền tối mờ, header tiêu đề + nút "Đóng",
// ô tìm kiếm không dấu (tìm theo tên / SĐT / biển số, gõ số đuôi vẫn ra), danh sách gọn —
// mỗi dòng CHỈ hiện tên tài xế hoặc biển số xe (KHÔNG badge/trạng thái), có dấu ✓ chọn hiện tại,
// cuộn mượt, chọn xong là đóng ngay. ESC / bấm nền tối để đóng. Desktop: thẻ nổi giữa màn hình.
// Nút mở có aria-label = nhãn trường (giữ nguyên ngữ cảnh form, getByLabel vẫn thấy ô).
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { nextLayer } from '../lib/layers';

export interface SheetItem {
  id: string;
  /** Tên tài xế HOẶC biển số xe — hiển thị duy nhất trên dòng */
  title: string;
  /** Chuỗi phụ chỉ để tìm (SĐT…) — không hiển thị */
  keywords?: string;
  /** Chặn bấm (trùng giờ / ngừng hoạt động) — guard giữ nguyên như cũ, không hiện chữ trạng thái */
  disabled?: boolean;
  /** Gợi ý khi rê chuột — không phải text hiển thị */
  hint?: string;
}

/** Bỏ dấu + bỏ ký tự đặc biệt để tìm "van tai"/"tai"/"004.05"/"00405" đều ra. */
const fold = (s: string) => s.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');

export function SelectSheet(props: {
  label: string;
  title: string;
  value: string;
  items: SheetItem[];
  onPick: (id: string) => void;
  placeholder?: string;
  searchLabel?: string;
  searchPlaceholder?: string;
  /** Dòng đầu "Chưa xếp" / "Không có" — null nếu không cho bỏ chọn */
  clearLabel?: string | null;
  disabled?: boolean;
}) {
  const { label, title, value, items, onPick, placeholder = 'Chưa xếp', searchLabel = 'Tìm nhanh', searchPlaceholder, clearLabel = 'Chưa xếp', disabled } = props;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [layer] = useState(nextLayer);
  const qRef = useRef<HTMLInputElement>(null);
  const sel = items.find((i) => i.id === value);
  const fq = fold(q);
  const list = fq ? items.filter((i) => fold(`${i.title} ${i.keywords ?? ''}`).includes(fq)) : items;

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const id = window.requestAnimationFrame(() => qRef.current?.focus());
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = prev; window.cancelAnimationFrame(id); };
  }, [open]);

  const pick = (id: string) => { onPick(id); setOpen(false); setQ(''); };

  return (
    <>
      <button type="button" className="sss-tr" aria-label={label} disabled={disabled}
        onClick={() => { setQ(''); setOpen(true); }}>
        <span className={`sss-val${sel ? '' : ' ph'}`}>{sel ? sel.title : placeholder}</span>
        <span className="sss-chev" aria-hidden="true">▾</span>
      </button>
      {open && createPortal(
        <div className="sss-back" style={{ zIndex: layer }} onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="sss-sheet" role="dialog" aria-modal="true" aria-label={title}>
            <div className="sss-hd">
              <b>{title}</b>
              <button type="button" className="btn small link" onClick={() => setOpen(false)}>Đóng</button>
            </div>
            <input ref={qRef} className="sss-q" type="search" aria-label={searchLabel} autoComplete="off"
              placeholder={searchPlaceholder ?? 'Tìm nhanh…'} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="sss-list" role="listbox" aria-label={title}>
              {clearLabel !== null && (
                <button type="button" role="option" aria-selected={!value} className={`sss-it${!value ? ' on' : ''}`}
                  onClick={() => pick('')}>{clearLabel}</button>
              )}
              {list.map((it) => (
                <button key={it.id} type="button" role="option" aria-selected={value === it.id} disabled={it.disabled}
                  title={it.hint} className={`sss-it${value === it.id ? ' on' : ''}`} onClick={() => pick(it.id)}>
                  <span className="sss-name">{it.title}</span>
                  {value === it.id && <span className="sss-check" aria-hidden="true">✓</span>}
                </button>
              ))}
              {list.length === 0 && <p className="sss-empty muted small">Không tìm thấy.</p>}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
