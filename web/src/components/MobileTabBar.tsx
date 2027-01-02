// Thanh tab cố định dưới đáy (chỉ hiện trên điện thoại, xem CSS .mtab-bar). Tab "Menu" mở màn Menu Admin.
import type { MenuItemIn } from '../lib/adminMenu';
import { MenuIcon } from './MenuIcon';

export function MobileTabBar({ items, active, onPick }: { items: MenuItemIn[]; active: string; onPick: (key: string) => void }) {
  return (
    <nav className="mtab-bar" aria-label="Điều hướng nhanh">
      {items.map((t) => (
        <button key={t.key} type="button" className={t.key === active ? 'mtab on' : 'mtab'}
                data-nav-label={t.label}
                aria-current={t.key === active ? 'page' : undefined} onClick={() => onPick(t.key)}>
          <MenuIcon name={t.icon} size={40} />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
