import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LenhUpload } from './screens/LenhUpload';
import { initTheme } from './lib/theme';
import { config } from './config';
import { initExperienceMode } from './lib/experience';
import { initPwa } from './lib/pwa';
import { setFavicon, splashBrand } from './lib/brand';
import { installErrorLog } from './lib/support';
import { newVersionAvailable } from './lib/version';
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
try { sessionStorage.removeItem('tms.tai_lai_ban_moi'); } catch { /* trình duyệt chặn lưu */ }   // đã tải được tệp chính: lần sau gặp lỗi tải lại được tiếp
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

// Báo có bản mới: hiện thanh "Tải lại" (một lần mỗi phiên trang)
let updateShown = false;
const showUpdateBar = () => {
  if (updateShown) return;
  updateShown = true;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.innerHTML = 'Đã có bản cập nhật mới. <button type="button">Tải lại</button>';
  bar.querySelector('button')?.addEventListener('click', () => window.location.reload());
  document.body.appendChild(bar);
};

// So tệp chạy chính của trang đang mở với bản đang đăng (mỗi 2 phút và khi quay lại tab)
if (import.meta.env.PROD) {
  const check = async () => {
    if (updateShown || !(await newVersionAvailable())) return;
    showUpdateBar();
  };
  setInterval(() => void check(), 120000);
  // App cài trên điện thoại (nhất là iPhone) mở lại từ nền KHÔNG tải lại trang → vẫn chạy bản cũ dù đã có bản sửa.
  // Quay lại app sau ≥ 30 giây, có bản mới và không đang mở hộp nhập / gõ dở → tự tải lại bản mới.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    void (async () => {
      const busy = !!document.querySelector('.modal-back') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
      if (hiddenAt && Date.now() - hiddenAt >= 30000 && !busy && await newVersionAvailable()) { window.location.reload(); return; }
      void check();
    })();
  });
}

// Khung ứng dụng dùng được khi mất mạng (chỉ bản đăng thật). Sw.js đổi theo bản build → trình duyệt cài bản mới;
// khi bản mới cài xong mà trang đang có service worker cũ, báo "Tải lại" để tệp JS mới được nạp.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(); });
      });
      setInterval(() => void reg.update().catch(() => undefined), 120000);
    }).catch(() => undefined);
  });
}
