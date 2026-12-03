// Tab Tài khoản → Tùy chỉnh icon: chọn bộ icon của tài khoản đang đăng nhập; đổi là thấy ngay trên toàn giao diện.
import { useState } from 'react';
import { ICON_PACKS, ICON_PACK_DEF, getIconPack, resetIconPack, setIconPack, type IconPackId } from '../lib/iconPack';

/** Vài biểu tượng mẫu để xem trước từng bộ (trong các mục menu) */
const SAMPLE = ['user', 'ticket', 'calendar', 'bus', 'settings', 'marker', 'folder', 'route'];
/** Màu của từng nhóm khi chọn "Đa sắc phân nhóm" (theo thứ tự mục xem trước) */
const SAMPLE_COLOR = ['#2563eb', '#0d9488', '#7c3aed', '#d97706', '#475569', '#e11d48', '#059669', '#0ea5e9'];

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
              {SAMPLE.map((n, i) => (
                <i key={n} className={`fi fi-rr-${n}`} aria-hidden="true" style={p.id === 'colored' ? { ['--ic' as string]: SAMPLE_COLOR[i] } : undefined} />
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
