// Preview đợt 1: 2 bộ icon AI × 29 glyph sidebar; chỉ bật tích hợp sau khi đủ artwork hợp lệ.
import { useEffect, useLayoutEffect, useState } from 'react';
import { PACK, PreviewIcon } from './IconPackArtwork';
import { ICON_PACKS, ICON_PACK_CHANGED_EVENT, ICON_PACK_DEF, getIconPack, loadIconPackForAccount, saveIconPackForAccount, type IconPackChangeDetail, type IconPackId } from '../lib/iconPack';

const ITEMS = [
  {id:'home',label:'Trang chủ'},{id:'calendar',label:'Lịch'},{id:'location',label:'Vị trí'},{id:'steering',label:'Điều hành'},
  {id:'ticket',label:'Vé'},{id:'signature',label:'Ký xác nhận'},{id:'shieldWarning',label:'Cảnh báo'},{id:'fuel',label:'Nhiên liệu'},
  {id:'road',label:'Đường'},{id:'tools',label:'Công cụ'},{id:'chart',label:'Thống kê'},{id:'bus',label:'Xe khách'},
  {id:'route',label:'Tuyến đường'},{id:'badge',label:'Thẻ'},{id:'clipboard',label:'Danh sách'},{id:'timesheet',label:'Chấm công'},
  {id:'network',label:'Mạng lưới'},{id:'building',label:'Đơn vị'},{id:'document',label:'Tài liệu'},{id:'folder',label:'Thư mục'},
  {id:'camera',label:'Camera'},{id:'users',label:'Nhân sự'},{id:'shieldCheck',label:'Bảo mật'},{id:'settings',label:'Cài đặt'},
  {id:'history',label:'Lịch sử'},{id:'user',label:'Tài khoản'},{id:'headset',label:'Hỗ trợ'},{id:'play',label:'Phát'},
  {id:'qr',label:'Mã QR'}
];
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
      <div className="ip-heading-row"><h2>2 bộ icon AI – đợt 1</h2><button type="button" className="btn small" onClick={() => void reset()} disabled={saving}>Khôi phục bộ đang dùng</button></div>
      <p className="muted small">Bản xem trước 29 artwork PNG độc lập trong từng phong cách. Chọn thẻ muốn dùng rồi xác nhận để áp dụng đồng bộ cho toàn bộ 29 glyph sidebar.</p>
      <p className="small"><b>Đang áp dụng:</b> {ICON_PACKS.find((p) => p.id === current)?.name ?? 'Material Symbols Rounded'}</p>
    </header>
    <div className="ip-grid" role="group" aria-label="2 bộ icon AI – đợt 1">
      {ICON_PACKS.map((p) => <button type="button" key={p.id} className="ip-card" data-ip-prev={p.id} aria-pressed={selected === p.id} onClick={() => setSelected(p.id)} style={{ appearance:'none', WebkitAppearance:'none', display:'flex', flexDirection:'column', alignItems:'stretch', background:PACK[p.id].bg, color:p.id==='ai-holographic'||p.id==='ai-iridescent-titanium'||p.id==='ai-sculpted-ceramic'?'#fff':'#101b49', borderRadius:22, padding:14, border:selected === p.id ? '3px solid #2563eb' : '1px solid #ffffff', boxShadow:selected === p.id ? '0 0 0 3px #2563eb30, 0 5px 16px #344a8730' : '0 5px 16px #344a8730', minWidth:0, width:'100%', textAlign:'inherit', cursor:'pointer', font:'inherit' }}>
        <div className="ip-card-title" style={{ textAlign:'center', marginBottom:12 }}><b>{selected === p.id ? '✓ ĐANG CHỌN · ' : ''}{p.name}</b><small style={{display:'block',marginTop:4}}>{p.desc}</small></div>
        <div style={{ background:PACK[p.id].bg==='#061d55'||PACK[p.id].bg==='#241b65'||PACK[p.id].bg==='#080f1c'?'#07163d':'#ffffffa8', borderRadius:16, padding:'14px 9px', boxShadow:'inset 0 1px 8px #64748b30' }}>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(42px,1fr))',justifyItems:'center',alignItems:'center',gap:'12px 5px',minHeight:76}}>
            {ITEMS.map(item=><span key={item.id} title={item.label} aria-label={item.label}><PreviewIcon pack={p.id} name={item.id} size={42}/></span>)}
          </div>
        </div>
        <div style={{marginTop:12,padding:'9px 8px',borderRadius:14,background:PACK[p.id].bg==='#061d55'||PACK[p.id].bg==='#241b65'?'#07163ddd':'#ffffffc9',boxShadow:'0 3px 9px #33415525',display:'grid',gridTemplateColumns:'repeat(5,minmax(0,1fr))',justifyItems:'center',alignItems:'center',gap:5}}>
          {ITEMS.map(item=><span key={item.id} title={item.label} aria-label={item.label}><PreviewIcon pack={p.id} name={item.id} size={23}/></span>)}
        </div>
        <small style={{display:'block',textAlign:'center',marginTop:10}}>{current === p.id ? 'ĐANG ÁP DỤNG' : selected === p.id ? 'ĐANG CHỌN · CHỜ XÁC NHẬN' : 'XEM TRƯỚC · CHƯA ÁP DỤNG'} · 29 icon sidebar · 29 icon thu nhỏ</small>
      </button>)}
    </div>
    <div className="actions" style={{justifyContent:'center', marginTop:8}}><button type="button" className="btn primary" onClick={() => void confirm()} disabled={saving || selected === current}>✓ Xác nhận chọn bộ {String(ICON_PACKS.findIndex((p) => p.id === selected) + 1).padStart(2,'0')}</button><button type="button" className="btn" onClick={() => setSelected(current)} disabled={saving}>Hủy chọn</button></div><p className="small muted">Chạm một thẻ để chọn, sau đó nhấn Xác nhận. Lựa chọn được lưu trong tài khoản và đồng bộ khi đăng nhập trên thiết bị khác.</p>{error && <p className="error-text" role="alert">{error}</p>}{saving && <p className="small muted" role="status">Đang đồng bộ lựa chọn với tài khoản…</p>}
  </section>;
}
