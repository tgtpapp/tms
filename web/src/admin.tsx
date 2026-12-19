import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { missingConfig } from './config';
import { supabase, type AccountContext } from './lib/supabase';
import { SuperAdminLogin } from './screens/SuperAdminLogin';
import { SuperAdminControlCenter } from './screens/SuperAdminControlCenter';
import { ToastProvider } from './lib/toast';
import './styles.css';

function AdminApp() {
  const [view, setView] = useState<'loading' | 'login' | 'ready' | 'error'>('loading');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const sequence = useRef(0);

  const resolve = useCallback(async () => {
    const current = ++sequence.current;
    const apply = (next: typeof view) => { if (current === sequence.current) setView(next); };
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!sessionData.session) { apply('login'); return; }
      // Quyền quản trị luôn lấy trực tiếp từ máy chủ; không dùng offline cache hay tenant bootstrap.
      const { data, error: rpcError } = await supabase.rpc('my_account_context').single();
      if (rpcError) throw rpcError;
      if ((data as AccountContext | null)?.is_platform_admin !== true) {
        setNotice('Tài khoản này không có quyền Super Admin.');
        await supabase.auth.signOut({ scope: 'local' });
        apply('login');
        return;
      }
      setNotice('');
      apply('ready');
    } catch (cause) {
      if (current === sequence.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
        apply('error');
      }
    }
  }, []);

  useEffect(() => {
    if (missingConfig.length) return;
    void resolve();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') window.setTimeout(() => void resolve(), 0);
      if (event === 'SIGNED_OUT') setView('login');
    });
    return () => data.subscription.unsubscribe();
  }, [resolve]);

  if (missingConfig.length) return <main className="centered"><h1>Quản trị hệ thống</h1><p className="error-text">Thiếu cấu hình: {missingConfig.join(', ')}</p></main>;
  if (view === 'loading') return <main className="centered"><h1>Quản trị hệ thống</h1><p className="muted">Đang xác thực quyền quản trị…</p></main>;
  if (view === 'error') return <main className="centered"><h1>Quản trị hệ thống</h1><p className="error-text">Không xác thực được quyền quản trị: {error}</p><button className="btn" onClick={() => void resolve()}>Thử lại</button></main>;
  if (view === 'login') return <SuperAdminLogin notice={notice} />;
  return <SuperAdminControlCenter />;
}

const root = document.getElementById('root');
if (!root) throw new Error('Không tìm thấy vùng hiển thị của cổng quản trị');
createRoot(root).render(<StrictMode><ToastProvider><AdminApp /></ToastProvider></StrictMode>);
