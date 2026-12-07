// Tab Tài khoản → Tùy chỉnh icon: chọn bộ icon của tài khoản đang đăng nhập; đổi là thấy ngay trên toàn giao diện.
import { useState } from 'react';
import { GROUP_COLORS, ICON_PACKS, ICON_PACK_DEF, getIconPack, glassyVars, resetIconPack, setIconPack, type IconPackId } from '../lib/iconPack';

/** 6 biểu tượng mẫu (một hàng); bộ Đa sắc tô theo nhóm chức năng của chính mục đó */
const SAMPLE: { icon: string; group: string }[] = [
  { icon: 'ticket', group: 'Bán vé & điều hành' },
  { icon: 'calendar', group: 'Bán vé & điều hành' },
  { icon: 'route', group: 'Danh mục' },
  { icon: 'bus', group: 'Danh mục' },
  { icon: 'folder', group: 'Quản trị' },
  { icon: 'settings', group: 'Quản trị' },
];

export function IconPackSettings({ userId }: { userId: string | null }) {
  const [cur, setCur] = useState<IconPackId>(() => getIconPack(userId));
  if (!userId) return <section className="card form"><p className="muted">Tài khoản chưa xác định nên chưa lưu được bộ icon.</p></section>;
  const pick = (id: IconPackId) => { setIconPack(userId, id); setCur(id); };
  const reset = () => { resetIconPack(userId); setCur(ICON_PACK_DEF); };
  return (
    <section className="card form ip-wrap">
      <div className="item-head">
        <div><h2>Tùy chỉnh icon</h2><p className="muted small">Chọn bộ icon cho tài khoản của bạn. Áp dụng ngay cho menu bên trái, thanh công cụ, cây thư mục và các nút thao tác.</p></div>
        <button type="button" className="btn small" onClick={reset}>Khôi phục mặc định</button>
      </div>
      <div className="ip-grid" role="radiogroup" aria-label="Bộ icon">
        {ICON_PACKS.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={cur === p.id} className={cur === p.id ? 'ip-card on' : 'ip-card'} onClick={() => pick(p.id)}>
            <span className="ip-prev" data-ip-prev={p.id}>
              {SAMPLE.map((m) => (
                <i key={m.icon} className={`fi fi-rr-${m.icon}`} aria-hidden="true" style={p.id === 'colored' ? { ['--ic' as string]: GROUP_COLORS[m.group] } : p.id === 'glassy' ? glassyVars(m.group) : undefined} />
              ))}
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
