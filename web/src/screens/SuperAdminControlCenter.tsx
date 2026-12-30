/** Super Admin Control Center – workspace SaaS dành riêng cho quản trị nền tảng.
 *  Chỉ hiển thị sau khi admin.tsx xác minh is_platform_admin từ backend.
 *  Không import tenant shell hoặc thay đổi ngữ cảnh dữ liệu của nhà xe.
 */
import { useMemo, useState, type ComponentType } from 'react';
import { config } from '../config';
import { isDark, PRESETS, useUi } from '../lib/theme';
import { supabase } from '../lib/supabase';
import { AppIcon } from '../components/MenuIcon';
import { SuperAdminOverview } from './SuperAdminOverview';
import { SuperAdminTenants } from './SuperAdminTenants';
import { SuperAdminInfrastructure } from './SuperAdminInfrastructure';
import { SuperAdminMigration } from './SuperAdminMigration';
import { SuperAdminAiModels } from './SuperAdminAiModels';
import { SuperAdminAccounts } from './SuperAdminAccounts';
import { SuperAdminAudit } from './SuperAdminAudit';
import { SuperAdminSelfHealing } from './SuperAdminSelfHealing';
import { SuperAdminWallet } from './SuperAdminWallet';
import './SuperAdminControlCenter.css';

type Tab = 'overview' | 'tenants' | 'infrastructure' | 'ai_models' | 'migration' | 'accounts' | 'audit' | 'self_healing' | 'wallet';

const NAV_GROUPS: { label: string; items: { key: Tab; label: string; hint: string; icon: string }[] }[] = [
  {
    label: 'Tổng quan',
    items: [
      { key: 'overview', label: 'Tổng quan nền tảng', hint: 'Sức khỏe hệ thống và chỉ số vận hành', icon: 'chart-histogram' },
    ],
  },
  {
    label: 'Quản trị doanh nghiệp',
    items: [
      { key: 'tenants', label: 'Quản lý doanh nghiệp', hint: 'Tạo, kích hoạt và quản lý nhà xe', icon: 'building' },
      { key: 'accounts', label: 'Tài khoản Super Admin', hint: 'Quản lý tài khoản và quyền nền tảng', icon: 'users' },
      { key: 'audit', label: 'Nhật ký kiểm toán', hint: 'Theo dõi thao tác và lịch sử thay đổi', icon: 'clipboard-list' },
    ],
  },
  {
    label: 'Hạ tầng & dịch vụ',
    items: [
      { key: 'infrastructure', label: 'Quản lý hạ tầng', hint: 'Giao diện, máy chủ, cơ sở dữ liệu và lưu trữ', icon: 'computer' },
      { key: 'migration', label: 'Trung tâm di dời server', hint: 'Lập kế hoạch, kiểm tra và theo dõi di dời', icon: 'route' },
    ],
  },
  {
    label: 'Tài chính nền tảng',
    items: [
      { key: 'wallet', label: 'TMS Wallet & SMS', hint: 'Số dư nền tảng, nạp tiền và chi phí OTP SMS', icon: 'wallet' },
    ],
  },
  {
    label: 'AI & tự động hóa',
    items: [
      { key: 'ai_models', label: 'Nhà cung cấp & mô hình AI', hint: 'Danh mục mô hình và thứ tự dự phòng', icon: 'network' },
      { key: 'self_healing', label: 'AI Self-Healing', hint: 'Giám sát, sửa lỗi có kiểm soát và lịch chạy', icon: 'refresh' },
    ],
  },
];

const SCREEN: Record<Tab, ComponentType<{ onNavigate?: (tab: Tab) => void }>> = {
  overview: SuperAdminOverview,
  tenants: SuperAdminTenants,
  infrastructure: SuperAdminInfrastructure,
  ai_models: SuperAdminAiModels,
  migration: SuperAdminMigration,
  accounts: SuperAdminAccounts,
  audit: SuperAdminAudit,
  self_healing: SuperAdminSelfHealing,
  wallet: SuperAdminWallet,
};

