import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { rpc, supabase } from '../lib/supabase';
import { GoldMinerWorkforce, type GoldMinerWorker } from './GoldMinerWorkforce';
import { formatPlatformError, platformStatusLabel } from '../lib/platformLocale';

type Settings = {
  enabled: boolean; schedule_mode: 'manual'|'recurring'|'date_range';
  start_time: string; end_time: string; weekdays: number[];
  date_from: string|null; date_to: string|null; selected_dates: string[];
  timezone: string; stop_requested: boolean;
};
type Run = { id:string; requested_at:string; status:string; mode:string; details:Record<string,unknown> };
const DEFAULT: Settings = { enabled:false,schedule_mode:'manual',start_time:'00:00',end_time:'05:00',weekdays:[0,1,2,3,4,5,6],date_from:null,date_to:null,selected_dates:[],timezone:'Asia/Ho_Chi_Minh',stop_requested:false };
const DAYS = ['CN','T2','T3','T4','T5','T6','T7'];
const SA09_TASK_PROMPT = `TRA SOÁT & SỬA LỖI SÂU SA09 – SUPER ADMIN MIGRATION

Kiểm tra toàn bộ module SA09, truy nguyên nguyên nhân gốc và sửa triệt để:
- Rà soát giao diện, RPC, Edge Function, database và phân quyền.
- Chặn vượt bước, bỏ qua quy trình, xác nhận hoàn tất giả.
- Bắt buộc bằng chứng xác thực cho Backup, Migration, Testing, Cutover và Rollback.
- Ngăn Super Admin tự phê duyệt Cutover.
- Bổ sung audit log và kiểm thử các tình huống vượt quyền.
- Chỉ sửa đúng module SA09, tạo nhánh và PR riêng.
- Sửa lỗi đến khi kiểm thử liên quan PASS; không chạy lại bước đã PASS nếu không bị ảnh hưởng.

An toàn: Không truy cập Supabase SV1/SV2; không di dời dữ liệu thật, Cutover hoặc Production deploy; không tự cấp quyền Platform Owner; không tự merge. Nếu cần thay đổi quyền nhạy cảm, dừng và báo chủ sở hữu phê duyệt.

Báo cáo: lỗi gốc, nội dung đã sửa, kết quả PASS/FAIL và PR.`;
const field: CSSProperties = { padding:'9px 10px', border:'1px solid var(--line)', borderRadius:8, background:'var(--surface)', color:'var(--text)', minWidth:0 };
const panel: React.CSSProperties = { border:'1px solid var(--line)', borderRadius:12, padding:16, background:'var(--surface)', marginBottom:14 };
export function SuperAdminSelfHealing() {
  const [settings,setSettings] = useState<Settings>(DEFAULT);
  const [runs,setRuns] = useState<Run[]>([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [datesText,setDatesText] = useState('');
  const [taskPrompt,setTaskPrompt] = useState(SA09_TASK_PROMPT);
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
  },[]);
  useEffect(()=>{ void load().catch(e=>setMessage(formatPlatformError(e))).finally(()=>setLoading(false)); },[load]);
  const workforceWorkers: GoldMinerWorker[] = runs.flatMap(run => {
    const workers = Array.isArray(run.details?.worker_runs) ? run.details.worker_runs as Array<GoldMinerWorker & {id?:number}> : [];
    return workers.map(worker => ({ ...worker, runId: String(worker.id ?? run.id), branch: worker.branch ?? undefined }));
  });
  const update = (patch:Partial<Settings>) => setSettings(v=>({...v,...patch}));
  async function copyTaskPrompt() {
    try {
      await navigator.clipboard.writeText(taskPrompt);
      setMessage('Đã sao chép prompt SA09. Dán nội dung này vào tác vụ OpenCode phù hợp.');
    } catch {
      setMessage('Không thể truy cập clipboard trên thiết bị này. Hãy chọn toàn bộ nội dung trong khung prompt và sao chép thủ công.');
    }
  }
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
    } catch(e) { setMessage(formatPlatformError(e)); }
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
    catch(e){setMessage(formatPlatformError(e));} finally{setBusy(false);}
  }
  async function runSourceScan(depth:'quick'|'deep') {
    setBusy(true);setMessage('');
    try {
      const id=await rpc<string>('platform_self_heal_run_now');
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'scan',run_id:id,depth}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      const scan=data?.scan;
      const summary=scan?.summary;
      setMessage(scan
        ? `Quét ${depth==='quick'?'nhanh':'sâu'}: ${summary?.total ?? 0} phát hiện (nghiêm trọng: ${summary?.critical ?? 0}, cao: ${summary?.high ?? 0}, trung bình: ${summary?.medium ?? 0}); ${scan.complete?'phạm vi quét hoàn tất':'kết quả chưa đầy đủ'}.`
        : 'Lượt quét đã kết thúc nhưng chưa có báo cáo chi tiết.');
      await load();
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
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
    catch(e){setMessage(formatPlatformError(e));} finally{setBusy(false);}
  }
  if(loading) return <section><h2>Tự phát hiện và khắc phục lỗi bằng AI – Bảo trì thông minh</h2><p>Đang tải cấu hình…</p></section>;
  return <section>
    <GoldMinerWorkforce workers={workforceWorkers} />
    <div style={panel}>
      <div style={{display:'flex',gap:10,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}>
        <div><b>Khung giao việc OpenCode</b><p className="small muted" style={{margin:'4px 0 0'}}>Prompt SA09 đã được chuẩn bị sẵn. Có thể chỉnh sửa trước khi sao chép.</p></div>
        <button className="btn primary" type="button" onClick={()=>void copyTaskPrompt()}>Sao chép prompt</button>
      </div>
      <label style={{display:'block',marginTop:10}}>Nội dung nhiệm vụ
        <textarea aria-label="Prompt giao việc OpenCode cho SA09" rows={12} value={taskPrompt} onChange={e=>setTaskPrompt(e.target.value)} style={{...field,width:'100%',display:'block',marginTop:5,fontFamily:'ui-monospace, SFMono-Regular, Menlo, monospace',fontSize:12,lineHeight:1.5,resize:'vertical'}} />
      </label>
      <p className="small muted" style={{marginBottom:0}}>Lưu ý: khung này chuẩn bị và sao chép prompt; luồng OpenCode hiện có chỉ tự dispatch khi phát hiện nhánh có CI thất bại, chưa nhận prompt tùy chỉnh trực tiếp.</p>
    </div>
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
        <button className="btn" disabled={busy || settings.stop_requested} onClick={()=>void runSourceScan('quick')}>Quét nhanh mã nguồn</button>
        <button className="btn" disabled={busy || settings.stop_requested} onClick={()=>void runSourceScan('deep')}>Quét sâu mã nguồn</button>
        <button className="btn" disabled={busy || settings.stop_requested} onClick={()=>void runNow()}>Quét CI và giao việc sửa lỗi</button>
        <button className="btn danger" disabled={busy} onClick={()=>void stop()}>Dừng khẩn cấp</button>
      </div>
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
      {runs.length===0?<p className="small muted">Chưa có yêu cầu bảo trì.</p>:<div style={{display:'grid',gap:8,marginTop:10}}>{runs.map(r=>{
        const scan=r.details?.scan as {scan_id?:string;commit_sha?:string;depth?:string;complete?:boolean;summary?:{total?:number;critical?:number;high?:number;medium?:number};coverage?:{source_files_scanned?:number;source_files_eligible?:number;dependency_advisories?:string;runtime_health?:string};comparison?:{status?:string;counts?:{new?:number;resolved?:number;persistent?:number};baseline_commit_sha?:string|null};findings?:Array<{id:string;severity:string;path:string;line:number;message:string}>}|undefined;
        return <div key={r.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8}}>
          <b>{r.mode==='manual'?'Chạy thủ công':'Theo lịch'} · {platformStatusLabel(r.status)}</b>
          <div className="small muted">{new Date(r.requested_at).toLocaleString('vi-VN')} · {r.id}</div>
          {scan?<div className="small" style={{marginTop:8}}>
            <div>Quét {scan.depth==='deep'?'sâu':'nhanh'} · {scan.complete?'Đủ phạm vi':'Chưa đủ phạm vi'} · {scan.coverage?.source_files_scanned??0}/{scan.coverage?.source_files_eligible??0} tệp nguồn</div>
            <div>Phát hiện: {scan.summary?.total??0} · Critical {scan.summary?.critical??0} · High {scan.summary?.high??0} · Medium {scan.summary?.medium??0}</div>
            {scan.comparison?.status==='compared'&&scan.comparison.counts?<div>Đối chiếu lượt trước: mới {scan.comparison.counts.new??0} · đã hết {scan.comparison.counts.resolved??0} · còn lại {scan.comparison.counts.persistent??0}</div>:null}
            {scan.comparison?.status==='first_complete_scan'?<div className="muted">Đây là lượt quét đầy đủ đầu tiên; chưa có dữ liệu nền để đối chiếu.</div>:null}
            {scan.comparison?.status==='incomplete_current_scan'?<div className="muted">Không kết luận phát hiện mới/đã hết vì lượt quét hiện tại chưa đủ phạm vi.</div>:null}
            {scan.comparison?.status==='unavailable'?<div className="muted">Không đọc được lịch sử để đối chiếu; kết quả quét vẫn được lưu riêng.</div>:null}
            <div className="muted">Commit: {scan.commit_sha?.slice(0,12)??'không rõ'} · Scan ID: {scan.scan_id??r.id}</div>
            <div className="muted">Dependabot: {scan.coverage?.dependency_advisories??'không rõ'} · Runtime Production: không quét</div>
            {scan.findings?.slice(0,5).map(f=><div key={f.id} style={{marginTop:4}}>[{f.severity.toUpperCase()}] {f.path}:{f.line} — {f.message}</div>)}
            {(scan.findings?.length??0)>5?<div className="muted">Còn {(scan.findings?.length??0)-5} phát hiện khác.</div>:null}
          </div>:null}
        </div>;
      })}</div>}
    </div>
    {message?<p role="status" className="small">{message}</p>:null}
  </section>;
}
