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
import { SuperAdminAiModels } from './SuperAdminAiModels';
import { SuperAdminAccounts } from './SuperAdminAccounts';
import { SuperAdminAudit } from './SuperAdminAudit';
import { SuperAdminSelfHealing } from './SuperAdminSelfHealing';

type Tab = 'overview' | 'tenants' | 'infrastructure' | 'ai_models' | 'migration' | 'accounts' | 'audit' | 'self_healing';

const TABS: Record<Tab, { label: string; hint: string }> = {
  overview: { label: 'Tổng quan nền tảng', hint: 'Số nhà xe, sức khỏe hệ thống, dịch vụ' },
  tenants: { label: 'Quản lý doanh nghiệp', hint: 'Tạo / kích hoạt / tạm ngưng nhà xe' },
  infrastructure: { label: 'Quản lý hạ tầng', hint: 'Giao diện, máy chủ, cơ sở dữ liệu, lưu trữ, xác thực và AI' },
  ai_models: { label: 'Nhà cung cấp & mô hình AI', hint: 'Danh mục mô hình, năng lực, nguồn xác minh miễn phí và thứ tự dự phòng' },
  migration: { label: 'Trung tâm di dời server', hint: 'Chuyển nhà giữa các nhà cung cấp hạ tầng' },
  accounts: { label: 'Tài khoản Super Admin', hint: 'Quản lý quyền truy cập cấp nền tảng' },
  audit: { label: 'Nhật ký kiểm toán', hint: 'Theo dõi thao tác và lý do thay đổi' },
  self_healing: { label: 'AI Self-Healing', hint: 'Lịch bảo trì từng nhánh, bật/tắt và dừng khẩn cấp' },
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
                aria-label={info.label}
              >
                {info.label}
              </button>
            );
          })}
          <div className="super-admin-divider"></div>
          <div className="super-admin-caption">
            Cấp nền tảng · {config.appEnv}
          </div>
        </nav>
        <main className="super-admin-content">
          {tab === 'overview' && <SuperAdminOverview />}
          {tab === 'tenants' && <SuperAdminTenants />}
          {tab === 'infrastructure' && <SuperAdminInfrastructure />}
          {tab === 'ai_models' && <SuperAdminAiModels />}
          {tab === 'migration' && <SuperAdminMigration />}
          {tab === 'accounts' && <SuperAdminAccounts />}
          {tab === 'audit' && <SuperAdminAudit />}
          {tab === 'self_healing' && <SuperAdminSelfHealing />}
        </main>
      </div>
    </div>
  );
}

