// Preview vector SVG riêng cho 10 bộ icon AI theo ảnh tham chiếu. Không phụ thuộc font icon.
import { useLayoutEffect, useState } from 'react';
import { ICON_PACKS, ICON_PACK_CHANGED_EVENT, ICON_PACK_DEF, getIconPack, resetIconPack, setIconPack, type IconPackChangeDetail, type IconPackId } from '../lib/iconPack';

const ICON_PATHS: Record<string, string[]> = {
  home: ['M4 11.5 12 4l8 7.5', 'M6.5 10.5V20h11v-9.5', 'M10 20v-6h4v6'],
  ticket: ['M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6z', 'M12 6v2', 'M12 10v2', 'M12 14v2'],
  bus: ['M5 17V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11', 'M5 13h14', 'M5 17h14', 'M7 20v-3', 'M17 20v-3', 'M7 8h10v4H7z', 'M7.5 15h1', 'M15.5 15h1'],
  chart: ['M4 20h17', 'M7 17v-5h3v5', 'M12 17V8h3v9', 'M17 17V4h3v13'],
  settings: ['M12 3.5 14 4l1 2.2 2 .8 2.2-.7 1.5 2.6-1.5 1.8v2.2l1.5 1.8-1.5 2.6-2.2-.7-2 .8-1 2.2-2 .5-2-.5-1-2.2-2-.8-2.2.7-1.5-2.6 1.5-1.8v-2.2L3.3 8.9l1.5-2.6 2.2.7 2-.8 1-2.2z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
};
const PACK: Record<string, { stroke: string; fill: string; bg: string; filter: string; width: number }> = {
  'ai-outline': { stroke:'#0756d9', fill:'none', bg:'#edf5ff', filter:'drop-shadow(0 2px 2px #8ebaff)', width:2.1 },
  'ai-solid': { stroke:'#0649cf', fill:'#1255df', bg:'#e5edff', filter:'drop-shadow(0 3px 2px #8aa9ec)', width:1.6 },
  'ai-3d-realistic': { stroke:'#07518f', fill:'#18b9ff', bg:'#d9f1ff', filter:'drop-shadow(0 2px 0 #07518f) drop-shadow(0 5px 4px #3d8ac8)', width:1.8 },
  'ai-glassy-pastel': { stroke:'#80caff', fill:'#67d8f2', bg:'#f0eaff', filter:'drop-shadow(0 2px 3px #a99cff) drop-shadow(0 0 5px #d9faff)', width:1.8 },
  'ai-chrome-3d': { stroke:'#203754', fill:'#dbe8f5', bg:'#e3eaf3', filter:'drop-shadow(0 2px 0 #62758e) drop-shadow(0 4px 3px #64748b)', width:1.9 },
  'ai-holographic': { stroke:'#58faff', fill:'#102c81', bg:'#061d55', filter:'drop-shadow(0 0 3px #00f0ff) drop-shadow(0 0 8px #a855f7)', width:1.9 },
  'ai-liquid-glass': { stroke:'#1674d2', fill:'#83dfff', bg:'#e1f5ff', filter:'drop-shadow(0 2px 2px #fff) drop-shadow(0 5px 5px #70bfff)', width:1.8 },
  'ai-sculpted-ceramic': { stroke:'#b9a38e', fill:'#fffaf3', bg:'#eee2d5', filter:'drop-shadow(0 2px 0 #c4b09b) drop-shadow(0 4px 3px #927b65)', width:1.8 },
  'ai-iridescent-titanium': { stroke:'#6e50d9', fill:'#59dff5', bg:'#241b65', filter:'drop-shadow(2px 2px 3px #f05bff) drop-shadow(-2px -2px 3px #20e6ff) drop-shadow(0 4px 4px #172b69)', width:1.9 },
  'ai-soft-clay-3d': { stroke:'#e57d1c', fill:'#ffb52e', bg:'#e8f1fa', filter:'drop-shadow(0 3px 0 #c66b22) drop-shadow(0 6px 4px #9eafc0)', width:1.8 },
};
function PreviewIcon({ pack, name, size=38 }: { pack: string; name: string; size?: number }) {
  const p = PACK[pack];
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={p.stroke} strokeWidth={p.width} strokeLinecap="round" strokeLinejoin="round" style={{ filter:p.filter, flex:'0 0 auto', overflow:'visible' }} aria-hidden="true">
    {ICON_PATHS[name].map((d,i) => <path key={i} d={d} fill={i === 0 && name !== 'home' && name !== 'chart' ? p.fill : 'none'} />)}
  </svg>;
}
const ITEMS = [{id:'home',label:'Trang chủ'},{id:'ticket',label:'Vé'},{id:'bus',label:'Xe buýt'},{id:'chart',label:'Báo cáo'},{id:'settings',label:'Cài đặt'}];
export function IconPackSettings({ userId }: { userId: string | null }) {
  const [current, setCurrent] = useState<IconPackId>(() => getIconPack(userId));
  const [selected, setSelected] = useState<IconPackId>(() => getIconPack(userId));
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
  if (!userId) return <section className="card form"><p className="muted">Tài khoản chưa xác định nên chưa lưu được bộ icon.</p></section>;
  const reset = () => { resetIconPack(userId); setCurrent(ICON_PACK_DEF); setSelected(ICON_PACK_DEF); };
  const confirm = () => { setIconPack(userId, selected); setCurrent(selected); };
  return <section className="card form ip-wrap">
    <header className="ip-heading">
      <div className="ip-heading-row"><h2>10 bộ icon AI</h2><button type="button" className="btn small" onClick={reset}>Khôi phục bộ đang dùng</button></div>
      <p className="muted small">Bản xem trước vector SVG theo đúng 10 phong cách trong ảnh tham chiếu. Chọn thẻ muốn dùng rồi xác nhận để áp dụng vào menu ứng dụng.</p>
      <p className="small"><b>Đang áp dụng:</b> {ICON_PACKS.find((p) => p.id === current)?.name ?? 'Material Symbols Rounded'}</p>
    </header>
    <div className="ip-grid" role="group" aria-label="10 bộ icon AI">
      {ICON_PACKS.map((p,i) => <button type="button" key={p.id} className="ip-card" data-ip-prev={p.id} aria-pressed={selected === p.id} onClick={() => setSelected(p.id)} style={{ appearance:'none', WebkitAppearance:'none', display:'flex', flexDirection:'column', alignItems:'stretch', background:PACK[p.id].bg, color:p.id==='ai-holographic'||p.id==='ai-iridescent-titanium'?'#fff':'#101b49', borderRadius:22, padding:14, border:selected === p.id ? '3px solid #2563eb' : '1px solid #ffffff', boxShadow:selected === p.id ? '0 0 0 3px #2563eb30, 0 5px 16px #344a8730' : '0 5px 16px #344a8730', minWidth:0, width:'100%', textAlign:'inherit', cursor:'pointer', font:'inherit' }}>
        <div className="ip-card-title" style={{ textAlign:'center', marginBottom:12 }}><b>{selected === p.id ? '✓ ĐANG CHỌN · ' : ''}{p.name}</b><small style={{display:'block',marginTop:4}}>{p.desc}</small></div>
        <div style={{ background:PACK[p.id].bg==='#061d55'||PACK[p.id].bg==='#241b65'?'#07163d':'#ffffffa8', borderRadius:16, padding:'14px 7px', boxShadow:'inset 0 1px 8px #64748b30' }}>
          <div style={{display:'flex',justifyContent:'space-around',alignItems:'center',gap:3,minHeight:54}}>
            {ITEMS.map(item=><span key={item.id} title={item.label}><PreviewIcon pack={p.id} name={item.id} size={36}/></span>)}
          </div>
        </div>
        <div style={{marginTop:12,background:PACK[p.id].bg==='#061d55'||PACK[p.id].bg==='#241b65'?'#07163d':'#ffffffc9',borderRadius:14,padding:'9px 7px',display:'flex',justifyContent:'space-around',alignItems:'center',gap:2}}>
          {ITEMS.map(item=><span key={item.id} title={item.label}><PreviewIcon pack={p.id} name={item.id} size={21}/></span>)}
        </div>
        <small style={{display:'block',textAlign:'center',marginTop:10}}>Xem trước · Chưa kích hoạt</small>
      </button>)}
    </div>
    <div className="actions" style={{justifyContent:'center', marginTop:8}}><button type="button" className="btn primary" onClick={confirm} disabled={selected === current}>✓ Xác nhận chọn bộ {String(ICON_PACKS.findIndex((p) => p.id === selected) + 1).padStart(2,'0')}</button><button type="button" className="btn" onClick={() => setSelected(current)}>Hủy chọn</button></div><p className="small muted">Chạm một thẻ để chọn, sau đó nhấn Xác nhận. Lựa chọn được lưu riêng theo tài khoản.</p>
  </section>;
}
