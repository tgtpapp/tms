/** Cổng Super Admin độc lập (https://tmsadmin.pages.dev).
 *
 * KHÔNG import App.tsx, tenant bootstrap, tenant login hay TenantShell.
 * Luồng: kiểm tra phiên → chưa đăng nhập => AdminLogin;
 *   đã đăng nhập => loadAccountContext() =>
 *     is_platform_admin = true => SuperAdminControlCenter;
 *     khác => từ chối truy cập Control Center.
 * Mọi RPC/Edge Function nhạy cảm vẫn tự kiểm tra is_platform_admin phía máy chủ;
 * giao diện chỉ hiển thị, không tin tưởng vai trò từ trình duyệt.
 */
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { config, missingConfig } from './config';
import { supabase, type AccountContext } from './lib/supabase';
import { clearCache } from './lib/offline';
import { ToastProvider } from './lib/toast';
import { AdminLogin } from './screens/AdminLogin';
import { initTheme } from './lib/theme';
import { initExperienceMode } from './lib/experience';
import { SuperAdminControlCenter } from './screens/SuperAdminControlCenter';
import './styles.css';
initTheme();
initExperienceMode(); // Classic/Premium: mặc định Premium, cho phép quay lại Classic trên thiết bị này.
if (config.uiPremium) {
  document.documentElement.dataset.ui = 'premium';
  void import('./styles.premium.css');
}

// Platform authorization must be fresh on every portal load; never accept an offline cached tenant context.
async function loadFreshAccountContext(): Promise<AccountContext> {
  const { data, error } = await supabase.rpc('my_account_context').single();
  if (error || !data) throw new Error(error?.message ?? 'Không xác minh được quyền nền tảng');
  return data as AccountContext;
}

type View =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'login' }
  | { kind: 'platform' }
  | { kind: 'no_access'; ctx: AccountContext | null };

export function AdminApp() {
  const [view, setViewRaw] = useState<View>({ kind: 'loading' });
  const seq = useRef(0);

  const resolve = useCallback(async () => {
    const mine = ++seq.current;
    const setView = (v: View) => { if (mine === seq.current) setViewRaw(v); };
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setView({ kind: 'login' });
        return;
      }
      const ctx = await loadFreshAccountContext();
      if (ctx.is_platform_admin) setView({ kind: 'platform' });
      else setView({ kind: 'no_access', ctx });
    } catch (e) {
      setView({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    if (missingConfig.length > 0) return;
    void resolve();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') clearCache();
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') window.setTimeout(() => void resolve(), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [resolve]);

  if (missingConfig.length > 0) {
    return (
      <div style={{ padding: 24, color: '#b3261e', fontFamily: 'system-ui, sans-serif' }}>
        <p>Thiếu cấu hình: {missingConfig.join(', ')}</p>
        <button onClick={() => void resolve()}>Thử lại</button>
      </div>
    );
  }
  if (view.kind === 'loading')
    return (
      <div style={{ padding: 24, color: '#666', fontFamily: 'system-ui, sans-serif' }}>
        Đang tải…
      </div>
    );
  if (view.kind === 'error')
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <p style={{ color: '#b3261e' }}>Không kết nối được máy chủ: {view.message}</p>
        <button onClick={() => void resolve()}>Thử lại</button>
      </div>
    );
  if (view.kind === 'login') return <AdminLogin onSignedIn={() => void resolve()} />;
  if (view.kind === 'platform') return <SuperAdminControlCenter />;
  // no_access
  {
    const ctx = view.ctx;
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif', color: '#666' }}>
        <p>Tài khoản này không được truy cập Trung tâm Kiểm soát Nền tảng.</p>
        {ctx ? <p>Mã nhà xe: {ctx.tenant_code ?? ''}</p> : null}
        <button onClick={() => void supabase.auth.signOut()}>Đăng xuất</button>
      </div>
    );
  }
}

// Service Worker riêng cho Super Admin. Không dùng worker/cache của ứng dụng tenant.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/admin-sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && navigator.onLine) {
            void registration.update().catch(() => undefined);
          }
        });
      })
      .catch((error) => console.warn('[super-admin-pwa] Không đăng ký được Service Worker:', error));
  }, { once: true });
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ToastProvider>
      <AdminApp />
    </ToastProvider>
  </StrictMode>,
);
