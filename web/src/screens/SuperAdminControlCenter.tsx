/** Super Admin Control Center – trung tâm quản trị cấp nền tảng.
 *  Tách biệt hoàn toàn khỏi giao diện nghiệp vụ của từng nhà xe (tenant).
 *  Chỉ hiển thị khi `is_platform_admin` = true (xem App.tsx).
 */
import { useState } from 'react';
import { config } from '../config';
import { supabase } from '../lib/supabase';
import { SuperAdminOverview } from './SuperAdminOverview';
import { SuperAdminTenants } from './SuperAdminTenants';

type Tab = 'overview' | 'tenants' | 'infrastructure' | 'migration';

const TABS: Record<Tab, { label: string; hint: string }> = {
  overview: { label: 'Tổng quan nền tảng', hint: 'Số nhà xe, sức khỏe hệ thống, dịch vụ' },
  tenants: { label: 'Quản lý doanh nghiệp', hint: 'Tạo / kích hoạt / tạm ngưng nhà xe' },
  infrastructure: { label: 'Quản lý hạ tầng', hint: 'Frontend, backend, database, storage, auth, AI' },
  migration: { label: 'Trung tâm di dời server', hint: 'Chuyển nhà giữa các nhà cung cấp hạ tầng' },
};

export function SuperAdminControlCenter() {
  const [tab, setTab] = useState<Tab>('overview');

  async function signOut() {
    await supabase.auth.signOut();
  }

  return (
    <div className="super-admin page">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <b style={{ fontSize: '1.1rem' }}>{config.appName}</b>
          <span className="muted" style={{ fontSize: '0.85rem', marginLeft: 6 }}>› Super Admin</span>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn link" onClick={() => void signOut()}>Đăng xuất</button>
        </div>
      </header>
      <div className="super-admin-body">
        <nav className="super-admin-sidebar">
          <div className="super-admin-brand">{config.appName}</div>
          {Object.entries(TABS).map(([key, info]) => {
            const t = key as Tab;
            const active = tab === t;
            return (
              <button
                key={t}
                className={`super-admin-tab ${active ? 'on' : ''}`}
                onClick={() => setTab(t)}
                title={info.hint}
              >
                {info.label}
              </button>
            );
          })}
          <div className="super-admin-divider"></div>
          <div className="super-admin-caption">
            Cấp nền.platform · {config.appEnv}
          </div>
        </nav>
        <main className="super-admin-content">
          {tab === 'overview' && <SuperAdminOverview />}
          {tab === 'tenants' && <SuperAdminTenants />}
          {tab === 'infrastructure' && <SuperAdminInfrastructure />}
          {tab === 'migration' && <SuperAdminMigration />}
        </main>
      </div>
    </div>
  );
}

/* ===== Placeholder: Quản lý hạ tầng (Giai đoạn 2) ===== */
function SuperAdminInfrastructure() {
  return (
    <section className="card">
      <div className="item-head"><h2>Quản lý hạ tầng</h2></div>
      <p className="muted">Sắp ra mắt trong Giai đoạn 2. Frontend, backend, database, storage, authentication, Edge Functions, AI providers, backup, domain &amp; TLS, webhook. Thiết kế provider-independent qua lớp adapter.</p>
    </section>
  );
}

/* ===== Placeholder: Trung tâm di dời server (Giai đoạn 3) ===== */
function SuperAdminMigration() {
  return (
    <section className="card">
      <div className="item-head"><h2>Trung tâm di dời server</h2></div>
      <p className="muted">Sắp ra mắt trong Giai đoạn 3. Quy trình 8 bước: chọn nguồn/đích → kiểm tra tương thích → lập kế hoạch → backup &amp; dry run → di dời → kiểm thử → cutover → rollback. Phạm vi: frontend, backend, database, storage, auth, tenant được chọn, hoặc toàn nền tảng.</p>
    </section>
  );
}
