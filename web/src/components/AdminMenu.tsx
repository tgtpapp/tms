// Menu Admin: màn "Menu" của thanh tab dưới đáy (điện thoại). Mọi mục lấy từ danh sách đã lọc quyền của TenantShell,
// nên mục nào người dùng không có quyền thì không hiện. Tiêu đề là tên nhà xe của tài khoản đang đăng nhập.
import { useMemo } from 'react';
import { groupMenu, quickExcluded, quickItems, readUsage, roleBadge, type MenuItemIn } from '../lib/adminMenu';
import { Avatar } from './StaffAvatar';
import { NotifyBell } from './NotifyBell';
import { Chevron, MenuIcon } from './MenuIcon';

export function AdminMenu({ shown, current, userId, tenantName, fullName, avatarUrl, isAdmin, isDriver, canViewAll, fuelWait, onOpen, onScan }: {
  shown: MenuItemIn[];
  current: string;
  userId: string;
  tenantName: string;
  fullName: string;
  avatarUrl?: string;
  isAdmin: boolean;
  isDriver: boolean;
  canViewAll: boolean;
  fuelWait: number;
  onOpen: (key: string) => void;
  onScan: () => void;
}) {
  // Lối tắt "Thường dùng" không lặp lại các mục đã có trên thanh tab dưới đáy (trước đây trùng cả 4 mục).
  const shownKeys = useMemo(() => new Set(shown.map((i) => i.key)), [shown]);
  const quick = useMemo(
    () => quickItems(shown, readUsage(userId), quickExcluded(shownKeys)),
    [shown, shownKeys, userId],
  );
  const groups = useMemo(() => groupMenu(shown, quick), [shown, quick]);
  // Chỉ hiện nút quét QR khi người dùng thật sự có mục để mở (tránh trang Menu trống trơ một nút).
  const canScan = shown.length > 0;
  const role = roleBadge({ isAdmin, canViewAll, isDriver });

  return (
    <div className="adm">
      <header className="adm-head">
        <h2>{tenantName || 'Menu Admin'}</h2>
        <NotifyBell />
      </header>

      <section className="adm-acc" aria-label="Tài khoản đang đăng nhập">
        <Avatar name={fullName || '?'} url={avatarUrl} size={52} />
        <div className="adm-acc-txt">
          <b>{fullName}</b>
          <span className="adm-role">{role}</span>
        </div>
      </section>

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

    </div>
  );
}
