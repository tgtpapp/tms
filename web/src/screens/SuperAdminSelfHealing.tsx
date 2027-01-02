import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { rpc, supabase } from '../lib/supabase';
import { fetchSelfHealRepairHistory, type SelfHealRepairHistory } from '../lib/selfHealRepairHistory';
import type { GoldMinerWorker } from './GoldMinerWorkforce';
import { SelfHealingModeShowcase } from './SelfHealingModeShowcase';
import { formatPlatformError, platformStatusLabel } from '../lib/platformLocale';
import { canDispatchOpenCodeModule, defaultOpenCodePrompt, OPENCODE_MODULE_PROMPTS, SUPER_ADMIN_MODULE_IDS, TMS_MODULE_IDS, type OpenCodeModuleId } from '../lib/opencodeTaskPrompts';
import { addSavedPrompt, createModuleTaskId, DEFAULT_MODULE_TASK_PROMPT, MODULE_TASK_DEPTH_OPTIONS, normalizeSavedPrompts, openCodeTaskStatusLabel, SAVED_PROMPTS_STORAGE_KEY, validateOpenCodeTaskForm, type ModuleTaskDepth, type OpenCodeTaskStatus as ModuleTaskUiStatus } from '../lib/opencodeModuleTask';
import { resumeDepthForPartialScan, selfHealingActivityLabel, shouldResumePartialScanInNewRun } from '../lib/selfHealingScan';

