import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { rpc, supabase } from '../lib/supabase';
import { GoldMinerWorkforce, type GoldMinerWorker } from './GoldMinerWorkforce';
import { formatPlatformError, platformStatusLabel } from '../lib/platformLocale';
import {
  addSavedPrompt, createModuleTaskId, DEFAULT_MODULE_TASK_PROMPT, mapOpenCodeTaskStatus,
  MODULE_TASK_DEPTH_OPTIONS, MODULE_TASK_OPTIONS, normalizeSavedPrompts, OPENCODE_MODULE_TASK_KIND,
  openCodeTaskStatusLabel, readModuleRunDetails, SAVED_PROMPTS_STORAGE_KEY, validateOpenCodeTaskForm,
  type ModuleTaskDepth,
} from '../lib/opencodeModuleTask';

type Settings = {
  enabled: boolean; schedule_mode: 'manual'|'recurring'|'date_range';
  start_time: string; end_time: string; weekdays: number[];
  date_from: string|null; date_to: string|null; selected_dates: string[];
  timezone: string; stop_requested: boolean;
};
type Run = { id:string; requested_at:string; status:string; mode:string; details:Record<string,unknown> };
const DEFAULT: Settings = { enabled:false,schedule_mode:'manual',start_time:'00:00',end_time:'05:00',weekdays:[0,1,2,3,4,5,6],date_from:null,date_to:null,selected_dates:[],timezone:'Asia/Ho_Chi_Minh',stop_requested:false };
const DAYS = ['CN','T2','T3','T4','T5','T6','T7'];
const field: CSSProperties = { padding:'9px 10px', border:'1px solid var(--line)', borderRadius:8, background:'var(--surface)', color:'var(--text)', minWidth:0 };
const panel: React.CSSProperties = { border:'1px solid var(--line)', borderRadius:12, padding:16, background:'var(--surface)', marginBottom:14 };
function loadSavedPrompts(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_PROMPTS_STORAGE_KEY);
    return raw ? normalizeSavedPrompts(JSON.parse(raw)) : [];
  } catch { return []; }
}
function persistSavedPrompts(list: string[]) {
  try { localStorage.setItem(SAVED_PROMPTS_STORAGE_KEY, JSON.stringify(list)); } catch { /* trình duyệt không cho lưu cục bộ: bỏ qua, không chặn giao việc */ }
}
export function SuperAdminSelfHealing() {
  const [settings,setSettings] = useState<Settings>(DEFAULT);
  const [runs,setRuns] = useState<Run[]>([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [datesText,setDatesText] = useState('');
  const [openCodeModule,setOpenCodeModule] = useState('');
  const [openCodePrompt,setOpenCodePrompt] = useState(DEFAULT_MODULE_TASK_PROMPT);
  const [openCodeDepth,setOpenCodeDepth] = useState<ModuleTaskDepth>('quick');
  const [openCodeBranchStrategy] = useState<'new_branch'>('new_branch');
  const [assigning,setAssigning] = useState(false);
  const [assignMessage,setAssignMessage] = useState('');
  const [pendingTaskId,setPendingTaskId] = useState('');
  const [lastAssigned,setLastAssigned] = useState<{task_id:string;run_id:string;issue_url:string|null;issue_number:number|null}|null>(null);
  const [savedPrompts,setSavedPrompts] = useState<string[]>(loadSavedPrompts);
  const [savedPromptChoice,setSavedPromptChoice] = useState('');
  const load = useCallback(async () => {
    const [s,r] = await Promise.all([
      rpc<Settings>('platform_self_heal_settings_get'),
      rpc<Run[]>('platform_self_heal_runs_list'),
    ]);
    setSettings({...DEFAULT,...s});
    setDatesText((s.selected_dates ?? []).join(', '));
    const currentRuns = r ?? [];
    const needsRefresh = (x:Run) => ['queued','dispatching','running'].includes(x.status)
      && (x.status==='running' || x.details?.kind===OPENCODE_MODULE_TASK_KIND);
    await Promise.all(currentRuns.filter(needsRefresh).map(async x=>{
      const refreshAction = x.details?.kind===OPENCODE_MODULE_TASK_KIND ? 'module_task_status' : 'status';
      await supabase.functions.invoke('platform-self-heal',{body:{action:refreshAction,run_id:x.id}}).catch(()=>undefined);
    }));
    const refreshed = currentRuns.some(needsRefresh) ? await rpc<Run[]>('platform_self_heal_runs_list') : currentRuns;
    setRuns(refreshed ?? []);
  },[]);
  useEffect(()=>{ void load().catch(e=>setMessage(formatPlatformError(e))).finally(()=>setLoading(false)); },[load]);
  const workforceWorkers: GoldMinerWorker[] = runs.flatMap(run => {
    const workers = Array.isArray(run.details?.worker_runs) ? run.details.worker_runs as Array<GoldMinerWorker & {id?:number}> : [];
    return workers.map(worker => ({ ...worker, runId: String(worker.id ?? run.id), branch: worker.branch ?? undefined }));
  });
  const update = (patch:Partial<Settings>) => setSettings(v=>({...v,...patch}));
  const moduleRuns = runs.filter(r=>r.details?.kind===OPENCODE_MODULE_TASK_KIND);
  const maintenanceRuns = runs.filter(r=>r.details?.kind!==OPENCODE_MODULE_TASK_KIND);
  const invalidatePendingTask = () => { if(pendingTaskId) setPendingTaskId(''); };
  function saveCurrentPrompt() {
    const next = addSavedPrompt(savedPrompts, openCodePrompt);
    setSavedPrompts(next);
    persistSavedPrompts(next);
    setAssignMessage(next[0]===openCodePrompt.trim() ? 'Đã lưu prompt vào danh sách tái sử dụng trên trình duyệt này.' : 'Prompt chưa đủ nội dung để lưu.');
  }
  async function assignOpenCodeTask() {
    if(assigning) return;
    const validation = validateOpenCodeTaskForm({
      moduleCode: openCodeModule, prompt: openCodePrompt,
      depth: openCodeDepth, branchStrategy: openCodeBranchStrategy,
    });
    if(!validation.ok) { setAssignMessage(validation.error); return; }
    const taskId = pendingTaskId || createModuleTaskId();
    setPendingTaskId(taskId);
    setAssigning(true); setAssignMessage('');
    try {
      const {data,error} = await supabase.functions.invoke('platform-self-heal',{body:{
        action:'module_task_dispatch', task_id: taskId,
        module_code: validation.value.moduleCode, prompt: validation.value.prompt,
        depth: validation.value.depth, branch_strategy: validation.value.branchStrategy,
      }});
      if(error) {
        const context = (error as { context?: { json?: () => Promise<unknown> } }).context;
        const payload = context?.json ? await context.json().catch(()=>null) : null;
        const serverMessage = payload && typeof payload==='object' && 'error' in payload && typeof (payload as {error:unknown}).error==='string'
          ? (payload as {error:string}).error : null;
        throw new Error(serverMessage ?? error.message);
      }
      if(data?.error) throw new Error(String(data.error));
      const assigned = {
        task_id: String(data?.task_id ?? taskId),
        run_id: String(data?.run_id ?? ''),
        issue_url: typeof data?.issue_url==='string' ? data.issue_url : null,
        issue_number: typeof data?.issue_number==='number' ? data.issue_number : null,
      };
      setLastAssigned(assigned);
      setAssignMessage(data?.deduplicated
        ? 'Task này đã được giao trước đó, hệ thống không tạo việc trùng.'
        : 'Đã giao việc cho OpenCode và được ghi nhận bởi máy chủ.');
      await load();
    } catch(e) { setAssignMessage(formatPlatformError(e)); }
    finally { setAssigning(false); }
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
      <b>Giao việc cho OpenCode</b>
      <p className="small muted" style={{marginTop:6}}>Quản trị viên chọn module, dán prompt, chọn độ sâu quét và nhấn nút giao việc. Việc được gửi qua máy chủ đã xác thực Super Admin; OpenCode sửa trên nhánh riêng và trả kết quả bằng Draft PR. Không có tiến độ giả lập: trạng thái chỉ thay đổi khi có bằng chứng từ GitHub.</p>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12}}>
        <label>Module<select style={{...field,width:'100%',display:'block',marginTop:5}} value={openCodeModule} disabled={assigning} onChange={e=>{setOpenCodeModule(e.target.value);invalidatePendingTask();}}>
          <option value="">Chọn module…</option>
          {MODULE_TASK_OPTIONS.map(o=><option key={o.code} value={o.code}>{o.code} — {o.name}</option>)}
        </select></label>
        <label>Độ sâu quét<select style={{...field,width:'100%',display:'block',marginTop:5}} value={openCodeDepth} disabled={assigning} onChange={e=>{setOpenCodeDepth(e.target.value as ModuleTaskDepth);invalidatePendingTask();}}>
          {MODULE_TASK_DEPTH_OPTIONS.map(o=><option key={o.code} value={o.code}>{o.label}</option>)}
        </select></label>
      </div>
      <fieldset style={{border:'1px solid var(--line)',borderRadius:8,margin:'12px 0 0',padding:'10px 12px'}}>
        <legend className="small" style={{fontWeight:700}}>Cách tạo nhánh</legend>
        <label style={{display:'flex',gap:8,alignItems:'flex-start'}}><input type="radio" name="opencode-branch" checked={openCodeBranchStrategy==='new_branch'} readOnly disabled={assigning}/><span>Tạo nhánh riêng cho task này (nhánh theo issue, trả kết quả bằng Draft PR)</span></label>
        <label className="muted" style={{display:'flex',gap:8,alignItems:'flex-start',marginTop:6}}><input type="radio" name="opencode-branch" disabled/><span>Tiếp tục nhánh công việc hiện tại — chưa khả dụng vì hệ thống chưa chứng minh được nhánh an toàn để tiếp tục, nên không được chọn.</span></label>
      </fieldset>
      <label style={{display:'block',marginTop:12}}>Prompt giao việc
        <textarea style={{...field,width:'100%',display:'block',marginTop:5,minHeight:150}} value={openCodePrompt} disabled={assigning} onChange={e=>{setOpenCodePrompt(e.target.value);invalidatePendingTask();}} placeholder="Dán nội dung yêu cầu dài tại đây…"/>
      </label>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'end',marginTop:10}}>
        <label style={{flex:'1 1 260px'}}>Prompt đã lưu trên trình duyệt này
          <select style={{...field,width:'100%',display:'block',marginTop:5}} value={savedPromptChoice} disabled={assigning || savedPrompts.length===0} onChange={e=>{setSavedPromptChoice(e.target.value); if(e.target.value){setOpenCodePrompt(e.target.value);invalidatePendingTask();}}}>
            <option value="">{savedPrompts.length===0?'Chưa có prompt đã lưu':'Chọn prompt để tái sử dụng…'}</option>
            {savedPrompts.map((p,i)=><option key={i} value={p}>{p.slice(0,80)}{p.length>80?'…':''}</option>)}
          </select>
        </label>
        <button className="btn" disabled={assigning} onClick={saveCurrentPrompt}>Lưu prompt hiện tại</button>
      </div>
      {settings.stop_requested?<p role="alert" className="small">Đang khóa dừng khẩn cấp; không giao được việc mới cho OpenCode.</p>:null}
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:14,alignItems:'center'}}>
        <button className="btn primary" disabled={assigning || settings.stop_requested} onClick={()=>void assignOpenCodeTask()}>{assigning?'Đang giao việc…':'Giao việc cho OpenCode'}</button>
        <span className="small muted">Bấm nhiều lần hoặc gửi lại cùng nội dung không tạo việc trùng.</span>
      </div>
      {assignMessage?<p role="status" className="small" style={{marginTop:10}}>{assignMessage}</p>:null}
      {lastAssigned?.issue_url?<p className="small" style={{marginTop:6}}>Task: {lastAssigned.task_id} · Theo dõi: <a href={lastAssigned.issue_url} target="_blank" rel="noreferrer">{lastAssigned.issue_number?`Issue #${lastAssigned.issue_number}`:'Issue giao việc'}</a></p>:null}
      <div style={{marginTop:16}}>
        <b>Lịch sử task OpenCode đã giao</b>
        {moduleRuns.length===0?<p className="small muted" style={{marginTop:6}}>Chưa có task OpenCode nào được giao từ màn hình này.</p>:<div style={{display:'grid',gap:8,marginTop:10}}>{moduleRuns.map(r=>{
          const d = readModuleRunDetails(r.details);
          const st = mapOpenCodeTaskStatus(r.status, r.details);
          return <div key={r.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8}}>
            <b>{d.moduleCode?`${d.moduleCode} — ${d.moduleName}`:'Module chưa rõ'} · {openCodeTaskStatusLabel(st)}</b>
            <div className="small muted">{new Date(r.requested_at).toLocaleString('vi-VN')} · {r.id}</div>
            {d.prompt?<div className="small" style={{marginTop:4}}>{d.prompt.slice(0,180)}{d.prompt.length>180?'…':''}</div>:null}
            {d.error?<div className="small" style={{marginTop:4}}>{d.error}</div>:null}
            <div className="small" style={{marginTop:4}}>
              {d.issueUrl?<a href={d.issueUrl} target="_blank" rel="noreferrer">{d.issueNumber?`Issue #${d.issueNumber}`:'Issue giao việc'}</a>:null}
              {d.issueUrl && d.draftPrUrl?' · ':null}
              {d.draftPrUrl?<a href={d.draftPrUrl} target="_blank" rel="noreferrer">Draft PR</a>:null}
            </div>
          </div>;
        })}</div>}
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
      {maintenanceRuns.length===0?<p className="small muted">Chưa có yêu cầu bảo trì.</p>:<div style={{display:'grid',gap:8,marginTop:10}}>{maintenanceRuns.map(r=>{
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
