// Menu Admin: màn "Menu" của thanh tab dưới đáy (điện thoại). Mọi mục lấy từ danh sách đã lọc quyền của TenantShell,
// nên mục nào người dùng không có quyền thì không hiện. Phạm vi văn phòng đọc từ bảng chi nhánh, không ghi cứng.
import { useEffect, useMemo, useState } from 'react';
import { groupMenu, roleBadge, scopeLine, type MenuItemIn } from '../lib/adminMenu';
import { supabase } from '../lib/supabase';
import { Avatar } from './StaffAvatar';
import { NotifyBell } from './NotifyBell';
import { Chevron, MenuIcon } from './MenuIcon';

declare const __APP_BUILD__: string;

export function AdminMenu({ shown, current, fullName, avatarUrl, isAdmin, isDriver, canViewAll, fuelWait, onOpen, onScan }: {
  shown: MenuItemIn[];
  current: string;
  fullName: string;
  avatarUrl?: string;
  isAdmin: boolean;
  isDriver: boolean;
  canViewAll: boolean;
  fuelWait: number;
  onOpen: (key: string) => void;
  onScan: () => void;
}) {
  const [offices, setOffices] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void supabase.from('branches').select('name').eq('is_active', true).order('name').then(({ data, error }) => {
      if (live && !error && data) setOffices((data as { name: string }[]).map((r) => r.name));
    });
    return () => { live = false; };
  }, []);
  const groups = useMemo(() => groupMenu(shown), [shown]);
  const scope = scopeLine(offices);
  const role = roleBadge({ isAdmin, canViewAll, isDriver });

  return (
    <div className="adm">
      <header className="adm-head">
        <h2>Menu Admin</h2>
        <NotifyBell />
      </header>

      <section className="adm-acc" aria-label="Tài khoản đang đăng nhập">
        <Avatar name={fullName || '?'} url={avatarUrl} size={52} />
        <div className="adm-acc-txt">
          <b>{fullName}</b>
          <span className="adm-role">{role}</span>
          {scope && <small className="adm-scope">{scope}</small>}
        </div>
      </section>

      <button type="button" className="adm-row adm-qr" onClick={onScan}>
        <MenuIcon name="qrcode" />
        <span className="adm-lbl">Quét QR</span>
        <Chevron />
      </button>

      {groups.map((g) => (
        <section key={g.title} className="adm-grp" aria-label={g.title}>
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

      <p className="adm-ver">Phiên bản {__APP_BUILD__}</p>
    </div>
  );
}
