import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { rpc, supabase } from '../lib/supabase';

type Settings = {
  enabled: boolean; schedule_mode: 'manual'|'recurring'|'date_range';
  start_time: string; end_time: string; weekdays: number[];
  date_from: string|null; date_to: string|null; selected_dates: string[];
  timezone: string; stop_requested: boolean;
};
type Run = { id:string; requested_at:string; status:string; mode:string; details:Record<string,unknown> };
type BridgeDevice = { id:string; label:string; token_prefix:string; created_at:string; last_seen_at:string|null; revoked_at:string|null };
type BridgeJob = { id:string; status:string; created_at:string; claimed_at:string|null; finished_at:string|null; attempt_count:number; max_attempts:number; result_summary:string|null; error_code:string|null };
type BridgeStatus = { settings:{enabled:boolean;stop_requested:boolean;updated_at:string}|null; devices:BridgeDevice[]; jobs:BridgeJob[] };
const DEFAULT: Settings = { enabled:false,schedule_mode:'manual',start_time:'00:00',end_time:'05:00',weekdays:[0,1,2,3,4,5,6],date_from:null,date_to:null,selected_dates:[],timezone:'Asia/Ho_Chi_Minh',stop_requested:false };
const DAYS = ['CN','T2','T3','T4','T5','T6','T7'];
const field: CSSProperties = { padding:'9px 10px', border:'1px solid var(--line)', borderRadius:8, background:'var(--surface)', color:'var(--text)', minWidth:0 };
const panel: React.CSSProperties = { border:'1px solid var(--line)', borderRadius:12, padding:16, background:'var(--surface)', marginBottom:14 };
export function SuperAdminSelfHealing() {
  const [settings,setSettings] = useState<Settings>(DEFAULT);
  const [runs,setRuns] = useState<Run[]>([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [datesText,setDatesText] = useState('');
  const [bridgeStatus,setBridgeStatus] = useState<BridgeStatus|null>(null);
  const [bridgeLabel,setBridgeLabel] = useState('Máy TMS văn phòng');
  const [bridgeToken,setBridgeToken] = useState('');
  const [bridgePrompt,setBridgePrompt] = useState('');
  const [bridgeBusy,setBridgeBusy] = useState(false);
  const [bridgeMessage,setBridgeMessage] = useState('');
  const loadBridge = useCallback(async () => {
    const {data,error} = await supabase.functions.invoke('platform-local-agent',{body:{action:'status'}});
    if(error) throw new Error(error.message);
    if(data?.error) throw new Error(String(data.error));
    setBridgeStatus(data as BridgeStatus);
  },[]);
  const load = useCallback(async () => {
    const [s,r] = await Promise.all([
      rpc<Settings>('platform_self_heal_settings_get'),
      rpc<Run[]>('platform_self_heal_runs_list'),
    ]);
    setSettings({...DEFAULT,...s});
    setDatesText((s.selected_dates ?? []).join(', '));
    const currentRuns = r ?? [];
    await Promise.all(currentRuns.filter(x=>x.status==='running').map(async x=>{
      await supabase.functions.invoke('platform-self-heal',{body:{action:'status',run_id:x.id}}).catch(()=>undefined);
    }));
    const refreshed = currentRuns.some(x=>x.status==='running') ? await rpc<Run[]>('platform_self_heal_runs_list') : currentRuns;
    setRuns(refreshed ?? []);
    await loadBridge().catch(e=>setBridgeMessage(e instanceof Error?e.message:String(e)));
  },[loadBridge]);
  useEffect(()=>{ void load().catch(e=>setMessage(e instanceof Error?e.message:String(e))).finally(()=>setLoading(false)); },[load]);
  const update = (patch:Partial<Settings>) => setSettings(v=>({...v,...patch}));
  async function save() {
    setBusy(true);setMessage('');
    try {
      const dates=datesText.split(',').map(x=>x.trim()).filter(Boolean);
      if(dates.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x))) throw new Error('Ngày riêng phải nhập theo định dạng Năm-Tháng-Ngày (YYYY-MM-DD), các ngày cách nhau bằng dấu phẩy.');
      await rpc('platform_self_heal_settings_save',{
        p_enabled:settings.enabled,p_schedule_mode:settings.schedule_mode,
        p_start_time:settings.start_time,p_end_time:settings.end_time,
        p_weekdays:settings.weekdays,p_date_from:settings.date_from||null,
        p_date_to:settings.date_to||null,p_selected_dates:dates,
      });
      setMessage('Đã lưu cấu hình. Bộ lập lịch chỉ được phép xử lý nhánh đủ điều kiện; nhánh main và môi trường vận hành thật luôn bị loại trừ.');
      await load();
    } catch(e) { setMessage(e instanceof Error?e.message:String(e)); }
    finally { setBusy(false); }
  }
  async function runNow() {
    setBusy(true);setMessage('');
    try {
      const id=await rpc<string>('platform_self_heal_run_now');
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{run_id:id}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setMessage(data?.dispatched ? 'Đã giao tác tử tự động xử lý '+data.dispatched+' nhánh có CI thất bại.' : (data?.message ?? 'Đã quét các nhánh; không có nhánh nào đủ điều kiện.'));
      await load();
    }
    catch(e){setMessage(e instanceof Error?e.message:String(e));} finally{setBusy(false);}
  }
  async function stop() {
    setBusy(true);setMessage('');
    try {
      await rpc('platform_self_heal_stop');
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'stop'}});
      if(error) throw new Error(error.message);
      update({enabled:false,stop_requested:true});
      setMessage(data?.cancelled_workers ? 'Đã dừng khẩn cấp và gửi lệnh hủy '+data.cancelled_workers+' tác tử đang chạy.' : 'Đã khóa nhận việc mới và hủy các yêu cầu đang chờ.');
      await load();
    }
    catch(e){setMessage(e instanceof Error?e.message:String(e));} finally{setBusy(false);}
  }
  async function bridgeRequest(body:Record<string,unknown>) {
    const {data,error}=await supabase.functions.invoke('platform-local-agent',{body});
    if(error) throw new Error(error.message);
    if(data?.error) throw new Error(String(data.error));
    return data;
  }
  async function createBridgeDevice() {
    setBridgeBusy(true);setBridgeMessage('');setBridgeToken('');
    try {
      const data=await bridgeRequest({action:'create_device',label:bridgeLabel});
      setBridgeToken(String(data.token_once||''));
      setBridgeMessage('Đã tạo thiết bị. Token chỉ hiển thị một lần; hãy lưu riêng tư trên máy Windows.');
      await loadBridge();
    } catch(e) { setBridgeMessage(e instanceof Error?e.message:String(e)); }
    finally { setBridgeBusy(false); }
  }
  async function updateBridgeSettings(enabled:boolean) {
    setBridgeBusy(true);setBridgeMessage('');
    try {
      const data=await bridgeRequest({action:'settings',enabled,stop_requested:!enabled});
      setBridgeMessage(data?.stop_requested?'Đã bật Emergency Stop và hủy các công việc đang chạy/chờ.':'Đã bật nhận việc cho OpenCode local.');
      await loadBridge();
    } catch(e) { setBridgeMessage(e instanceof Error?e.message:String(e)); }
    finally { setBridgeBusy(false); }
  }
  async function enqueueBridgeTask() {
    setBridgeBusy(true);setBridgeMessage('');
    try {
      const data=await bridgeRequest({action:'enqueue',prompt:bridgePrompt});
      setBridgePrompt('');
      setBridgeMessage('Đã xếp công việc '+String(data?.job?.id||'')+' vào hàng đợi.');
      await loadBridge();
    } catch(e) { setBridgeMessage(e instanceof Error?e.message:String(e)); }
    finally { setBridgeBusy(false); }
  }
  async function revokeBridgeDevice(id:string) {
    setBridgeBusy(true);setBridgeMessage('');
    try {
      await bridgeRequest({action:'revoke_device',device_id:id});
      setBridgeMessage('Đã thu hồi thiết bị và hủy công việc đang gắn với thiết bị đó.');
      await loadBridge();
    } catch(e) { setBridgeMessage(e instanceof Error?e.message:String(e)); }
    finally { setBridgeBusy(false); }
  }
  if(loading) return <section><h2>Tự phát hiện và khắc phục lỗi bằng AI – Bảo trì thông minh</h2><p>Đang tải cấu hình…</p></section>;
  return <section>
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:14}}>
      <div><h2 style={{margin:'0 0 4px'}}>Tự phát hiện và khắc phục lỗi bằng AI – Bảo trì thông minh</h2><p className="muted small" style={{margin:0}}>Quét và xử lý lỗi trên từng nhánh mã nguồn độc lập, chỉ hoạt động trong khung giờ được cho phép.</p></div>
      <span style={{marginLeft:'auto',fontWeight:700,color:settings.stop_requested?'var(--danger)':settings.enabled?'var(--success)':'var(--muted)'}}>{settings.stop_requested?'DỪNG KHẨN CẤP':settings.enabled?'ĐANG BẬT':'ĐANG TẮT'}</span>
    </div>
    <div style={panel}>
      <label style={{display:'flex',alignItems:'center',gap:10,fontWeight:700}}>
        <input type="checkbox" checked={settings.enabled} onChange={e=>update({enabled:e.target.checked})}/>
        Cho phép bảo trì tự động (mặc định tắt)
      </label>
      <p className="small muted">Múi giờ cố định: Việt Nam (UTC+7). Lịch chỉ điều khiển thời điểm bắt đầu quét.</p>
      {settings.stop_requested?<p role="alert" className="small">Đang khóa khẩn cấp. Muốn tiếp tục, hãy chủ động bật lại và lưu cấu hình.</p>:null}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12}}>
        <label>Kiểu lịch<select style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.schedule_mode} onChange={e=>update({schedule_mode:e.target.value as Settings['schedule_mode']})}>
          <option value="manual">Thủ công / ngày được chọn</option><option value="recurring">Lặp lại theo ngày trong tuần</option><option value="date_range">Khoảng thời gian tùy chọn</option>
        </select></label>
        <label>Bắt đầu<input style={{...field,width:'100%',display:'block',marginTop:5}} type="time" value={settings.start_time.slice(0,5)} onChange={e=>update({start_time:e.target.value})}/></label>
        <label>Kết thúc<input style={{...field,width:'100%',display:'block',marginTop:5}} type="time" value={settings.end_time.slice(0,5)} onChange={e=>update({end_time:e.target.value})}/></label>
      </div>
      {settings.schedule_mode==='recurring' ? <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:14}}>{DAYS.map((d,i)=><label key={d} style={{...field,display:'flex',gap:6,alignItems:'center'}}><input type="checkbox" checked={settings.weekdays.includes(i)} onChange={e=>update({weekdays:e.target.checked?[...settings.weekdays,i]:settings.weekdays.filter(x=>x!==i)})}/>{d}</label>)}</div>:null}
      {settings.schedule_mode==='date_range' ? <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12,marginTop:14}}>
        <label>Từ ngày<input type="date" style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.date_from??''} onChange={e=>update({date_from:e.target.value||null})}/></label>
        <label>Đến ngày<input type="date" style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.date_to??''} onChange={e=>update({date_to:e.target.value||null})}/></label>
      </div>:null}
      <label style={{display:'block',marginTop:14}}>Ngày riêng (tùy chọn, nhập nhiều ngày cách nhau bằng dấu phẩy)
        <input style={{...field,width:'100%',display:'block',marginTop:5}} placeholder="2026-12-25, 2026-12-26" value={datesText} onChange={e=>setDatesText(e.target.value)}/>
      </label>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:16}}>
        <button className="btn primary" disabled={busy} onClick={()=>void save()}>{busy?'Đang xử lý…':'Lưu lịch bảo trì'}</button>
        <button className="btn" disabled={busy || settings.stop_requested} onClick={()=>void runNow()}>Chạy bảo trì ngay</button>
        <button className="btn danger" disabled={busy} onClick={()=>void stop()}>Dừng khẩn cấp</button>
      </div>
    </div>
    <div style={panel}>
      <div style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
        <div><b>OpenCode Local Agent – Máy tính văn phòng</b><p className="small muted" style={{margin:'4px 0 0'}}>Nhận tác vụ đã được Super Admin duyệt qua HTTPS outbound. Không mở cổng máy tính, không đọc dữ liệu nghiệp vụ nhà xe.</p></div>
        <span style={{marginLeft:'auto',fontWeight:700,color:bridgeStatus?.settings?.stop_requested?'var(--danger)':bridgeStatus?.settings?.enabled?'var(--success)':'var(--muted)'}}>
          {bridgeStatus?.settings?.stop_requested?'EMERGENCY STOP':bridgeStatus?.settings?.enabled?'ĐANG NHẬN VIỆC':'ĐANG TẮT'}
        </span>
      </div>
      {!bridgeStatus ? <p className="small muted">Chưa lấy được trạng thái Bridge. Có thể Edge Function/migration chưa được triển khai. {bridgeMessage}</p> : <>
        <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}}>
          <button className="btn primary" disabled={bridgeBusy || !bridgeStatus.devices.some(d=>!d.revoked_at)} onClick={()=>void updateBridgeSettings(true)}>Bật nhận việc</button>
          <button className="btn danger" disabled={bridgeBusy} onClick={()=>void updateBridgeSettings(false)}>Emergency Stop</button>
          <button className="btn" disabled={bridgeBusy} onClick={()=>void loadBridge().catch(e=>setBridgeMessage(e instanceof Error?e.message:String(e)))}>Làm mới</button>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:10,marginTop:14}}>
          <label>Tên máy Windows<input style={{...field,width:'100%',display:'block',marginTop:5}} maxLength={80} value={bridgeLabel} onChange={e=>setBridgeLabel(e.target.value)}/></label>
          <div style={{display:'flex',alignItems:'end'}}><button className="btn" disabled={bridgeBusy || !bridgeLabel.trim()} onClick={()=>void createBridgeDevice()}>Đăng ký máy mới</button></div>
        </div>
        {bridgeToken ? <div style={{marginTop:12,padding:10,border:'1px solid var(--warning)',borderRadius:8}}>
          <b>Token thiết bị – chỉ hiển thị lần này</b>
          <code style={{display:'block',overflowWrap:'anywhere',margin:'8px 0'}}>{bridgeToken}</code>
          <button className="btn small" onClick={()=>void navigator.clipboard?.writeText(bridgeToken)}>Sao chép token</button>
          <p className="small muted">Không gửi token vào ChatGPT, GitHub issue hoặc nhật ký. Chỉ lưu trên máy đã đăng ký.</p>
        </div>:null}
        <div style={{marginTop:14}}>
          <label>Giao việc cho OpenCode (tối đa 12.000 ký tự)
            <textarea style={{...field,width:'100%',display:'block',marginTop:5,minHeight:100}} maxLength={12000} value={bridgePrompt} onChange={e=>setBridgePrompt(e.target.value)} placeholder="Mô tả lỗi cần phân tích/sửa trong mã nguồn TMS…"/>
          </label>
          <button className="btn primary" style={{marginTop:8}} disabled={bridgeBusy || !bridgeStatus.settings?.enabled || bridgeStatus.settings.stop_requested || !bridgePrompt.trim()} onClick={()=>void enqueueBridgeTask()}>Đưa vào hàng đợi</button>
        </div>
        <div style={{marginTop:16}}>
          <b>Thiết bị đã đăng ký</b>
          {bridgeStatus.devices.length===0?<p className="small muted">Chưa có thiết bị.</p>:<div style={{display:'grid',gap:8,marginTop:8}}>{bridgeStatus.devices.map(d=><div key={d.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8,display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
            <div style={{flex:1,minWidth:180}}><b>{d.label}</b><div className="small muted">Token …{d.token_prefix} · Lần cuối: {d.last_seen_at?new Date(d.last_seen_at).toLocaleString('vi-VN'):'Chưa kết nối'} · {d.revoked_at?'Đã thu hồi':'Đang hoạt động'}</div></div>
            {!d.revoked_at?<button className="btn danger small" disabled={bridgeBusy} onClick={()=>void revokeBridgeDevice(d.id)}>Thu hồi</button>:null}
          </div>)}</div>}
        </div>
        <div style={{marginTop:16}}>
          <b>Hàng đợi gần đây</b>
          {bridgeStatus.jobs.length===0?<p className="small muted">Chưa có công việc.</p>:<div style={{display:'grid',gap:8,marginTop:8}}>{bridgeStatus.jobs.map(j=><div key={j.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8}}>
            <b>{j.status==='queued'?'Đang chờ':j.status==='claimed'?'Đã nhận':j.status==='running'?'Đang chạy':j.status==='success'?'Hoàn tất':j.status==='failure'?'Thất bại':'Đã hủy'}</b>
            <div className="small muted">{new Date(j.created_at).toLocaleString('vi-VN')} · {j.id} · Lần thử {j.attempt_count}/{j.max_attempts}</div>
            {j.result_summary?<pre className="small" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:180,overflow:'auto'}}>{j.result_summary}</pre>:null}
          </div>)}</div>}
        </div>
      </>}
      {bridgeMessage?<p role="status" className="small">{bridgeMessage}</p>:null}
    </div>
    <div style={panel}>
      <b>Ranh giới bảo mật dữ liệu nhà xe</b>
      <ul className="small">
        <li><b>Quản trị nền tảng chỉ hỗ trợ phần kỹ thuật:</b> quét mã nguồn, CI, cấu hình và lỗi kỹ thuật; không truy vấn hoặc đọc dữ liệu nghiệp vụ của bất kỳ nhà xe nào.</li>
        <li>Không xem vé, giao dịch, hành khách, số điện thoại, chuyến, nhân sự, xe, lịch sử nghiệp vụ, tệp hoặc bản sao lưu của nhà xe.</li>
        <li>Không tự sửa, xóa, khôi phục, xuất hoặc đồng bộ dữ liệu nghiệp vụ của nhà xe; không dùng service role để vượt RLS/RBAC.</li>
        <li>Truy vết nghiệp vụ bằng AI và khôi phục dữ liệu bằng AI (nếu được triển khai) chỉ hoạt động trong phiên và quyền của chính nhà xe. Chủ nhà xe hoặc người được ủy quyền kiểm soát việc xem và phê duyệt.</li>
        <li>Quản trị nền tảng chỉ nhận trạng thái kỹ thuật và báo cáo đã ẩn danh/tối thiểu hóa; không nhận payload, nội dung bản ghi hoặc thông tin nhận dạng khách hàng.</li>
        <li>Không tự động hợp nhất mã nguồn hoặc triển khai lên môi trường vận hành thật; không thay đổi dữ liệu trên môi trường vận hành thật.</li>
      </ul>
      <p className="small muted">Phạm vi tự sửa hiện tại là nhánh mã nguồn trên GitHub, quy trình kiểm tra tự động và mã nguồn. Bộ lập lịch kiểm tra mỗi 5 phút theo giờ Việt Nam; chỉ chạy khi bật, đúng ngày và khung giờ. Mỗi lượt xử lý tối đa 3 nhánh đủ điều kiện.</p>
    </div>
    <div style={panel}><div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><b>Lịch sử yêu cầu bảo trì</b><button className="btn small" onClick={()=>void load()}>Làm mới</button></div>
      {runs.length===0?<p className="small muted">Chưa có yêu cầu bảo trì.</p>:<div style={{display:'grid',gap:8,marginTop:10}}>{runs.map(r=><div key={r.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8}}><b>{r.mode==='manual'?'Chạy thủ công':'Theo lịch'} · {r.status==='running'?'Đang chạy':r.status==='completed'?'Hoàn tất':r.status==='failed'?'Thất bại':r.status==='cancelled'?'Đã hủy':r.status}</b><div className="small muted">{new Date(r.requested_at).toLocaleString('vi-VN')} · {r.id}</div></div>)}</div>}
    </div>
    {message?<p role="status" className="small">{message}</p>:null}
  </section>;
}
