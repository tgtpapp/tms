// Lớp phủ toàn màn hình (in vé, xem giấy tờ, xem ảnh…) phải gắn thẳng vào <body>.
// Nếu đặt trong thẻ / khung có kính mờ (backdrop-filter) hoặc chuyển động, trình duyệt tạo khung tham chiếu riêng
// cho position: fixed → lớp phủ chỉ phủ đúng phạm vi thẻ, bị chính lớp kính của thẻ che mờ và nút bên trong khó bấm.
// Dùng: {open && <Overlay><div className="lenh-overlay">…</div></Overlay>}
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

export function Overlay({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}
