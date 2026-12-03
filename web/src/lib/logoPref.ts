// Tùy chọn "Chèn logo chìm vào văn bản": dùng chung cho mọi văn bản (hợp đồng, văn bản nội bộ, hợp đồng chuyến) trên máy này.
// Mặc định bật. Lưu trong trình duyệt (không đổi cơ sở dữ liệu); đổi ở đâu thì mọi nơi đang mở cập nhật theo.
import { useEffect, useState } from 'react';

const KEY = 'tms.logo_chim';
const EV = 'tms-logo-pref';

export function getLogoPref(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}
export function setLogoPref(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* bỏ qua: vẫn đổi trong phiên này */ }
  window.dispatchEvent(new Event(EV));
}
export function useLogoPref(): boolean {
  const [on, setOn] = useState(getLogoPref);
  useEffect(() => {
    const f = () => setOn(getLogoPref());
    window.addEventListener(EV, f);
    return () => window.removeEventListener(EV, f);
  }, []);
  return on;
}
