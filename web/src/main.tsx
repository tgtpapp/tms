import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LenhUpload } from './screens/LenhUpload';
import { UpdateAvailableNotice } from './components/UpdateAvailableNotice';
import { initTheme } from './lib/theme';
import { config } from './config';
import { initExperienceMode } from './lib/experience';
import { initPwa } from './lib/pwa';
import { initSafeActivity } from './lib/safeActivity';
import { watchServiceWorker } from './lib/silentUpdate';
import { setFavicon, splashBrand } from './lib/brand';
import { installErrorLog } from './lib/support';
import './lib/push';
import './iconPacks.css';
import './styles.css';
if (config.uiPremium) {
  document.documentElement.dataset.ui = 'premium';
  void import('./styles.premium.css');
}
initPwa();
initSafeActivity();
try { sessionStorage.removeItem('tms.tai_lai_ban_moi'); } catch { /* trình duyệt chặn lưu */ }
installErrorLog();
setFavicon(splashBrand()?.logo);
initTheme();
initExperienceMode();

const lenhToken = new URLSearchParams(window.location.search).get('l');
const root = document.getElementById('root');
if (!root) throw new Error('Không tìm thấy phần tử #root');

createRoot(root).render(
  <StrictMode>
    {lenhToken ? <LenhUpload token={lenhToken} /> : <App />}
    <UpdateAvailableNotice />
  </StrictMode>,
);

// Tải bản PWA mới ở nền. Không ép kích hoạt hoặc tự reload.
// Người dùng được thông báo khi worker xác nhận đã tải đủ; chỉ reload thủ công ở trạng thái an toàn.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
      watchServiceWorker(reg);
      const checkForUpdate = () => { if (navigator.onLine) void reg.update().catch(() => undefined); };
      window.setInterval(checkForUpdate, 10 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkForUpdate();
      });
    }).catch(() => undefined);
  }, { once: true });
}