export function SuperAdminControlCenter() {
  const [tab, setTab] = useState<Tab>('overview');
  const [search, setSearch] = useState('');
  const [ui, setUi] = useUi();

  const active = NAV_GROUPS.flatMap((group) => group.items).find((item) => item.key === tab) ?? NAV_GROUPS[0]!.items[0]!;
  const Screen = SCREEN[tab];
  const dark = isDark(ui);
  const visibleGroups = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('vi');
    if (!query) return NAV_GROUPS;
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => (item.label + ' ' + item.hint).toLocaleLowerCase('vi').includes(query)),
    })).filter((group) => group.items.length > 0);
  }, [search]);

  async function signOut() {
    await supabase.auth.signOut();
  }

  function choosePreset(presetId: string) {
    const preset = PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setUi({ ...ui, ...preset.v, preset: preset.id, mode: preset.v.mode ?? ui.mode });
  }

  return (
    <div className="super-admin saas-shell">
      <header className="sa-topbar">
        <a className="sa-brand" href="#" onClick={(event) => { event.preventDefault(); setTab('overview'); }}>
          <span className="sa-brand-mark">T</span>
          <span className="sa-brand-copy">
            <strong>TMS AI</strong>
            <small>PLATFORM CONTROL</small>
          </span>
        </a>
        <span className="sa-topbar-divider" />
        <div className="sa-topbar-context"><span className="sa-context-dot" />Không gian quản trị nền tảng</div>
        <div className="sa-topbar-actions">
          <span className="sa-env-pill">{config.appEnv || 'PLATFORM'}</span>
          <select
            className="sa-theme-select"
            aria-label="Mẫu giao diện"
            value={ui.preset}
            onChange={(event) => choosePreset(event.target.value)}
          >
            {PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select>
          <select
            className="sa-motion-select"
            aria-label="Hiệu ứng chuyển động"
            title="Hiệu ứng chuyển động · giảm hiệu ứng để tiết kiệm pin và hạn chế kích thích thị giác"
            value={ui.motion}
            onChange={(event) => setUi({ ...ui, motion: event.target.value as typeof ui.motion })}
          >
            <option value="system">Chuyển động: Theo thiết bị</option>
            <option value="full">Chuyển động: Đầy đủ</option>
            <option value="reduced">Chuyển động: Giảm</option>
            <option value="off">Chuyển động: Tắt</option>
          </select>
          <button
            type="button"
            className="sa-mode-toggle"
            aria-label={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            title={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            onClick={() => setUi({ ...ui, mode: dark ? 'light' : 'dark' })}
          >
            {dark ? '☀' : '☾'}
          </button>
          <span className="sa-admin-label">Super Admin</span>
          <button type="button" className="sa-signout" onClick={() => void signOut()}>Đăng xuất</button>
        </div>
      </header>

      <div className="sa-layout">
        <aside className="sa-sidebar" aria-label="Điều hướng Super Admin">
          <div className="sa-sidebar-heading">
            ĐIỀU HÀNH NỀN TẢNG
            <span className="sa-sidebar-status"><i /> HỆ THỐNG</span>
          </div>
          <label className="sa-nav-search">
            <AppIcon name="search" size={18} />
            <input
              type="search"
              aria-label="Tìm chức năng"
              placeholder="Tìm chức năng..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => setSearch('')}>×</button>}
          </label>
          <nav className="sa-nav">
            {visibleGroups.map((group) => (
              <div className="sa-nav-group" key={group.label}>
                <h2>{group.label}</h2>
                {group.items.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    className={`sa-nav-item ${tab === item.key ? 'is-active' : ''}`}
                    aria-current={tab === item.key ? 'page' : undefined}
                    aria-label={item.label}
                    title={item.hint}
                    onClick={() => setTab(item.key)}
                  >
                    <span className="sa-nav-icon" aria-hidden="true"><AppIcon name={item.icon} size={20} /></span>
                    <span className="sa-nav-label">{item.label}</span>
                    {tab === item.key && <span className="sa-nav-indicator" />}
                  </button>
                ))}
              </div>
            ))}
            {visibleGroups.length === 0 && <div className="sa-no-results">Không tìm thấy chức năng phù hợp.</div>}
          </nav>
          <div className="sa-sidebar-footer">
            <span className="sa-footer-mark">T</span>
            <span><strong>{config.appName || 'TMS AI'}</strong><small>Platform administration</small></span>
          </div>
        </aside>

        <main className="sa-main">
          <div className="sa-page-heading">
            <div>
              <div className="sa-breadcrumb">TMS AI <span>/</span> Super Admin <span>/</span> {active.label}</div>
              <h1>{active.label}</h1>
              <p>{active.hint}</p>
            </div>
            <div className="sa-page-meta"><span className="sa-live-dot" />Không gian nền tảng</div>
          </div>
          <div className="sa-content super-admin-content">
            <Screen onNavigate={(next) => setTab(next)} />
          </div>
          <footer className="sa-main-footer">
            <span>TMS AI · Hệ sinh thái điều hành bằng trí tuệ nhân tạo</span>
            <span>Quản trị nền tảng · Phân quyền phía máy chủ</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
