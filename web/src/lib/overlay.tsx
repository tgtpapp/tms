// Lớp phủ toàn màn hình (in vé, xem giấy tờ, xem ảnh…) phải gắn thẳng vào <body>.
// Nếu đặt trong thẻ / khung có kính mờ (backdrop-filter) hoặc chuyển động, trình duyệt tạo khung tham chiếu riêng
// cho position: fixed → lớp phủ chỉ phủ đúng phạm vi thẻ, bị chính lớp kính của thẻ che mờ và nút bên trong khó bấm.
// Dùng: {open && <Overlay><div className="lenh-overlay">…</div></Overlay>}
// Thứ tự lớp dùng chung dãy với popup (components/Modal.tsx): mở sau thì nằm trên, nên lớp phủ mở từ trong popup
// (in lý lịch, xem ảnh…) vẫn nằm trên popup đó dù không còn chung cây DOM.
import { cloneElement, isValidElement, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

let seq = 0;
const BASE = 9990;
const STEP = 10;
const layerOf = () => { seq += 1; return BASE + seq * STEP; };

export function Overlay({ children, ...style }: { children: ReactNode } & CSSProperties) {
  const [layer] = useState(layerOf);
  // Một phần tử duy nhất: đặt thẳng z-index lên nó (khung bọc display: contents không nhận z-index)
  const one = Array.isArray(children) ? (children.length === 1 ? children[0] : null) : children;
  if (isValidElement(one)) {
    const el = one as ReactElement<{ style?: CSSProperties }>;
    return createPortal(cloneElement(el, { style: { zIndex: layer, ...style, ...el.props.style } }), document.body);
  }
  return createPortal(<div style={{ display: 'contents' }}>{children}</div>, document.body);
}
