// Preview vector SVG riêng cho 10 bộ icon AI theo ảnh tham chiếu. Không phụ thuộc font icon.
import { useLayoutEffect, useState } from 'react';
import { ICON_PACKS, ICON_PACK_CHANGED_EVENT, ICON_PACK_DEF, getIconPack, resetIconPack, setIconPack, type IconPackChangeDetail, type IconPackId } from '../lib/iconPack';

const ICON_SHAPES: Record<string, { body: string; detail: string[] }> = {
  home: { body: 'M2.5 11.1 12 2.8l9.5 8.3-2.2 2.5-1.5-1.3V21h-5.2v-6.2H9.4V21H4.2v-8.7l-1.5 1.3z', detail: ['M9.4 21v-6.2h5.2V21'] },
  ticket: { body: 'M4 4.5h16a1.8 1.8 0 0 1 1.8 1.8v3.1a3 3 0 0 0 0 5.2v3.1a1.8 1.8 0 0 1-1.8 1.8H4a1.8 1.8 0 0 1-1.8-1.8v-3.1a3 3 0 0 0 0-5.2V6.3A1.8 1.8 0 0 1 4 4.5z', detail: ['M12 6.5v2','M12 10.5v2','M12 14.5v2'] },
  bus: { body: 'M6 2.8h12a3 3 0 0 1 3 3v11.5a2 2 0 0 1-2 2h-1V22h-3v-2.7H9V22H6v-2.7H5a2 2 0 0 1-2-2V5.8a3 3 0 0 1 3-3z', detail: ['M4 12.5h16','M6 6.2h12v4H6z','M6.5 15.5h1','M16.5 15.5h1'] },
  chart: { body: 'M3 20.5h18v1.8H3z M5 12h4v8H5z M10.5 7h4v13h-4z M16 2.5h4V20h-4z', detail: ['M5 12h4v8H5z','M10.5 7h4v13h-4z','M16 2.5h4V20h-4z'] },
  settings: { body: 'm12 2 2.1 1 .5 2.2 1.8 1 2.1-.6 1.5 2.6-1.4 1.8v2l1.4 1.8-1.5 2.6-2.1-.6-1.8 1-.5 2.2-2.1 1-2.1-1-.5-2.2-1.8-1-2.1.6L4 13.8l1.4-1.8v-2L4 8.2l1.5-2.6 2.1.6 1.8-1 .5-2.2z', detail: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'] },
};
const EXTRA_ICON_SHAPES = {
  calendar: { body: 'M4 5h16v16H4z', detail: ['M8 2.8v4.4','M16 2.8v4.4','M4 9h16','M8 13h2','M14 13h2','M8 17h2'] },
  location: { body: 'M12 22s7-7.1 7-13A7 7 0 0 0 5 9c0 5.9 7 13 7 13z', detail: ['M12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'] },
  route: { body: 'M6 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z M18 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', detail: ['M8.5 6.5h3a3 3 0 0 1 3 3v3a3 3 0 0 0 3 3'] },
  shield: { body: 'M12 2.5 20 5v6c0 5-3.4 8.4-8 10.5C7.4 19.4 4 16 4 11V5z', detail: ['M8 11.8l2.5 2.5 5.5-5.5'] },
  building: { body: 'M3 21h18V7l-9-4-9 4z', detail: ['M8 9h2','M14 9h2','M8 13h2','M14 13h2','M10 21v-4h4v4'] },
  tools: { body: 'M14.5 5.5a5 5 0 0 0 6 6L11 21l-4-4 9.5-9.5z', detail: ['M4 4l5 5','M3 8l5-5'] },
  fuel: { body: 'M5 3h10v18H5z', detail: ['M7.5 6h5v5h-5z','M15 7h2l2 2v8a2 2 0 0 1-4 0v-4'] },
  road: { body: 'M7 3H4L2 21h5z M17 3h3l2 18h-5z', detail: ['M12 4v3','M12 10v4','M12 17v3'] },
  users: { body: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21a8 6 0 0 1 16 0z', detail: ['M18 5a3 3 0 0 1 0 6','M20 14a5 5 0 0 1 2 4'] },
  document: { body: 'M6 2.8h8l4 4V21H6z', detail: ['M14 3v5h4','M9 12h6','M9 16h6'] },
  folder: { body: 'M2.5 6h7l2 2h10v11.5h-19z', detail: ['M2.5 9h19'] },
  camera: { body: 'M3 7h4l1.5-2h7L17 7h4v12H3z', detail: ['M12 9a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'] },
  clock: { body: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19z', detail: ['M12 6v6l4 2'] },
  play: { body: 'M6 3.5 20 12 6 20.5z', detail: [] },
  headset: { body: 'M4 13V11a8 8 0 0 1 16 0v2', detail: ['M4 12h3v7H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 1-2z','M20 12h-3v7h2a2 2 0 0 0 2-2v-3a2 2 0 0 0-1-2z'] },
};
Object.assign(ICON_SHAPES, EXTRA_ICON_SHAPES);
const PACK: Record<string, { top: string; mid: string; side: string; edge: string; bg: string; glow: string; mode: string }> = {
  'ai-outline': { top:'#ffffff', mid:'#dcecff', side:'#9bb9e9', edge:'#0756d9', bg:'#edf5ff', glow:'#8ebaff', mode:'outline' },
  'ai-solid': { top:'#4d8dff', mid:'#1456df', side:'#082f9d', edge:'#063ba8', bg:'#e5edff', glow:'#5b8cff', mode:'solid' },
  'ai-3d-realistic': { top:'#b5f2ff', mid:'#20baff', side:'#07518f', edge:'#043c70', bg:'#d9f1ff', glow:'#3dcbff', mode:'3d' },
  'ai-glassy-pastel': { top:'#ffffff', mid:'#a8e9ff', side:'#b79aff', edge:'#76caff', bg:'#f0eaff', glow:'#c4a7ff', mode:'glass' },
  'ai-chrome-3d': { top:'#ffffff', mid:'#c7d6e8', side:'#52677f', edge:'#243b58', bg:'#e3eaf3', glow:'#ffffff', mode:'chrome' },
  'ai-holographic': { top:'#73ffff', mid:'#275aff', side:'#9b43ff', edge:'#00eaff', bg:'#061d55', glow:'#00f0ff', mode:'holo' },
  'ai-liquid-glass': { top:'#ffffff', mid:'#9ce8ff', side:'#398ddc', edge:'#1674d2', bg:'#e1f5ff', glow:'#a6e7ff', mode:'glass' },
  'ai-sculpted-ceramic': { top:'#fffdf7', mid:'#f0e3d2', side:'#b9a38e', edge:'#8d7967', bg:'#eee2d5', glow:'#fff7e9', mode:'ceramic' },
  'ai-iridescent-titanium': { top:'#8bffff', mid:'#8b72ff', side:'#ec63f4', edge:'#4c3db5', bg:'#241b65', glow:'#e879ff', mode:'iridescent' },
  'ai-soft-clay-3d': { top:'#ffe17b', mid:'#ff9b35', side:'#dc641f', edge:'#b94b16', bg:'#e8f1fa', glow:'#ffd66b', mode:'clay' },
};
export function PreviewIcon({ pack, name, size=42 }: { pack: string; name: string; size?: number }) {
  const p = PACK[pack] ?? PACK['ai-outline'];
  const shape = ICON_SHAPES[name];
  const uid = `ip-${pack}-${name}`.replace(/[^a-z0-9-]/gi,'');
  if (p.mode === 'outline') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={p.edge} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" style={{filter:'drop-shadow(0 2px 2px #8ebaff)',flex:'0 0 auto'}} aria-hidden="true"><path d={shape.body}/>{shape.detail.map((d,i)=><path key={i} d={d}/>)}</svg>;
  if (p.mode === 'solid') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        style={{ filter: 'drop-shadow(0 3px 1px #082f9d)', flex: '0 0 auto' }}
        aria-hidden="true"
      >
        <path d={shape.body} fill={p.mid} stroke={p.edge} strokeWidth="1.2" />
        {shape.detail.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="#dbeafe" strokeWidth="1.5" strokeLinecap="round" />
        ))}
      </svg>
    );
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" style={{overflow:'visible',filter:`drop-shadow(0 3px 2px ${p.side}) drop-shadow(0 0 4px ${p.glow})`,flex:'0 0 auto'}} aria-hidden="true">
    <defs>
      <linearGradient id={uid+'-face'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={p.top}/><stop offset=".42" stopColor={p.mid}/><stop offset="1" stopColor={p.side}/></linearGradient>
      <linearGradient id={uid+'-side'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={p.mid}/><stop offset="1" stopColor={p.side}/></linearGradient>
      <linearGradient id={uid+'-shine'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".98"/><stop offset=".45" stopColor="#fff" stopOpacity=".3"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
    </defs>
    {/* Extruded sidewall: offset silhouette plus a dark lower bevel. */}
    <path d={shape.body} transform="translate(0 2.15)" fill={p.side} stroke={p.edge} strokeWidth="1.25" strokeLinejoin="round"/>
    <path d={shape.body} transform="translate(0 1.05)" fill={`url(#${uid}-side)`} stroke={p.edge} strokeWidth=".75" strokeLinejoin="round"/>
    {/* Main sculpted face with material-specific gradient. */}
    <path d={shape.body} fill={`url(#${uid}-face)`} stroke={p.edge} strokeWidth={p.mode==='chrome'?'1.35':'1'} strokeLinejoin="round"/>
    {/* Broad specular reflection and fine rim light. */}
    <path d={shape.body} fill="none" stroke={`url(#${uid}-shine)`} strokeWidth="1.5" strokeLinejoin="round" transform="translate(-.35 -.4)"/>
    {p.mode === 'chrome' && <path d={shape.body} fill="none" stroke="#fff" strokeOpacity=".95" strokeWidth=".65" strokeLinejoin="round" transform="translate(-.7 -.7)"/>}
    {p.mode === 'glass' && <><path d={shape.body} fill={`url(#${uid}-shine)`} opacity=".38" stroke="#fff" strokeOpacity=".9" strokeWidth=".45" transform="translate(.15 .1)"/><path d="M5 7.5 Q9 3.5 14 4.5" fill="none" stroke="#fff" strokeWidth="1.15" strokeLinecap="round" opacity=".85"/></>}
    {p.mode === 'holo' && <path d={shape.body} fill="none" stroke="#fff" strokeWidth=".7" strokeDasharray="1.2 1.1" opacity=".8"/>}
    {p.mode === 'iridescent' && <path d={shape.body} fill="none" stroke="#fff" strokeWidth=".9" strokeOpacity=".75" strokeDasharray="4 1.5" transform="translate(-.35 -.3)"/>}
    {p.mode === 'ceramic' && <path d={shape.body} fill="none" stroke="#fff" strokeWidth=".8" strokeOpacity=".7" transform="translate(-.4 -.35)"/>}
    {p.mode === 'clay' && <path d={shape.body} fill="none" stroke="#fff6d8" strokeWidth="1.2" strokeOpacity=".8" transform="translate(-.45 -.5)"/>}
    {shape.detail.map((d,i)=><g key={i}><path d={d} fill="none" stroke={p.side} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" transform="translate(0 .75)"/><path d={d} fill="none" stroke={p.edge} strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round"/><path d={d} fill="none" stroke="#fff" strokeOpacity=".92" strokeWidth=".65" strokeLinecap="round" transform="translate(-.3 -.35)"/></g>)}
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
      {ICON_PACKS.map((p) => <button type="button" key={p.id} className="ip-card" data-ip-prev={p.id} aria-pressed={selected === p.id} onClick={() => setSelected(p.id)} style={{ appearance:'none', WebkitAppearance:'none', display:'flex', flexDirection:'column', alignItems:'stretch', background:PACK[p.id].bg, color:p.id==='ai-holographic'||p.id==='ai-iridescent-titanium'?'#fff':'#101b49', borderRadius:22, padding:14, border:selected === p.id ? '3px solid #2563eb' : '1px solid #ffffff', boxShadow:selected === p.id ? '0 0 0 3px #2563eb30, 0 5px 16px #344a8730' : '0 5px 16px #344a8730', minWidth:0, width:'100%', textAlign:'inherit', cursor:'pointer', font:'inherit' }}>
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
