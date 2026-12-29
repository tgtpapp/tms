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
import './lib/push';
import '@flaticon/flaticon-uicons/css/regular/rounded.css';
import './design-tokens.css';
import './styles.css';
import './motion.css';
// Nạp cuối để màu pastel và glyph Uicons được áp dụng nhất quán, không dùng SVG tự vẽ.
import './iconPacks.css';
import 'lucide-react';
// Lớp hoàn thiện giao diện Premium Enterprise: chỉ CSS, nạp sau styles.css để tinh chỉnh màu – khoảng cách – bảng – biểu mẫu.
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
  </StrictMode>,
);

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
