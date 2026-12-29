// Tab Tài khoản → Tùy chỉnh icon: chọn bộ icon của tài khoản đang đăng nhập; đổi là thấy ngay trên toàn giao diện.
import { useLayoutEffect, useState } from 'react';
import { ICON_PACKS, ICON_PACK_CHANGED_EVENT, ICON_PACK_DEF, getIconPack, resetIconPack, setIconPack, type IconPackChangeDetail, type IconPackId } from '../lib/iconPack';
import { MenuIcon } from './MenuIcon';

/** Biểu tượng mẫu SVG phẳng, cùng nguồn hiển thị với menu điều hướng. */
const SAMPLE = ['ticket', 'calendar-day', 'route', 'bus', 'folder', 'settings'];

export function IconPackSettings({ userId }: { userId: string | null }) {
  const [cur, setCur] = useState<IconPackId>(() => getIconPack(userId));
  useLayoutEffect(() => {
    setCur(getIconPack(userId));
    const onPackChange = (event: Event) => {
      const change = (event as CustomEvent<IconPackChangeDetail>).detail;
      if (change?.userId === userId) setCur(change.pack);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || (userId && event.key === `tms_icon_pack_${userId}`)) setCur(getIconPack(userId));
    };
    window.addEventListener(ICON_PACK_CHANGED_EVENT, onPackChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ICON_PACK_CHANGED_EVENT, onPackChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [userId]);
  if (!userId) return <section className="card form"><p className="muted">Tài khoản chưa xác định nên chưa lưu được bộ icon.</p></section>;
  const pick = (id: IconPackId) => { setIconPack(userId, id); setCur(id); };
  const reset = () => { resetIconPack(userId); setCur(ICON_PACK_DEF); };
  return (
    <section className="card form ip-wrap">
      <header className="ip-heading">
        <div className="ip-heading-row">
          <h2>Tùy chỉnh icon</h2>
          <button type="button" className="btn small" onClick={reset}>Khôi phục mặc định</button>
        </div>
        <p className="muted small">Bộ icon SVG nét phẳng, đồng nhất cho menu điều hướng; không dùng font icon, gradient hoặc bóng.</p>
      </header>
      <div className="ip-grid" role="radiogroup" aria-label="Bộ icon">
        {ICON_PACKS.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={cur === p.id} className={cur === p.id ? 'ip-card on' : 'ip-card'} onClick={() => pick(p.id)}>
            <span className="ip-prev" data-ip-prev={p.id}>
              {SAMPLE.map((name) => <MenuIcon key={name} name={name} />)}
            </span>
            <b>{p.name}{p.id === ICON_PACK_DEF ? ' (mặc định)' : ''}</b>
            <small>{p.desc}</small>
          </button>
        ))}
      </div>
      <p className="small muted">Lưu riêng cho tài khoản này trên máy đang dùng; tài khoản khác không bị ảnh hưởng.</p>
    </section>
  );
}
