// Rà soát artwork thật: 10 bộ × 64 glyph lấy trực tiếp từ public/assets/icon-pack-artwork/svg.
// Không vẽ lại, không phụ thuộc font icon — cùng tệp với icon hiển thị trong ứng dụng.
import { useEffect, useLayoutEffect, useState } from 'react';
import { ICON_ARTWORK_CORE, ICON_ARTWORK_GALLERY, PACK, PreviewIcon } from './IconPackArtwork';
import { ICON_PACKS, ICON_PACK_CHANGED_EVENT, ICON_PACK_DEF, getIconPack, loadIconPackForAccount, saveIconPackForAccount, type IconPackChangeDetail, type IconPackId } from '../lib/iconPack';

const ITEMS = [{id:'home',label:'Trang chủ'},{id:'ticket',label:'Vé'},{id:'bus',label:'Xe'},{id:'chart',label:'Báo cáo'},{id:'settings',label:'Cài đặt'}];
export function IconPackSettings({ userId }: { userId: string | null }) {
  const [current, setCurrent] = useState<IconPackId>(() => getIconPack(userId));
  const [selected, setSelected] = useState<IconPackId>(() => getIconPack(userId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    setCurrent(getIconPack(userId));
    setSelected(getIconPack(userId));
    const onPackChange = (event: Event) => {
      const change = (event as CustomEvent<IconPackChangeDetail>).detail;
      if (change?.userId === userId) { setCurrent(change.pack); setSelected(change.pack); }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || (userId && event.key === `tms_icon_pack_${userId}`)) { setCurrent(getIconPack(userId)); setSelected(getIconPack(userId)); }
    };
    window.addEventListener(ICON_PACK_CHANGED_EVENT, onPackChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ICON_PACK_CHANGED_EVENT, onPackChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [userId]);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void loadIconPackForAccount(userId).then((pack) => {
      if (active) { setCurrent(pack); setSelected(pack); }
    });
    return () => { active = false; };
  }, [userId]);
  if (!userId) return <section className="card form"><p className="muted">Tài khoản chưa xác định nên chưa lưu được bộ icon.</p></section>;
  const reset = async () => {
    setSaving(true); setError('');
    try {
      await saveIconPackForAccount(userId, ICON_PACK_DEF);
      setCurrent(ICON_PACK_DEF); setSelected(ICON_PACK_DEF);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể lưu lựa chọn icon.'); }
    finally { setSaving(false); }
  };
  const confirm = async () => {
    setSaving(true); setError('');
    try {
      await saveIconPackForAccount(userId, selected);
      setCurrent(selected);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể đồng bộ lựa chọn icon.'); }
    finally { setSaving(false); }
  };
  return <section className="card form ip-wrap">
    <header className="ip-heading">
      <div className="ip-heading-row"><h2>10 bộ icon AI</h2><button type="button" className="btn small" onClick={() => void reset()} disabled={saving}>Khôi phục bộ đang dùng</button></div>
      <p className="muted small">Artwork thật trong repo: 5 icon chính mỗi bộ có ảnh gốc 1024 px nền trong suốt (<code>public/assets/icon-pack-artwork/original</code>), 64 icon nghiệp vụ có SVG gốc. Chọn thẻ muốn dùng rồi xác nhận để áp dụng đồng bộ cho toàn bộ icon trong ứng dụng.</p>
      <p className="small"><b>Đang áp dụng:</b> {ICON_PACKS.find((p) => p.id === current)?.name ?? 'Material Symbols Rounded'}</p>
    </header>
    <div className="ip-grid" role="group" aria-label="10 bộ icon AI">
      {ICON_PACKS.map((p) => <button type="button" key={p.id} className="ip-card" data-ip-prev={p.id} aria-pressed={selected === p.id} onClick={() => setSelected(p.id)} style={{ appearance:'none', WebkitAppearance:'none', display:'flex', flexDirection:'column', alignItems:'stretch', background:PACK[p.id].bg, color:PACK[p.id].dark?'#fff':'#101b49', borderRadius:22, padding:14, border:selected === p.id ? '3px solid #2563eb' : '1px solid #ffffff', boxShadow:selected === p.id ? '0 0 0 3px #2563eb30, 0 5px 16px #344a8730' : '0 5px 16px #344a8730', minWidth:0, width:'100%', textAlign:'inherit', cursor:'pointer', font:'inherit' }}>
        <div className="ip-card-title" style={{ textAlign:'center', marginBottom:12 }}><b>{selected === p.id ? '✓ ĐANG CHỌN · ' : ''}{p.name}</b><small style={{display:'block',marginTop:4}}>{p.desc}</small></div>
        <div style={{ background:PACK[p.id].dark?'#ffffff1f':'#ffffffa8', borderRadius:16, padding:'14px 9px', boxShadow:'inset 0 1px 8px #64748b30' }}>
          <div style={{display:'grid',gridTemplateColumns:'repeat(5,minmax(0,1fr))',justifyItems:'center',alignItems:'center',gap:'12px 5px',minHeight:76}}>
            {ITEMS.map(item=><span key={item.id} title={item.label} aria-label={item.label}><PreviewIcon pack={p.id} name={item.id} size={42}/></span>)}
          </div>
        </div>
        <div style={{marginTop:12,padding:'9px 8px',borderRadius:14,background:PACK[p.id].dark?'#ffffff1a':'#ffffffc9',boxShadow:'0 3px 9px #33415525',display:'grid',gridTemplateColumns:'repeat(5,minmax(0,1fr))',justifyItems:'center',alignItems:'center',gap:5}}>
          {ITEMS.map(item=><span key={item.id} title={item.label} aria-label={item.label}><PreviewIcon pack={p.id} name={item.id} size={23}/></span>)}
        </div>
        <small style={{display:'block',textAlign:'center',marginTop:10}}>{current === p.id ? 'ĐANG ÁP DỤNG' : selected === p.id ? 'ĐANG CHỌN · CHỜ XÁC NHẬN' : 'XEM TRƯỚC · CHƯA ÁP DỤNG'} · 5 icon chính · 5 icon thu nhỏ</small>
      </button>)}
    </div>
    <section className="ip-originals" aria-label="Năm icon chính của bộ đang chọn — ảnh gốc 1024 px">
      <h3 className="ip-originals-title">5 icon chính · ảnh gốc 1024 px nền trong suốt</h3>
      <p className="small muted ip-originals-note">
        Tệp: <code>public/assets/icon-pack-artwork/original/{selected}/home.png · ticket.png · bus.png · analytics.png · settings.png</code>
      </p>
      <div className="ip-originals-row">
        {ICON_ARTWORK_CORE.map((item) => (
          <figure key={item.glyph} className="ip-original-tile" style={{ background: PACK[selected]?.bg ?? '#f8fafc' }}>
            <PreviewIcon pack={selected} name={item.glyph} size={96} />
            <figcaption style={{ color: PACK[selected]?.dark ? '#eef4ff' : '#334155' }}>{item.label}</figcaption>
          </figure>
        ))}
      </div>
    </section>
    <section className="ip-full-gallery" aria-label="Toàn bộ biểu tượng trong bộ đang chọn" style={{marginTop:22,padding:16,borderRadius:18,background:'var(--surface, #fff)',border:'1px solid var(--border, #e2e8f0)'}}>
      <h3 style={{margin:'0 0 6px'}}>Kiểm tra toàn bộ artwork · {ICON_ARTWORK_GALLERY.length} biểu tượng</h3>
      <p className="small muted" style={{margin:'0 0 14px'}}>Lưới này dùng đúng renderer đang được ứng dụng gọi, theo bộ đang chọn. Kiểm tra cả icon nghiệp vụ và icon thao tác trước khi xác nhận.</p>
      <div className="ip-gallery-grid">
        {ICON_ARTWORK_GALLERY.map(name=><div key={name} className="ip-gallery-cell" title={name} style={{background:PACK[selected]?.bg??'#f8fafc'}}><PreviewIcon pack={selected} name={name} size={28}/><span style={{fontSize:10,lineHeight:1.2,textAlign:'center',overflowWrap:'anywhere',color:PACK[selected]?.dark?'#eef4ff':'#334155'}}>{name}</span></div>)}
      </div>
    </section>
    <div className="actions" style={{justifyContent:'center', marginTop:8}}><button type="button" className="btn primary" onClick={() => void confirm()} disabled={saving || selected === current}>✓ Xác nhận chọn bộ {String(ICON_PACKS.findIndex((p) => p.id === selected) + 1).padStart(2,'0')}</button><button type="button" className="btn" onClick={() => setSelected(current)} disabled={saving}>Hủy chọn</button></div><p className="small muted">Chạm một thẻ để chọn, sau đó nhấn Xác nhận. Lựa chọn được lưu trong tài khoản và đồng bộ khi đăng nhập trên thiết bị khác.</p>{error && <p className="error-text" role="alert">{error}</p>}{saving && <p className="small muted" role="status">Đang đồng bộ lựa chọn với tài khoản…</p>}
  </section>;
}
