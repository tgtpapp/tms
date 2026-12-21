// Menu Admin: màn "Menu" của thanh tab dưới đáy (điện thoại). Mọi mục lấy từ danh sách đã lọc quyền của TenantShell,
// nên mục nào người dùng không có quyền thì không hiện. Tiêu đề là tên nhà xe của tài khoản đang đăng nhập.
import { useMemo, useState } from 'react';
import { groupMenu, quickExcluded, quickItems, readUsage, roleBadge, type MenuItemIn } from '../lib/adminMenu';
import { Avatar } from './StaffAvatar';
import { NotifyBell } from './NotifyBell';
import { Chevron, MenuIcon } from './MenuIcon';

export function AdminMenu({ shown, current, userId, tenantName, fullName, avatarUrl, assignedVehiclePlate, isAdmin, isDriver, canViewAll, fuelWait, onOpen, onScan }: {
  shown: MenuItemIn[];
  current: string;
  userId: string;
  tenantName: string;
  fullName: string;
  avatarUrl?: string;
  assignedVehiclePlate?: string | null;
  isAdmin: boolean;
  isDriver: boolean;
  canViewAll: boolean;
  fuelWait: number;
  onOpen: (key: string) => void;
  onScan: () => void;
}) {
  // Lối tắt "Thường dùng" không lặp lại các mục đã có trên thanh tab dưới đáy (trước đây trùng cả 4 mục).
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => search.trim() ? shown.filter((i) => `${i.label} ${i.key}`.toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi'))) : shown, [shown, search]);
  const shownKeys = useMemo(() => new Set(filtered.map((i) => i.key)), [filtered]);
  const quick = useMemo(
    () => quickItems(filtered, readUsage(userId), quickExcluded(shownKeys)),
    [filtered, shownKeys, userId],
  );
  const groups = useMemo(() => groupMenu(filtered, quick), [filtered, quick]);
  // Chỉ hiện nút quét QR khi người dùng thật sự có mục để mở (tránh trang Menu trống trơ một nút).
  const canScan = shown.length > 0;
  const role = roleBadge({ isAdmin, canViewAll, isDriver });

  return (
    <div className="adm">
      <header className="adm-head">
        <h2>{tenantName || 'Menu Admin'}</h2>
        {assignedVehiclePlate && <div className="adm-assigned-vehicle" aria-label={`Xe được phân công ${assignedVehiclePlate}`}><span aria-hidden="true">🚍</span><b>{assignedVehiclePlate}</b></div>}
        <NotifyBell />
      </header>

      <section className="adm-acc" aria-label="Tài khoản đang đăng nhập">
        <Avatar name={fullName || '?'} url={avatarUrl} size={52} />
        <div className="adm-acc-txt">
          <b>{fullName}</b>
          <span className="adm-role">{role}</span>
        </div>
      </section>

      <div className="adm-mobile-tools" aria-label="Tìm kiếm và truy cập nhanh">
        <label className="adm-search"><span aria-hidden="true">⌕</span><input aria-label="Tìm chức năng" placeholder="Tìm chức năng, chuyến xe..." value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        {canScan && <button type="button" className="adm-scan" onClick={onScan}><MenuIcon name="qrcode"/><span>Quét QR</span></button>}
      </div>

      <div className="adm-ai-hint"><span aria-hidden="true">✦</span><b>Gợi ý nhanh từ AI</b><small>Chọn tiện ích để tiếp tục công việc hôm nay</small></div>
      <nav className="adm-shortcuts" aria-label="Truy cập nhanh">
        {quick.slice(0, 3).map((item) => <button key={item.key} type="button" onClick={() => onOpen(item.key)}>{item.label}</button>)}
      </nav>

      {canScan && (
        <button type="button" className="adm-row adm-qr" onClick={onScan}>
          <MenuIcon name="qrcode" />
          <span className="adm-lbl">Quét QR</span>
          <Chevron />
        </button>
      )}

      {groups.map((g) => (
        // Nhóm "Thường dùng" có lớp riêng: trên tablet / máy tính thành dải lối tắt ngang,
        // tránh thẻ chỉ 1–2 mục nằm cạnh thẻ 6–7 mục tạo khoảng trống lớn.
        <section key={g.title} className={g.title === 'Thường dùng' ? 'adm-grp adm-quick' : 'adm-grp'} aria-label={g.title}>
          <div className="adm-grp-t">{g.title}</div>
          {g.items.map((it) => (
            <button key={it.key} type="button" className={it.key === current ? 'adm-row on' : 'adm-row'}
                    aria-current={it.key === current ? 'page' : undefined} onClick={() => onOpen(it.key)}>
              <MenuIcon name={it.icon} />
              <span className="adm-lbl">{it.label}</span>
              {it.key === 'fuel' && fuelWait > 0 && <b className="nav-badge" aria-label={`${fuelWait} phiếu đổ dầu chờ duyệt`}>{fuelWait}</b>}
              <Chevron />
            </button>
          ))}
        </section>
      ))}
      {filtered.length === 0 && <p className="adm-empty">Không tìm thấy chức năng phù hợp.</p>}

    </div>
  );
}