type Settings = {
  enabled: boolean; schedule_mode: 'manual'|'recurring'|'date_range';
  start_time: string; end_time: string; weekdays: number[];
  date_from: string|null; date_to: string|null; selected_dates: string[];
  timezone: string; stop_requested: boolean;
  max_repair_rounds: number; max_run_minutes: number;
  max_concurrent_branches: number; max_concurrent_opencode_runs: number;
  repair_scope: 'source_ci'|'source_only'|'ci_only';
};
type Run = { id:string; requested_at:string; status:string; mode:string; details:Record<string,unknown> };
type OpenCodeTask = { task_id:string; issue_number:number; issue_url:string; workflow_url?:string; status:string };
const OPENCODE_STATUS_LABELS: Record<string,string> = { queued:'Đang chờ workflow', running:'Đang chạy', completed:'Hoàn tất (Draft PR đã tạo nếu có thay đổi)', failed:'Thất bại', blocked:'Bị dừng/hủy', unknown:'Chưa xác minh được run' };
// 'unknown' vẫn poll: run vừa dispatch có thể chưa kịp hiện trong danh sách tra cứu (§31).
const OPENCODE_ACTIVE = ['queued','running','unknown'];
const DEFAULT: Settings = { enabled:false,schedule_mode:'manual',start_time:'00:00',end_time:'05:00',weekdays:[0,1,2,3,4,5,6],date_from:null,date_to:null,selected_dates:[],timezone:'Asia/Ho_Chi_Minh',stop_requested:false,max_repair_rounds:3,max_run_minutes:30,max_concurrent_branches:3,max_concurrent_opencode_runs:1,repair_scope:'source_ci' };
const DAYS = ['CN','T2','T3','T4','T5','T6','T7'];
const field: CSSProperties = { padding:'9px 10px', border:'1px solid var(--line)', borderRadius:8, background:'var(--surface)', color:'var(--text)', minWidth:0 };
const panel: React.CSSProperties = { border:'1px solid var(--line)', borderRadius:12, padding:16, background:'var(--surface)', marginBottom:14 };
export function SuperAdminSelfHealing() {
  const [settings,setSettings] = useState<Settings>(DEFAULT);
  const [runs,setRuns] = useState<Run[]>([]);
  const [repairHistory,setRepairHistory] = useState<SelfHealRepairHistory[]>([]);
  const [workerActivity,setWorkerActivity] = useState<GoldMinerWorker[]>([]);
  const [workerActivityError,setWorkerActivityError] = useState<string|null>(null);
  const [workerStatusError,setWorkerStatusError] = useState<string|null>(null);
  const [workerActivityFetchedAt,setWorkerActivityFetchedAt] = useState<string|null>(null);
  const workerRefreshInFlight = useRef(false);
  const workerDetailOffset = useRef(0);
  const statusRefreshInFlight = useRef(false);
  const statusRefreshAt = useRef(0);
  const statusRefreshCursor = useRef(0);
  const refreshWorkerActivity = useCallback(async () => {
    if(workerRefreshInFlight.current) return;
    workerRefreshInFlight.current = true;
    try {
      const {data,error} = await supabase.functions.invoke('platform-self-heal',{body:{action:'worker_activity',detail_offset:workerDetailOffset.current}});
      if(error || data?.error) {
        let detail = String(data?.error ?? error?.message ?? 'Không đọc được trạng thái worker.');
        if(error) {
          try {
            const context = (error as {context?:{clone?:()=>Response;json?:()=>Promise<unknown>}}).context;
            const response = context?.clone?.() ?? context;
            const payload = await response?.json?.();
            if(payload && typeof payload==='object' && 'error' in payload && typeof (payload as {error?:unknown}).error==='string') detail = String((payload as {error:string}).error);
          } catch { /* giữ lỗi SDK nếu không đọc được response JSON */ }
        }
        setWorkerActivityError(detail);
        return;
      }
      setWorkerActivity(Array.isArray(data?.workers) ? data.workers as GoldMinerWorker[] : []);
      if(Number.isInteger(data?.next_detail_offset)) workerDetailOffset.current = Number(data.next_detail_offset);
      setWorkerActivityFetchedAt(typeof data?.fetched_at === 'string' ? data.fetched_at : new Date().toISOString());
      setWorkerActivityError(null);
    } finally {
      workerRefreshInFlight.current = false;
    }
  },[]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [stopBusy,setStopBusy] = useState(false);
  const [scanActivity,setScanActivity] = useState<string|null>(null);
  const [message,setMessage] = useState('');
  const [datesText,setDatesText] = useState('');
  const [selectedTaskModule,setSelectedTaskModule] = useState<OpenCodeModuleId|'SYSTEM'>('SA05');
  const [taskPrompt,setTaskPrompt] = useState<string>(() => defaultOpenCodePrompt('SA05'));
  const [taskDepth,setTaskDepth] = useState<ModuleTaskDepth>('deep');
  const [opencodeTask,setOpencodeTask] = useState<OpenCodeTask|null>(null);
  const [moduleTask,setModuleTask] = useState<{task_id:string;run_id?:string;status:string;error?:string;issue_url?:string;draft_pr_url?:string}|null>(null);
  const [savedPrompts,setSavedPrompts] = useState<string[]>(() => { try { return normalizeSavedPrompts(JSON.parse(window.localStorage.getItem(SAVED_PROMPTS_STORAGE_KEY) ?? '[]')); } catch { return []; } });
  const load = useCallback(async () => {
    const [s,r,h] = await Promise.all([
      rpc<Settings>('platform_self_heal_settings_get'),
      rpc<Run[]>('platform_self_heal_runs_list'),
      fetchSelfHealRepairHistory(rpc,50,0),
    ]);
    setSettings({...DEFAULT,...s});
    setDatesText((s.selected_dates ?? []).join(', '));
    const currentRuns = r ?? [];
    const activeRuns = currentRuns.filter(x=>['queued','dispatching','running'].includes(x.status));
    // Bound GitHub status checks: at most three runs every 30s, round-robin.
    let attemptedStatusRefresh = false;
    if(activeRuns.length && !statusRefreshInFlight.current && Date.now()-statusRefreshAt.current>=30_000) {
      statusRefreshInFlight.current = true;
      statusRefreshAt.current = Date.now();
      const start = statusRefreshCursor.current % activeRuns.length;
      const statusBatch = [...activeRuns.slice(start),...activeRuns.slice(0,start)].slice(0,3);
      statusRefreshCursor.current = (start + statusBatch.length) % activeRuns.length;
      attemptedStatusRefresh = true;
      try {
        const results = await Promise.all(statusBatch.map(run=>supabase.functions.invoke('platform-self-heal',{body:{action:'status',run_id:run.id}})));
        const failed = results.find(result=>result.error || result.data?.error);
        if(failed) {
          let detail = String(failed.data?.error ?? failed.error?.message ?? 'Không đồng bộ được trạng thái worker.');
          if(failed.error) {
            try {
              const context = (failed.error as {context?:{clone?:()=>Response;json?:()=>Promise<unknown>}}).context;
              const response = context?.clone?.() ?? context;
              const payload = await response?.json?.();
              if(payload && typeof payload==='object' && 'error' in payload && typeof (payload as {error?:unknown}).error==='string') detail = String((payload as {error:string}).error);
            } catch { /* giữ lỗi SDK nếu không đọc được response JSON */ }
          }
          setWorkerStatusError('Đồng bộ run Self-Healing: '+detail);
        } else {
          setWorkerStatusError(null);
        }
      } finally { statusRefreshInFlight.current = false; }
    }
    const refreshed = attemptedStatusRefresh ? await rpc<Run[]>('platform_self_heal_runs_list') : currentRuns;
    setRuns((refreshed ?? []).filter(x=>['queued','dispatching','running'].includes(x.status)));
    setRepairHistory(h ?? []);
  },[]);
  useEffect(()=>{ void load().catch(e=>setMessage(formatPlatformError(e))).finally(()=>setLoading(false)); },[load]);
  useEffect(()=>{
    // Terminal runs are compacted asynchronously by the one-minute DB cleanup job.
    // Refresh the durable repair history independently after a run leaves the live queue.
    const timer=window.setInterval(()=>{
      void fetchSelfHealRepairHistory(rpc,50,0)
        .then(rows=>setRepairHistory(rows??[]))
        .catch(()=>undefined);
    },30000);
    return ()=>window.clearInterval(timer);
  },[]);
  useEffect(()=>{
    // Poll worker telemetry independently from the bounded legacy status refresh.
    // Start immediately, then every 30s; the in-flight guard prevents overlap.
    void refreshWorkerActivity().catch(e=>setWorkerActivityError(String(e)));
    const timer = window.setInterval(()=>{ void refreshWorkerActivity().catch(e=>setWorkerActivityError(String(e))); },30000);
    return ()=>window.clearInterval(timer);
  },[refreshWorkerActivity]);
  useEffect(()=>{
    const active = runs.some(r=>['queued','dispatching','running'].includes(r.status));
    if(!active) return;
    const timer = window.setInterval(()=>{ void load().catch(e=>setMessage(formatPlatformError(e))); },30000);
    return ()=>window.clearInterval(timer);
  },[runs,load]);
  const legacyWorkers: GoldMinerWorker[] = runs.flatMap(run => {
    const workers = Array.isArray(run.details?.worker_runs) ? run.details.worker_runs as Array<GoldMinerWorker & {id?:number}> : [];
    return workers.map(worker => ({ ...worker, runId: String(worker.id ?? run.id), branch: worker.branch ?? undefined }));
  });
  const workforceWorkers: GoldMinerWorker[] = [...new Map([...legacyWorkers,...workerActivity].filter(worker=>['queued','in_progress','running'].includes(String(worker.status))).map(worker=>[String(worker.runId??worker.id??worker.title),worker])).values()];
  const workerSyncError = [workerActivityError,workerStatusError].filter(Boolean).join(' · ') || null;
  const update = (patch:Partial<Settings>) => setSettings(v=>({...v,...patch}));
  async function save() {
    setBusy(true);setMessage('');
    try {
      const dates=datesText.split(',').map(x=>x.trim()).filter(Boolean);
      if(dates.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x))) throw new Error('Ngày riêng phải nhập theo định dạng Năm-Tháng-Ngày (YYYY-MM-DD), các ngày cách nhau bằng dấu phẩy.');
      const maxRepairRounds=Math.trunc(Number(settings.max_repair_rounds));
      const maxRunMinutes=Math.trunc(Number(settings.max_run_minutes));
      const maxConcurrentBranches=Math.trunc(Number(settings.max_concurrent_branches));
      const maxConcurrentOpenCode=Math.trunc(Number(settings.max_concurrent_opencode_runs));
      if(![maxRepairRounds,maxRunMinutes,maxConcurrentBranches,maxConcurrentOpenCode].every(Number.isFinite)
        || maxRepairRounds<1||maxRepairRounds>5
        || maxRunMinutes<5||maxRunMinutes>35
        || maxConcurrentBranches<1||maxConcurrentBranches>5
        || maxConcurrentOpenCode<1||maxConcurrentOpenCode>3) {
        throw new Error('Giới hạn an toàn không hợp lệ (vòng sửa 1–5, thời gian 5–35 phút, nhánh đồng thời 1–5, OpenCode 1–3).');
      }
      if(!['source_ci','source_only','ci_only'].includes(settings.repair_scope)) throw new Error('Phạm vi sửa không hợp lệ.');
      await rpc('platform_self_heal_settings_save',{
        p_enabled:settings.enabled,p_schedule_mode:settings.schedule_mode,
        p_start_time:settings.start_time,p_end_time:settings.end_time,
        p_weekdays:settings.weekdays,p_date_from:settings.date_from||null,
        p_date_to:settings.date_to||null,p_selected_dates:dates,
        p_max_repair_rounds:maxRepairRounds,p_max_run_minutes:maxRunMinutes,
        p_max_concurrent_branches:maxConcurrentBranches,p_max_concurrent_opencode_runs:maxConcurrentOpenCode,
        p_repair_scope:settings.repair_scope,
      });
      setMessage('Đã lưu cấu hình. Bộ lập lịch chỉ được phép xử lý nhánh đủ điều kiện; nhánh main và môi trường vận hành thật luôn bị loại trừ.');
      await load();
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
  }
  async function runNow() {
    setBusy(true);setScanActivity('ĐANG QUÉT CI / TÌM NHÁNH LỖI');setMessage('');
    try {
      const id=await rpc<string>('platform_self_heal_run_now');
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{run_id:id}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setMessage(data?.dispatched ? 'Đã giao tác tử tự động xử lý '+data.dispatched+' nhánh có CI thất bại.' : (data?.message ?? 'Đã quét các nhánh; không có nhánh nào đủ điều kiện.'));
      await load();
    }
    catch(e){setMessage(formatPlatformError(e));} finally{setScanActivity(null);setBusy(false);}
  }
  const sleep = (ms:number)=>new Promise(resolve=>window.setTimeout(resolve,ms));
  // Quét theo checkpoint (mô hình antivirus): mỗi lần gọi action "scan" chỉ chạy một bước
  // tối đa 45 giây; backend trả `resumable: true` khi chưa đủ coverage. Vòng lặp tự gọi tiếp
  // trên CÙNG run cho đến khi đủ coverage, tạm dừng, hủy, hoặc chạm giới hạn bảo vệ — admin
  // không cần bấm Quét lại nhiều lần. Nếu đóng trình duyệt giữa chừng, cron SA05 tự tiếp tục.
  async function continueSourceScan(id:string, depth:'quick'|'deep', opts?:{forceFresh?:boolean}) {
    setScanActivity('ĐANG QUÉT MÃ NGUỒN');
    let scanSteps=0; let busyRetries=0;
    while (scanSteps<40 && busyRetries<30) {
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'scan',run_id:id,depth,force_fresh:opts?.forceFresh===true}});
      if(error){
        // Lỗi mạng/gateway tạm thời (kể cả timeout giữa bước): tiến độ đã lưu trong
        // checkpoint nên thử lại từ checkpoint thay vì dừng hẳn; quá 3 lần mới báo lỗi.
        busyRetries++;
        if(busyRetries<=3){ setMessage('Kết nối tới tiến trình quét bị gián đoạn; đang thử lại từ checkpoint đã lưu…'); await sleep(5000); continue; }
        throw new Error(error.message);
      }
      if(data?.status==='scan_busy'){ busyRetries++; await sleep(Math.min(Math.max(Number(data.retry_after_ms??5000),500),15000)); continue; }
      scanSteps++;
      const scan=data?.scan;
      const scanned=scan?.coverage?.source_files_scanned ?? scan?.checkpoint?.processed_total ?? 0;
      const eligible=scan?.coverage?.source_files_eligible ?? 0;
      const summary=scan?.summary;
      if(scan?.complete){
        setMessage(`Quét ${depth==='quick'?'nhanh':'sâu'}: ${summary?.total ?? 0} phát hiện (nghiêm trọng: ${summary?.critical ?? 0}, cao: ${summary?.high ?? 0}, trung bình: ${summary?.medium ?? 0}); phạm vi quét hoàn tất (${scanned}/${eligible} tệp).`);
        break;
      }
      if(data?.scan_state==='paused'){
        setMessage(`Quét ${depth==='quick'?'nhanh':'sâu'} đã tạm dừng ở ${scanned}/${eligible} tệp; tiến độ đã lưu trong checkpoint để tiếp tục bằng nút "Tiếp tục quét".`);
        break;
      }
      if(data?.status==='cancelled'){
        setMessage(`Quét ${depth==='quick'?'nhanh':'sâu'} đã bị hủy ở ${scanned}/${eligible} tệp.`);
        break;
      }
      if(data?.resumable===true){
        setMessage(`Đang quét ${depth==='quick'?'nhanh':'sâu'} (tự tiếp tục theo checkpoint): ${scanned}/${eligible} tệp — lượt ${scanSteps}/40.`);
        await sleep(300);
        continue;
      }
      setMessage(data?.error
        ? `Quét ${depth==='quick'?'nhanh':'sâu'} chưa hoàn tất: ${String(data.error)}`
        : `Quét ${depth==='quick'?'nhanh':'sâu'}: ${scanned}/${eligible} tệp; kết quả chưa đầy đủ.`);
      break;
    }
    await load();
  }
  async function runSourceScan(depth:'quick'|'deep') {
    setBusy(true);setMessage('');
    try {
      const id=await rpc<string>('platform_self_heal_run_now');
      await continueSourceScan(id,depth);
    } catch(e) { setMessage(formatPlatformError(e)); await load().catch(()=>undefined); }
    finally { setScanActivity(null);setBusy(false); }
  }
  async function rescanSource(r:Run) {
    const depth=(r.details?.scan_depth==='quick'?'quick':'deep') as 'quick'|'deep';
    setBusy(true);setMessage('');
    try {
      const id=await rpc<string>('platform_self_heal_run_now');
      await continueSourceScan(id,depth,{forceFresh:true});
    } catch(e) { setMessage(formatPlatformError(e)); await load().catch(()=>undefined); }
    finally { setScanActivity(null);setBusy(false); }
  }
  async function pauseSourceScan(runId:string) {
    setBusy(true);setMessage('');
    try {
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'scan_pause',run_id:runId}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setMessage('Đã yêu cầu tạm dừng lượt quét; bước quét đang chạy sẽ dừng ở điểm lưu checkpoint gần nhất rồi giữ tiến độ để tiếp tục sau.');
      await load();
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
  }
  async function resumeSourceScan(r:Run) {
    const scanResult=r.details?.scan as {incomplete_reasons?:string[]}|undefined;
    const depth=resumeDepthForPartialScan(r.details?.scan_depth==='quick'?'quick':'deep',scanResult?.incomplete_reasons??[]);
    setBusy(true);setMessage('');
    try {
      if(shouldResumePartialScanInNewRun(r.status,String(r.details?.scan_state??''))) {
        // A terminal partial run cannot be reopened by scan_resume/executeScanStep.
        // Create a fresh run so the server can adopt a still-valid checkpoint; if
        // quick selection was truncated, upgrade to deep so the missing files enter scope.
        const replacementRunId=await rpc<string>('platform_self_heal_run_now');
        setMessage(depth==='deep' && r.details?.scan_depth==='quick'
          ? 'Đang tạo phiên quét sâu mới để bao phủ toàn bộ mã nguồn…'
          : 'Đang tạo phiên mới và khôi phục checkpoint còn hiệu lực…');
        await continueSourceScan(replacementRunId,depth);
      } else {
        const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'scan_resume',run_id:r.id}});
        if(error) throw new Error(error.message);
        if(data?.error) throw new Error(String(data.error));
        await continueSourceScan(r.id,depth);
      }
    } catch(e) { setMessage(formatPlatformError(e)); await load().catch(()=>undefined); }
    finally { setScanActivity(null);setBusy(false); }
  }
  async function cancelSourceScan(runId:string) {
    setBusy(true);setMessage('');
    try {
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'scan_cancel',run_id:runId}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setMessage('Đã hủy lượt quét; checkpoint giữ trạng thái "cancelled" và lượt quét không tự tiếp tục.');
      await load();
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
  }
  async function stop() {
    setStopBusy(true);setMessage('');
    try {
      await rpc('platform_self_heal_stop');
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'stop'}});
      if(error) throw new Error(error.message);
      update({enabled:false,stop_requested:true});
      // Bằng chứng thực trạng thái: chỉ xác nhận "đã dừng" khi không còn run/slot hoạt động.
      const cancelledCount = data?.cancelled_workers ?? 0;
      const stillActive = (data?.remaining_active_runs ?? []) as Array<{workflow:string;run_id:number}>;
      setMessage(stillActive.length === 0
        ? (cancelledCount ? 'Đã dừng khẩn cấp: hủy '+cancelledCount+' workflow SA05 đang chạy; không còn run hay slot hoạt động (verified).' : 'Đã dừng khẩn cấp: khóa nhận việc mới, không còn run hay slot hoạt động (verified).')
        : 'Đã gửi lệnh dừng và hủy '+cancelledCount+' workflow, nhưng vẫn còn '+stillActive.length+' run chưa kết thúc — dùng "Kiểm chứng dừng" để xác minh lại; worker sẽ tự dừng ở bước kiểm tra kế tiếp.');
      await load();
    }
    catch(e){setMessage(formatPlatformError(e));} finally{setStopBusy(false);}
  }
  async function verifyStop() {
    setStopBusy(true);setMessage('');
    try {
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'stop_status'}});
      if(error) throw new Error(error.message);
      const remaining = (data?.remaining_active_runs ?? []) as Array<{workflow:string;run_id:number}>;
      const slots = data?.active_slots as {branch?:number;opencode?:number}|undefined;
      const cron = data?.cron_health as {healthy?:boolean;last_tick_at?:string|null;age_minutes?:number|null}|undefined;
      const cronNote = !cron ? '' : cron.healthy
        ? ' Cron đang khỏe (tick cuối cách '+ (cron.age_minutes ?? '?') +' phút).'
        : ' CẢNH BÁO: cron không khỏe (tick cuối '+(cron.last_tick_at ?? 'chưa từng')+', cách '+(cron.age_minutes ?? '?')+' phút) — kiểm tra cron platform-self-heal-tick.';
      setMessage(!data?.stop_requested
        ? 'Stop chưa được ghi nhận trong cấu hình.'+cronNote
        : remaining.length===0 && (slots?.branch??0)===0 && (slots?.opencode??0)===0
          ? 'Đã xác minh dừng: 0 workflow SA05 đang chạy, 0 slot hoạt động.'+cronNote
          : 'Chưa dừng hẳn: còn '+remaining.length+' run đang chạy, slot (nhánh: '+(slots?.branch??0)+', OpenCode: '+(slots?.opencode??0)+').'+cronNote);
    }
    catch(e){setMessage(formatPlatformError(e));} finally{setStopBusy(false);}
  }
  function selectTaskModule(moduleId:OpenCodeModuleId|'SYSTEM') {
    setSelectedTaskModule(moduleId);
    setTaskPrompt(moduleId==='SYSTEM' ? DEFAULT_MODULE_TASK_PROMPT : defaultOpenCodePrompt(moduleId));
  }
  const moduleDispatchEnabled = canDispatchOpenCodeModule(selectedTaskModule) || selectedTaskModule==='SYSTEM' || (TMS_MODULE_IDS as readonly string[]).includes(selectedTaskModule);
  function saveTaskPrompt() {
    const next = addSavedPrompt(savedPrompts, taskPrompt);
    setSavedPrompts(next);
    try { window.localStorage.setItem(SAVED_PROMPTS_STORAGE_KEY, JSON.stringify(next)); } catch { /* trình duyệt chặn lưu cục bộ: vẫn giữ trong phiên */ }
    setMessage('Đã lưu prompt vào trình duyệt này để tái sử dụng khi giao việc sau.');
  }
  async function dispatchModuleTask() {
    const validation = validateOpenCodeTaskForm({ moduleCode:selectedTaskModule, prompt:taskPrompt, depth:taskDepth, branchStrategy:'new_branch' });
    if(!validation.ok) { setMessage(validation.error); return; }
    const taskId = createModuleTaskId();
    setBusy(true); setMessage('');
    try {
      const {data,error} = await supabase.functions.invoke('platform-self-heal',{body:{action:'module_task_dispatch',task_id:taskId,module_code:validation.value.moduleCode,prompt:validation.value.prompt,depth:validation.value.depth,branch_strategy:'new_branch'}});
      let payload = (data ?? {}) as {error?:string;run_id?:string;status?:string;issue_url?:string};
      if(error) {
        try { const parsed = await (error as {context?:{json?:()=>Promise<unknown>}}).context?.json?.(); if(parsed && typeof parsed==='object') payload = {...payload, ...(parsed as typeof payload)}; } catch { /* giữ payload hiện có */ }
        if(!payload?.run_id) throw new Error(String(payload?.error ?? error.message));
      }
      setModuleTask({task_id:taskId,run_id:payload.run_id,status:String(payload.status ?? 'blocked'),error:payload.error,issue_url:payload.issue_url});
      setMessage(payload.error ?? 'Đã ghi nhận task OpenCode theo module.');
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
  }
  async function refreshModuleTask() {
    if(!moduleTask?.run_id) return;
    try {
      const {data,error} = await supabase.functions.invoke('platform-self-heal',{body:{action:'module_task_status',run_id:moduleTask.run_id}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setModuleTask(v=>v?{...v,status:String(data.status ?? v.status),error:data.error?String(data.error):v.error,draft_pr_url:data.draft_pr_url?String(data.draft_pr_url):v.draft_pr_url}:v);
    } catch(e) { setMessage(formatPlatformError(e)); }
  }
  async function copyTaskPrompt() {
    try {
      await navigator.clipboard.writeText(taskPrompt);
      setMessage('Đã sao chép prompt ' + selectedTaskModule + '.');
    } catch {
      setMessage('Không thể truy cập clipboard trên thiết bị này. Hãy chọn toàn bộ nội dung trong khung prompt và sao chép thủ công.');
    }
  }
  async function dispatchOpenCodeTask() {
    if(!canDispatchOpenCodeModule(selectedTaskModule)) { await dispatchModuleTask(); return; }
    setBusy(true);setMessage('');
    try {
      const depthLabel = MODULE_TASK_DEPTH_OPTIONS.find(o=>o.code===taskDepth)?.label ?? taskDepth;
      const promptWithDepth = taskPrompt.trim() + '\n\nĐộ sâu quét đã chọn: ' + depthLabel + ' (' + taskDepth + ').';
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'opencode_dispatch',module:selectedTaskModule,prompt:promptWithDepth}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setOpencodeTask({task_id:String(data.task_id),issue_number:Number(data.issue_number),issue_url:String(data.issue_url ?? ''),status:String(data.status ?? 'queued')});
      setMessage('GitHub đã nhận nhiệm vụ SA05. Trạng thái chỉ chuyển sang đang chạy khi workflow OpenCode thật sự khởi động.');
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
  }
  async function refreshOpenCodeTask(issueNumber:number) {
    try {
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'opencode_status',issue_number:issueNumber}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setOpencodeTask(v=>v&&v.issue_number===issueNumber?{...v,status:String(data.status ?? v.status),workflow_url:data.workflow_url?String(data.workflow_url):v.workflow_url}:v);
    } catch(e) { setMessage(formatPlatformError(e)); }
  }
  const activeOpenCodeIssue = opencodeTask && OPENCODE_ACTIVE.includes(opencodeTask.status) ? opencodeTask.issue_number : null;
  useEffect(()=>{
    if(activeOpenCodeIssue===null) return;
    const timer = window.setInterval(()=>{ void refreshOpenCodeTask(activeOpenCodeIssue); },15000);
    return ()=>window.clearInterval(timer);
  },[activeOpenCodeIssue]);
  const scopeAllowsCi = settings.repair_scope === 'source_ci' || settings.repair_scope === 'ci_only';
  const scopeAllowsSourceScan = settings.repair_scope === 'source_ci' || settings.repair_scope === 'source_only';
  if(loading) return <section><h2>Tự phát hiện và khắc phục lỗi bằng AI – Bảo trì thông minh</h2><p>Đang tải cấu hình…</p></section>;
  return <section>
    <SelfHealingModeShowcase workers={workforceWorkers} activityLabel={scanActivity ?? selfHealingActivityLabel(runs) ?? (workerActivity.some(w=>w.status==='in_progress')?'AI WORKER ĐANG THỰC THI':undefined)} workerSyncError={workerSyncError} workerFetchedAt={workerActivityFetchedAt} />
    
    <div style={panel}>
      <div style={{display:'flex',gap:10,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}>
        <div><b>Khung giao việc OpenCode</b><p className="small muted" style={{margin:'4px 0 0'}}>Chọn module để nạp prompt. SA05 và M01–M10/SYSTEM giao qua workflow theo đúng scope đã chọn (validator enforce ownership); SA01–SA04 và SA06–SA10 hiện chỉ sao chép prompt.</p></div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button className="btn" type="button" onClick={()=>void copyTaskPrompt()}>Sao chép prompt</button>
          <button className="btn" type="button" disabled={busy||stopBusy} onClick={saveTaskPrompt}>Lưu prompt</button>
          <button className="btn primary" type="button" disabled={busy||stopBusy||settings.stop_requested||!moduleDispatchEnabled} onClick={()=>void dispatchOpenCodeTask()}>Giao OpenCode</button>
        </div>
      </div>
      <label style={{display:'block',fontWeight:600,marginTop:10}}>Chọn module
        <select aria-label="Chọn module giao việc OpenCode" value={selectedTaskModule} onChange={e=>selectTaskModule(e.target.value as OpenCodeModuleId|'SYSTEM')} style={{...field,width:'100%',display:'block',marginTop:5,fontSize:14}}>
          <optgroup label="TMS – 10 module nghiệp vụ">{TMS_MODULE_IDS.map(id=><option key={id} value={id}>{OPENCODE_MODULE_PROMPTS[id].label}</option>)}<option value="SYSTEM">SYSTEM – Hệ thống dùng chung (lỗi dùng chung/CI/tích hợp)</option></optgroup>
          <optgroup label="Super Admin – 10 module nền tảng">{SUPER_ADMIN_MODULE_IDS.map(id=><option key={id} value={id}>{OPENCODE_MODULE_PROMPTS[id].label}</option>)}</optgroup>
        </select>
      </label>
      <div style={{display:'flex',gap:10,flexWrap:'wrap',marginTop:10}}>
        <label style={{flex:'1 1 220px'}}>Độ sâu quét
          <select aria-label="Độ sâu quét OpenCode" value={taskDepth} onChange={e=>setTaskDepth(e.target.value as ModuleTaskDepth)} style={{...field,width:'100%',display:'block',marginTop:5,fontSize:14}}>{MODULE_TASK_DEPTH_OPTIONS.map(o=><option key={o.code} value={o.code}>{o.label}</option>)}</select>
        </label>
        <label style={{flex:'2 1 260px'}}>Prompt đã lưu trong trình duyệt
          <select aria-label="Prompt đã lưu" value="" onChange={e=>{if(e.target.value) setTaskPrompt(e.target.value);}} style={{...field,width:'100%',display:'block',marginTop:5,fontSize:14}}><option value="">Chọn prompt đã lưu để dùng lại…</option>{savedPrompts.map(p=><option key={p} value={p}>{p.slice(0,80)}</option>)}</select>
        </label>
      </div>
      <p className="small muted" style={{margin:'6px 0 0'}}>Cách tạo nhánh: nhánh riêng mới cho từng task; không tiếp tục nhánh hiện tại và không push vào main.</p>
      <label style={{display:'block',marginTop:10}}>Nội dung nhiệm vụ
        <textarea aria-label="Prompt giao việc OpenCode" rows={12} value={taskPrompt} onChange={e=>setTaskPrompt(e.target.value)} style={{...field,width:'100%',display:'block',marginTop:5,fontFamily:'ui-monospace, SFMono-Regular, Menlo, monospace',fontSize:12,lineHeight:1.5,resize:'vertical'}} />
      </label>
      {!canDispatchOpenCodeModule(selectedTaskModule) && moduleDispatchEnabled?<p className="small muted" style={{marginBottom:0}}>Giao việc sẽ tạo Issue riêng cho module đã chọn và kích hoạt workflow với đúng scope đó; agent sửa sai module sẽ bị validator từ chối và không tạo Draft PR.</p>:null}
      {!moduleDispatchEnabled?<p className="small muted" style={{marginBottom:0}}>Module này chỉ sao chép prompt; nút giao thật chỉ mở cho SA05 và M01–M10/SYSTEM.</p>:null}
      {opencodeTask?<div style={{marginTop:10,padding:10,border:'1px solid var(--line)',borderRadius:8}}>
        <b>Nhiệm vụ OpenCode #{opencodeTask.issue_number}</b>
        <p className="small" style={{margin:'5px 0'}}>Task ID: <code>{opencodeTask.task_id}</code> · Trạng thái: <b>{OPENCODE_STATUS_LABELS[opencodeTask.status] ?? opencodeTask.status}</b></p>
        <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
          {opencodeTask.issue_url?<a href={opencodeTask.issue_url} target="_blank" rel="noreferrer">Issue nhiệm vụ</a>:null}
          {opencodeTask.workflow_url?<a href={opencodeTask.workflow_url} target="_blank" rel="noreferrer">Workflow log</a>:null}
          <button className="btn" type="button" disabled={busy} onClick={()=>void refreshOpenCodeTask(opencodeTask.issue_number)}>Cập nhật trạng thái</button>
        </div>
      </div>:null}
      {moduleTask?<div style={{marginTop:10,padding:10,border:'1px solid var(--line)',borderRadius:8}}>
        <b>Task OpenCode theo module</b>
        <p className="small" style={{margin:'5px 0'}}>Task ID: <code>{moduleTask.task_id}</code>{moduleTask.run_id?<> · Run: <code>{moduleTask.run_id}</code></>:null} · Trạng thái: <b>{(['queued','running','failed','blocked','draft_pr_ready'] as string[]).includes(moduleTask.status)?openCodeTaskStatusLabel(moduleTask.status as ModuleTaskUiStatus):moduleTask.status}</b></p>
        {moduleTask.error?<p className="small" style={{margin:'5px 0'}}>{moduleTask.error}</p>:null}
        <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
          {moduleTask.issue_url?<a href={moduleTask.issue_url} target="_blank" rel="noreferrer">Issue nhiệm vụ</a>:null}
          {moduleTask.draft_pr_url?<a href={moduleTask.draft_pr_url} target="_blank" rel="noreferrer">Draft PR</a>:null}
          <button className="btn" type="button" disabled={busy||!moduleTask.run_id} onClick={()=>void refreshModuleTask()}>Cập nhật trạng thái</button>
        </div>
      </div>:null}
      <p className="small muted" style={{marginBottom:0}}>Trạng thái được đọc từ GitHub Actions thật; không giả lập. Nhiệm vụ không tự merge hoặc deploy Production.</p>
    </div>
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:14}}>
      <div><h2 style={{margin:'0 0 4px'}}>Tự phát hiện và khắc phục lỗi bằng AI – Bảo trì thông minh</h2><p className="muted small" style={{margin:0}}>Tự phục hồi CI trên từng nhánh độc lập; worker OpenCode tạo Draft PR để kiểm thử, không tự merge hoặc deploy Production.</p>
        <p className="small muted" style={{margin:'6px 0 0'}}>Lưu ý: Quét nhanh/sâu mã nguồn chỉ chẩn đoán và lưu báo cáo, không tự sửa code. Muốn giao AI sửa lỗi CI, dùng nút kiểm tra CI bên dưới.</p></div>
      <span style={{marginLeft:'auto',fontWeight:700,color:settings.stop_requested?'var(--danger)':settings.enabled?'var(--success)':'var(--muted)'}}>{settings.stop_requested?'DỪNG KHẨN CẤP':settings.enabled?'ĐANG BẬT':'ĐANG TẮT'}</span>
    </div>
    <div style={panel}>
      <label style={{display:'flex',flexDirection:'row',alignItems:'center',gap:10,fontWeight:700}}>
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
      {settings.schedule_mode==='recurring' ? <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:14}}>{DAYS.map((d,i)=><label key={d} style={{...field,display:'flex',flexDirection:'row',gap:6,alignItems:'center'}}><input type="checkbox" checked={settings.weekdays.includes(i)} onChange={e=>update({weekdays:e.target.checked?[...settings.weekdays,i]:settings.weekdays.filter(x=>x!==i)})}/>{d}</label>)}</div>:null}
      {settings.schedule_mode==='date_range' ? <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12,marginTop:14}}>
        <label>Từ ngày<input type="date" style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.date_from??''} onChange={e=>update({date_from:e.target.value||null})}/></label>
        <label>Đến ngày<input type="date" style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.date_to??''} onChange={e=>update({date_to:e.target.value||null})}/></label>
      </div>:null}
      <label style={{display:'block',marginTop:14}}>Ngày riêng (tùy chọn, nhập nhiều ngày cách nhau bằng dấu phẩy)
        <input style={{...field,width:'100%',display:'block',marginTop:5}} placeholder="2026-12-25, 2026-12-26" value={datesText} onChange={e=>setDatesText(e.target.value)}/>
      </label>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:16}}>
        <button className="btn primary" disabled={busy || stopBusy} onClick={()=>void save()}>{busy?'Đang xử lý…':'Lưu lịch bảo trì'}</button>
        <button className="btn" disabled={busy || stopBusy || settings.stop_requested || !scopeAllowsSourceScan} onClick={()=>void runSourceScan('quick')}>Quét nhanh mã nguồn (chỉ đọc)</button>
        <button className="btn" disabled={busy || stopBusy || settings.stop_requested || !scopeAllowsSourceScan} onClick={()=>void runSourceScan('deep')}>Quét sâu mã nguồn (chỉ đọc)</button>
        <button className="btn" disabled={busy || stopBusy || settings.stop_requested || !scopeAllowsCi} onClick={()=>void runNow()}>Kiểm tra CI và giao OpenCode sửa</button>
        <button className="btn danger" disabled={stopBusy} onClick={()=>void stop()}>{stopBusy?'Đang dừng…':'Dừng khẩn cấp'}</button>
        <button className="btn danger" disabled={stopBusy} onClick={()=>void verifyStop()}>Kiểm chứng dừng</button>
      </div>
    </div>
    <div style={panel}>
      <b>Giới hạn an toàn &amp; phạm vi tự sửa</b>
      <p className="small muted" style={{marginTop:4}}>Các giới hạn này cấu hình được và được ép buộc cả ở bộ điều phối lẫn worker (CLAUDE.md §20.5). Mặc định giới hạn thấp; tăng lên chỉ khi có phê duyệt.</p>
      <label style={{display:'block',fontWeight:600,marginTop:12}}>Phạm vi được phép
        <select aria-label="Chọn phạm vi tự sửa" value={settings.repair_scope} onChange={e=>update({repair_scope:e.target.value as Settings['repair_scope']})} style={{...field,width:'100%',display:'block',marginTop:5,fontSize:14}}>
          <option value="source_ci">Quét mã nguồn + Sửa CI (mặc định)</option>
          <option value="source_only">Chỉ quét mã nguồn (chẩn đoán, không giao sửa)</option>
          <option value="ci_only">Chỉ giao sửa CI (không quét mã nguồn)</option>
        </select>
      </label>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:12,marginTop:12}}>
        <label>Số vòng sửa tối đa (1–5)<input type="number" min={1} max={5} style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.max_repair_rounds} onChange={e=>update({max_repair_rounds:Number(e.target.value)})}/></label>
        <label>Thời gian sửa tối đa (phút, 5–35)<input type="number" min={5} max={35} style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.max_run_minutes} onChange={e=>update({max_run_minutes:Number(e.target.value)})}/></label>
        <label>Nhánh CI đồng thời (1–5)<input type="number" min={1} max={5} style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.max_concurrent_branches} onChange={e=>update({max_concurrent_branches:Number(e.target.value)})}/></label>
        <label>OpenCode chạy đồng thời (1–3)<input type="number" min={1} max={3} style={{...field,width:'100%',display:'block',marginTop:5}} value={settings.max_concurrent_opencode_runs} onChange={e=>update({max_concurrent_opencode_runs:Number(e.target.value)})}/></label>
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
    <div style={panel}><div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><b>Tiến trình đang chạy</b><button className="btn small" disabled={busy || stopBusy} onClick={()=>void load()}>Làm mới</button></div>
      {runs.length===0?<p className="small muted">Hiện không có lượt bảo trì nào đang chạy.</p>:<div style={{display:'grid',gap:8,marginTop:10}}>{runs.map(r=>{
        const scan=r.details?.scan as {scan_id?:string;commit_sha?:string;depth?:string;complete?:boolean;summary?:{total?:number;critical?:number;high?:number;medium?:number};coverage?:{source_files_scanned?:number;source_files_eligible?:number;dependency_advisories?:string;runtime_health?:string};comparison?:{status?:string;counts?:{new?:number;resolved?:number;persistent?:number};baseline_commit_sha?:string|null};findings?:Array<{id:string;severity:string;path:string;line:number;message:string}>}|undefined;
        const scanState=String(r.details?.scan_state??'');
        const scanProgress=(r.details?.scan_progress??r.details?.scan) as {commit_sha?:string;coverage?:{source_files_scanned?:number;source_files_eligible?:number};incomplete_reasons?:string[]}|undefined;
        const isScanRun=typeof r.details?.scan_depth==='string'||!!scan;
        const scanStateLabel: Record<string,string>={running:'Đang quét',partial:'Chưa đủ phạm vi — có thể tiếp tục từ checkpoint',paused:'Đã tạm dừng',issues_found:'Hoàn tất — có phát hiện',no_blocking_findings:'Hoàn tất — không có phát hiện chặn',failure:'Thất bại',cancelled:'Đã hủy'};
        const reasonLabels: Record<string,string>={deadline_reached:'hết ngân sách thời gian mỗi lượt',file_read_failures:'có tệp đọc lỗi',selection_truncated:'danh sách tệp bị cắt theo giới hạn',tree_truncated:'cây mã nguồn từ GitHub bị cắt cụt',unowned_source_files:'có tệp nguồn ngoài ownership manifest',oversized_source_files:'có tệp nguồn quá lớn',paused:'đang tạm dừng',attempts_exhausted:'đã hết số lượt tiếp tục tối đa',stopped:'đã bị dừng'};
        const coverageNow=scanProgress?.coverage;
        const coveragePct=coverageNow&&coverageNow.source_files_eligible?Math.min(100,Math.round((coverageNow.source_files_scanned??0)/coverageNow.source_files_eligible*100)):null;
        const branches=Array.isArray(r.details?.branches)?r.details.branches as Array<{branch:string;ci_run_id:string}>:[];
        const workers=Array.isArray(r.details?.worker_runs)?r.details.worker_runs as Array<{id?:number;title?:string;branch?:string;status?:string;conclusion?:string|null;url?:string}>:[];
        return <div key={r.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8}}>
          <b>{r.mode==='manual'?'Chạy thủ công':'Theo lịch'} · {platformStatusLabel(r.status)}</b>
          <div className="small muted">{new Date(r.requested_at).toLocaleString('vi-VN')} · {r.id}</div>
          {r.details?.result==='no_failed_branch_ci'?<div className="small muted" style={{marginTop:8}}>Không có nhánh độc lập nào có CI thất bại ở commit mới nhất; không có worker sửa code nào được khởi chạy.</div>:null}
          {branches.length>0?<div className="small" style={{marginTop:8}}>Đã giao xử lý {branches.length} nhánh: {branches.map(x=>x.branch).join(', ')}</div>:null}
          {workers.length>0?<div className="small" style={{marginTop:8}}><b>Worker OpenCode:</b>{workers.map(w=><div key={w.id??w.url??w.title}>{w.branch??w.title??'Nhánh sửa'} · {w.status??'không rõ'}{w.conclusion?` · ${w.conclusion}`:''}{w.url?<> · <a href={w.url} target="_blank" rel="noreferrer">Mở workflow</a></>:null}</div>)}</div>:null}
          {(scan||scanProgress)?<div className="small" style={{marginTop:8}}>
            <div>Quét {((scan?.depth??String(r.details?.scan_depth??''))==='deep'?'sâu':'nhanh')} · {scan?.complete?'Đủ phạm vi':'Chưa đủ phạm vi'} · {scan?.coverage?.source_files_scanned??scanProgress?.coverage?.source_files_scanned??0}/{scan?.coverage?.source_files_eligible??scanProgress?.coverage?.source_files_eligible??0} tệp nguồn</div>
            <div>Trạng thái quét: {scanStateLabel[scanState]??(scanState||'—')} · Bắt đầu: {r.details?.scan_started_at?new Date(String(r.details.scan_started_at)).toLocaleString('vi-VN'):'không rõ'} · Cập nhật gần nhất: {new Date(String(r.details?.scan_updated_at??r.details?.scan_finished_at??r.requested_at)).toLocaleString('vi-VN')}{r.details?.scan_error?` · Lỗi gần nhất: ${String(r.details.scan_error)}`:''}</div>
            {coveragePct!==null?<div style={{height:8,border:'1px solid var(--line)',borderRadius:99,overflow:'hidden',marginTop:4}}><div style={{height:'100%',width:`${coveragePct}%`,background:'#2563eb'}}/></div>:null}
            {Array.isArray(scanProgress?.incomplete_reasons)&&scanProgress.incomplete_reasons.length>0?<div className="muted">Chưa đủ phạm vi vì: {scanProgress.incomplete_reasons.map(x=>reasonLabels[x]??x).join('; ')}.</div>:null}
            {typeof r.details?.scan_invocations==='number'?<div className="muted">Số lượt quét đã chạy: {String(r.details.scan_invocations)}/40 (mỗi lượt tối đa 45 giây, tự tiếp tục theo checkpoint).</div>:null}
            {scan?<div>Phát hiện: {scan.summary?.total??0} · Critical {scan.summary?.critical??0} · High {scan.summary?.high??0} · Medium {scan.summary?.medium??0}</div>:null}
            {scan?.comparison?.status==='compared'&&scan.comparison?.counts?<div>Đối chiếu lượt trước: mới {scan.comparison?.counts?.new??0} · đã hết {scan.comparison?.counts?.resolved??0} · còn lại {scan.comparison?.counts?.persistent??0}</div>:null}
            {scan?.comparison?.status==='first_complete_scan'?<div className="muted">Đây là lượt quét đầy đủ đầu tiên; chưa có dữ liệu nền để đối chiếu.</div>:null}
            {scan?.comparison?.status==='incomplete_current_scan'?<div className="muted">Không kết luận phát hiện mới/đã hết vì lượt quét hiện tại chưa đủ phạm vi.</div>:null}
            {scan?.comparison?.status==='unavailable'?<div className="muted">Không đọc được lịch sử để đối chiếu; kết quả quét vẫn được lưu riêng.</div>:null}
            <div className="muted">Commit: {(scan?.commit_sha??scanProgress?.commit_sha)?.slice(0,12)??'không rõ'} · Scan ID: {scan?.scan_id??r.id}</div>
            <div className="muted">Dependabot: {scan?.coverage?.dependency_advisories??'không rõ'} · Runtime Production: không quét</div>
            {scan?.findings?.slice(0,5).map(f=><div key={f.id} style={{marginTop:4}}>[{f.severity.toUpperCase()}] {f.path}:{f.line} — {f.message}</div>)}
            {(scan?.findings?.length??0)>5?<div className="muted">Còn {(scan?.findings?.length??0)-5} phát hiện khác.</div>:null}
          </div>:null}
          {isScanRun?<div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:8}}>
            {(scanState==='running'||scanState==='partial')?<button className="btn small" disabled={busy||stopBusy} onClick={()=>void pauseSourceScan(r.id)}>Tạm dừng quét</button>:null}
            {(scanState==='paused'||scanState==='partial')?<button className="btn small" disabled={busy||stopBusy} onClick={()=>void resumeSourceScan(r)}>{scanProgress?.incomplete_reasons?.includes('selection_truncated')?'Tiếp tục bằng quét sâu':'Tiếp tục quét'}</button>:null}
            {(scanState==='running'||scanState==='partial'||scanState==='paused')?<button className="btn small" disabled={busy||stopBusy} onClick={()=>void cancelSourceScan(r.id)}>Hủy lượt quét</button>:null}
            {scanState!=='running'?<button className="btn small" disabled={busy||stopBusy} onClick={()=>void rescanSource(r)}>Quét lại từ đầu</button>:null}
          </div>:null}
        </div>;
      })}</div>}
    </div>
    <div style={panel}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <b>Lịch sử sửa chữa hoàn thành</b>
        <button className="btn small" disabled={busy || stopBusy} onClick={()=>void fetchSelfHealRepairHistory(rpc,50,0).then(rows=>setRepairHistory(rows??[])).catch(e=>setMessage(formatPlatformError(e)))}>Làm mới lịch sử</button>
      </div>
      {repairHistory.length===0
        ? <p className="small muted">Chưa có lần sửa code nào được xác minh hoàn thành.</p>
        : <div style={{display:'grid',gap:8,marginTop:10}}>
          {repairHistory.map(item=><div key={item.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8}}>
            <b>{item.mode==='manual'?'Sửa thủ công':'Sửa theo lịch'} · {new Date(item.completed_at).toLocaleString('vi-VN')}</b>
            <div className="small muted">Mã phiên: {item.source_run_id}</div>
            {item.repair_items.map((repair,i)=><div key={repair.worker_id??i} className="small" style={{marginTop:6}}>
              <b>{repair.branch??repair.title??'Nhánh sửa code'}</b>
              {repair.result_type==='opencode_draft_pr'?' · OpenCode đã tạo Draft PR':` · CI ${repair.conclusion??'success'}`}
              {repair.commit_sha?<> · SHA {repair.commit_sha.slice(0,12)}</>:null}
              {repair.workflow_url?<> · <a href={repair.workflow_url} target="_blank" rel="noreferrer">Workflow</a></>:null}
              {repair.issue_url?<> · <a href={repair.issue_url} target="_blank" rel="noreferrer">Issue</a></>:null}
              {repair.pull_request_url?<> · <a href={repair.pull_request_url} target="_blank" rel="noreferrer">Pull request</a></>:null}
            </div>)}
          </div>)}
        </div>}
    </div>
    {message?<p role="status" className="small">{message}</p>:null}
  </section>;
}
