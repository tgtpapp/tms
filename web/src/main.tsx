import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LenhUpload } from './screens/LenhUpload';
import { initTheme } from './lib/theme';
import { config } from './config';
import { initExperienceMode } from './lib/experience';
import { initPwa } from './lib/pwa';
import { initSafeActivity } from './lib/safeActivity';
import { watchServiceWorker } from './lib/silentUpdate';
import { setFavicon, splashBrand } from './lib/brand';
import { installErrorLog } from './lib/support';
import './lib/push';   // gửi thông báo đẩy đang chờ sau mỗi thao tác bán vé, xếp chuyến…
// Biểu tượng Flaticon (Uicons) dạng SVG cho 4 bộ (Tài khoản → Tùy chỉnh icon); sinh bởi scripts/gen-icon-svgs.py
import './iconPacks.css';
import './styles.css';
// Lớp hoàn thiện giao diện Premium Enterprise: chỉ CSS, nạp sau styles.css để tinh chỉnh màu – khoảng cách – bảng – biểu mẫu.
// Tắt nhanh bằng VITE_UI_PREMIUM=0 (không đổi cấu trúc DOM, không đổi nghiệp vụ).
if (config.uiPremium) {
  document.documentElement.dataset.ui = 'premium';
  void import('./styles.premium.css');
}
initPwa();
initSafeActivity();
try {
  const build = document.querySelector('meta[name="tms-build"]')?.getAttribute('content');
  const reloaded = sessionStorage.getItem('tms.tai_lai_ban_moi');
  // Chỉ xóa cờ khi đã thực sự nạp được bản build mới; tránh xóa ngay trên cùng bản lỗi gây vòng lặp tải lại về màn mặc định.
  if (build && reloaded && reloaded !== build) sessionStorage.removeItem('tms.tai_lai_ban_moi');
} catch { /* trình duyệt chặn lưu */ }
installErrorLog();   // nhớ các lỗi gần nhất trên máy để gửi kèm khi báo sự cố

setFavicon(splashBrand()?.logo);   // logo nhà xe đăng nhập lần trước trên máy này hiện ngay trên thanh địa chỉ
initTheme();   // áp giao diện đã chọn trước khi vẽ (không nháy màu)
initExperienceMode();   // Classic/Premium: lựa chọn riêng của thiết bị, Classic là mặc định

// Quét mã QR trên lệnh vận chuyển (Zalo / camera): trang lưu lệnh đã đóng dấu, không cần đăng nhập
const lenhToken = new URLSearchParams(window.location.search).get('l');
const root = document.getElementById('root');
if (!root) throw new Error('Không tìm thấy phần tử #root');

createRoot(root).render(
  <StrictMode>
    {lenhToken ? <LenhUpload token={lenhToken} /> : <App />}
  </StrictMode>,
);

// Cập nhật PWA âm thầm: trình duyệt tải Service Worker mới ở nền.
// Worker mới ở trạng thái waiting cho đến khi tất cả tab/phiên bản cũ đóng tự nhiên.
// Không tự reload, không hiện thanh yêu cầu tải lại và không giành quyền điều khiển tab đang làm việc.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
      watchServiceWorker(reg);
      // Chỉ kiểm tra bản mới; không ép kích hoạt. Việc kích hoạt tuân theo vòng đời an toàn của Service Worker.
      const checkForUpdate = () => { if (navigator.onLine) void reg.update().catch(() => undefined); };
      window.setInterval(checkForUpdate, 10 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkForUpdate();
      });
    }).catch(() => undefined);
  }, { once: true });
}
