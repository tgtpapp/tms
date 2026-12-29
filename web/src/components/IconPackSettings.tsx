// Gallery 10 bộ icon theo đúng bảng tham chiếu; chỉ xem trước, không tự kích hoạt.
import { useLayoutEffect, useState, type CSSProperties } from 'react';
import { ICON_PACKS, ICON_PACK_CHANGED_EVENT, ICON_PACK_DEF, getIconPack, resetIconPack, type IconPackChangeDetail, type IconPackId } from '../lib/iconPack';

const GLYPHS = ['home', 'confirmation_number', 'directions_bus', 'bar_chart', 'settings'];
const EFFECTS: Record<string, CSSProperties> = {
  'ai-outline': { color: '#0756d9', WebkitTextFillColor: 'transparent', WebkitTextStroke: '1.8px #0756d9' },
  'ai-solid': { color: '#0649cf', fontWeight: 900 },
  'ai-3d-realistic': { color: '#19b9ff', WebkitTextStroke: '1px #07518f', textShadow: '0 2px 0 #07518f, 0 5px 5px #164b8c, 0 8px 12px #6abfff' },
  'ai-glassy-pastel': { color: '#54c7ef', WebkitTextStroke: '1px #b9e8ff', textShadow: '0 2px 5px #9d8cff, 0 0 12px #b9eaff' },
  'ai-chrome-3d': { color: '#dcecff', WebkitTextStroke: '1.2px #253b60', textShadow: '0 2px 0 #64748b, 0 4px 5px #0f172a, 0 0 8px #fff' },
  'ai-holographic': { color: '#4df7ff', WebkitTextStroke: '1px #a855f7', textShadow: '0 0 5px #00eaff, 0 0 12px #8b5cf6, 0 0 18px #00bfff' },
  'ai-liquid-glass': { color: '#75d9ff', WebkitTextStroke: '1px #1674d2', textShadow: '0 2px 2px #fff, 0 5px 10px #5aaeff, 0 0 12px #b5eaff' },
  'ai-sculpted-ceramic': { color: '#fffaf3', WebkitTextStroke: '1px #c9b8a7', textShadow: '0 2px 0 #c6b5a4, 0 4px 5px #8f7864' },
  'ai-iridescent-titanium': { color: '#8ce8ff', WebkitTextStroke: '1px #5537d9', textShadow: '2px 2px 5px #f05bff, -2px -2px 5px #20e6ff, 0 4px 8px #293f9b' },
  'ai-soft-clay-3d': { color: '#ffb52e', WebkitTextStroke: '1px #f28a22', textShadow: '0 3px 0 #d87522, 0 6px 8px #b6c6d5' },
};
const SURFACES: Record<string, string> = {
  'ai-outline': '#eaf2ff', 'ai-solid': '#e7edff', 'ai-3d-realistic': '#d9f1ff',
  'ai-glassy-pastel': '#f0eaff', 'ai-chrome-3d': '#e2e8f0', 'ai-holographic': '#071e59',
  'ai-liquid-glass': '#dff3ff', 'ai-sculpted-ceramic': '#eee2d5',
  'ai-iridescent-titanium': '#241b65', 'ai-soft-clay-3d': '#e8f1fa',
};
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
  const reset = () => { resetIconPack(userId); setCur(ICON_PACK_DEF); };
  return (
    <section className="card form ip-wrap">
      <header className="ip-heading">
        <div className="ip-heading-row"><h2>10 bộ icon AI</h2><button type="button" className="btn small" onClick={reset}>Khôi phục bộ đang dùng</button></div>
        <p className="muted small">Đối chiếu theo ảnh mẫu gốc. Mỗi bộ có hàng icon lớn và hàng icon thu gọn; các bộ mới chỉ xem trước, chưa thay đổi icon đang chạy trong ứng dụng.</p>
        <p className="small"><b>Đang áp dụng:</b> Material Symbols Rounded</p>
      </header>
      <div className="ip-grid" role="group" aria-label="10 bộ icon AI">
        {ICON_PACKS.map((p, i) => (
          <article key={p.id} className="ip-card" data-ip-prev={p.id} style={{ background: SURFACES[p.id], color: p.id === 'ai-holographic' || p.id === 'ai-iridescent-titanium' ? '#fff' : '#101b49', borderRadius: 22, padding: 14, border: '1px solid #ffffff', boxShadow: '0 5px 16px #344a8730', minWidth: 0 }}>
            <div className="ip-card-title" style={{ textAlign: 'center', marginBottom: 12 }}><b>{String(i + 1).padStart(2, '0')} · {p.name.split(' · ')[1]}</b><small style={{ display: 'block', marginTop: 4 }}>{p.desc}</small></div>
            <div style={{ background: p.id === 'ai-holographic' || p.id === 'ai-iridescent-titanium' ? '#061a49' : '#ffffff80', borderRadius: 16, padding: '14px 8px', boxShadow: 'inset 0 1px 8px #64748b30' }}>
              <div style={{ display: 'flex', justifyContent: 'space-around', alignItems: 'center', gap: 4, minHeight: 54 }}>
                {GLYPHS.map((glyph) => <span key={glyph} className="material-symbols-rounded" style={{ ...EFFECTS[p.id], fontSize: 'clamp(25px, 3vw, 38px)', lineHeight: 1 }}>{glyph}</span>)}
              </div>
            </div>
            <div style={{ marginTop: 12, background: p.id === 'ai-holographic' || p.id === 'ai-iridescent-titanium' ? '#061a49' : '#ffffffb8', borderRadius: 14, padding: '9px 8px', display: 'flex', justifyContent: 'space-around', alignItems: 'center', gap: 3 }}>
              {GLYPHS.map((glyph) => <span key={glyph} className="material-symbols-rounded" style={{ ...EFFECTS[p.id], fontSize: 19, lineHeight: 1 }}>{glyph}</span>)}
            </div>
            <small style={{ display: 'block', textAlign: 'center', marginTop: 10 }}>Xem trước · Chưa kích hoạt</small>
          </article>
        ))}
      </div>
      <p className="small muted">Lưu ý: đây là preview phong cách hiển thị dựa trên glyph hiện có; artwork SVG/3D riêng và renderer áp dụng toàn ứng dụng vẫn cần hoàn thiện trước khi mở chức năng chọn.</p>
    </section>
  );
}
