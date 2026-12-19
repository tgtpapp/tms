/** Super Admin Control Center – trung tâm quản trị cấp nền tảng.
 *  Tách biệt hoàn toàn khỏi giao diện nghiệp vụ của từng nhà xe (tenant).
 *  Chỉ hiển thị khi `is_platform_admin` = true (xem App.tsx).
 */
import { useState } from 'react';
import { config } from '../config';
import { supabase } from '../lib/supabase';
import { SuperAdminOverview } from './SuperAdminOverview';
import { SuperAdminTenants } from './SuperAdminTenants';
import { SuperAdminInfrastructure } from './SuperAdminInfrastructure';
import { SuperAdminMigration } from './SuperAdminMigration';
import { SuperAdminPhoneLink } from './SuperAdminPhoneLink';
import { SuperAdminAiCenter } from './SuperAdminAiCenter';

type Tab = 'overview' | 'tenants' | 'infrastructure' | 'migration' | 'ai';

const TABS: Record<Tab, { label: string; hint: string }> = {
  overview: { label: 'Tổng quan nền tảng', hint: 'Số nhà xe, tình trạng hệ thống và dịch vụ' },
  tenants: { label: 'Quản lý doanh nghiệp', hint: 'Tạo / kích hoạt / tạm ngưng nhà xe' },
  infrastructure: { label: 'Quản lý hạ tầng', hint: 'Giao diện, máy chủ ứng dụng, cơ sở dữ liệu, kho lưu trữ, xác thực và AI' },
  migration: { label: 'Trung tâm chuyển đổi máy chủ', hint: 'Chuyển đổi giữa các nhà cung cấp hạ tầng' },
  ai: { label: 'AI Command Center', hint: 'Model AI thực tế đang chạy, trạng thái fallback' },
};

export function SuperAdminControlCenter() {
  const [tab, setTab] = useState<Tab>('overview');
  const [phoneLink, setPhoneLink] = useState(false);

  async function signOut() {
    await supabase.auth.signOut();
  }

  return (
    <div className="super-admin page">
      <header className="topbar">
        <div className="super-admin-topbar-group">
          <b className="super-admin-brand-name">{config.appName}</b>
          <span className="muted super-admin-topbar-sub">› Quản trị hệ thống</span>
        </div>
        <div className="super-admin-topbar-group super-admin-topbar-right">
          <button className="btn" onClick={() => setPhoneLink(true)}>Liên kết số điện thoại</button>
          <button className="btn link" onClick={() => void signOut()}>Đăng xuất</button>
        </div>
      </header>
      {phoneLink && <SuperAdminPhoneLink onClose={() => setPhoneLink(false)} />}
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
            Quản trị cấp nền tảng · {config.appEnv}
          </div>
        </nav>
        <main className="super-admin-content">
          {tab === 'overview' && <SuperAdminOverview />}
          {tab === 'tenants' && <SuperAdminTenants />}
          {tab === 'infrastructure' && <SuperAdminInfrastructure />}
          {tab === 'migration' && <SuperAdminMigration />}
          {tab === 'ai' && <SuperAdminAiCenter />}
        </main>
      </div>
    </div>
  );
}
