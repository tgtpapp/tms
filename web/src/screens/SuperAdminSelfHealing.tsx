import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { rpc, supabase } from '../lib/supabase';
import type { GoldMinerWorker } from './GoldMinerWorkforce';
import { SelfHealingModeShowcase } from './SelfHealingModeShowcase';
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
const field: CSSProperties = { padding:'9px 10px', border:'1px solid var(--line)', borderRadius:8, background:'var(--surface)', color:'var(--text)', minWidth:0 };
const panel: React.CSSProperties = { border:'1px solid var(--line)', borderRadius:12, padding:16, background:'var(--surface)', marginBottom:14 };
export type ModulePromptGroup = 'tms'|'sa';
export type ModulePrompt = { code: string; group: ModulePromptGroup; name: string; scope: string; prompt: string };
const PROMPT_GUARDRAILS = 'Đọc CLAUDE.md và docs/MODULE-REGISTRY.md trên HEAD hiện tại, không dựa vào snapshot cũ. Truy nguyên nhân gốc và luồng caller/callee, chỉ sửa phạm vi nhỏ nhất đúng module này; giữ nguyên tenant isolation, RLS/RBAC, dữ liệu và hành vi hiện có. Không đọc secret, .env, token, dữ liệu Production hoặc dữ liệu nghiệp vụ của nhà xe; không dùng Gemini cho việc viết/sửa mã. Thêm hoặc cập nhật kiểm thử tập trung cho đúng luồng, nêu rõ kiểm tra đã chạy và chưa chạy. Không tự merge, không deploy Production.';
export const MODULE_PROMPTS: ModulePrompt[] = [
  { code:'M01', group:'tms', name:'Nhân sự', scope:'Nhân viên, tài xế/phụ xe, chấm công, hồ sơ nhân sự, hợp đồng lao động và nghỉ phép.', prompt:`Bạn là coding agent phụ trách module M01 — Nhân sự. Hãy kiểm tra và sửa đúng phạm vi nhân viên, tài xế/phụ xe, chấm công, hồ sơ nhân sự, hợp đồng lao động hoặc nghỉ phép theo yêu cầu được giao. Dữ liệu nhân sự là dữ liệu nhạy cảm: không đưa dữ liệu thật vào test fixture, log hay prompt. ${PROMPT_GUARDRAILS}` },
  { code:'M02', group:'tms', name:'Phương tiện', scope:'Hồ sơ xe, đội xe, số km, tình trạng phương tiện và giấy tờ xe.', prompt:`Bạn là coding agent phụ trách module M02 — Phương tiện. Hãy kiểm tra và sửa đúng phạm vi hồ sơ xe, đội xe, số km, tình trạng phương tiện hoặc giấy tờ xe theo yêu cầu được giao. Không ghi thông tin giấy tờ/biển số thật vào test fixture không cần thiết. ${PROMPT_GUARDRAILS}` },
  { code:'M03', group:'tms', name:'Điều hành vận tải', scope:'Tuyến, lịch chuyến, phân công xe/lái xe, lệnh vận chuyển và điều hành.', prompt:`Bạn là coding agent phụ trách module M03 — Điều hành vận tải. Hãy kiểm tra và sửa đúng phạm vi tuyến, lịch chuyến, phân công xe/lái xe hoặc lệnh vận chuyển theo yêu cầu được giao. Một chuyến chỉ hợp lệ khi đủ giờ chạy, xe và lái xe; không tự xóa dữ liệu điều hành của tuyến khác. ${PROMPT_GUARDRAILS}` },
  { code:'M04', group:'tms', name:'Kinh doanh', scope:'Bán vé, hàng hóa, hợp đồng, giá và doanh thu kinh doanh.', prompt:`Bạn là coding agent phụ trách module M04 — Kinh doanh. Hãy kiểm tra và sửa đúng phạm vi bán vé, hàng hóa, hợp đồng, giá hoặc doanh thu theo yêu cầu được giao. Thao tác ghi về ghế và tiền phải qua RPC có kiểm tra quyền và chống lặp; không gộp tiền vé với hoa hồng/phí nền tảng. ${PROMPT_GUARDRAILS}` },
  { code:'M05', group:'tms', name:'Bảo dưỡng – nhiên liệu', scope:'Bảo trì, sửa chữa, nhiên liệu và định mức.', prompt:`Bạn là coding agent phụ trách module M05 — Bảo dưỡng – nhiên liệu. Hãy kiểm tra và sửa đúng phạm vi bảo trì, sửa chữa, nhiên liệu hoặc định mức theo yêu cầu được giao. Mọi số liệu tổng hợp phải tính từ dữ liệu nguồn bằng hàm rõ ràng, không tự ước lượng trong giao diện. ${PROMPT_GUARDRAILS}` },
  { code:'M06', group:'tms', name:'Văn bản – hồ sơ', scope:'Văn bản, biểu mẫu, hồ sơ và lưu trữ.', prompt:`Bạn là coding agent phụ trách module M06 — Văn bản – hồ sơ. Hãy kiểm tra và sửa đúng phạm vi văn bản, biểu mẫu, hồ sơ hoặc lưu trữ theo yêu cầu được giao. Số văn bản chỉ do hàm cấp số phía cơ sở dữ liệu cấp và không tính lại ở trình duyệt. ${PROMPT_GUARDRAILS}` },
  { code:'M07', group:'tms', name:'Quản trị hệ thống', scope:'Người dùng, vai trò, quyền, cấu hình và chi nhánh trong phạm vi nhà xe.', prompt:`Bạn là coding agent phụ trách module M07 — Quản trị hệ thống của nhà xe. Hãy kiểm tra và sửa đúng phạm vi người dùng, vai trò, quyền, cấu hình hoặc chi nhánh theo yêu cầu được giao. Mọi thay đổi quyền phải giữ tenant isolation và có kiểm thử truy cập chéo nhà xe. ${PROMPT_GUARDRAILS}` },
  { code:'M08', group:'tms', name:'Giới thiệu nhà xe', scope:'Hồ sơ doanh nghiệp, banner, thư viện ảnh và infographic công khai.', prompt:`Bạn là coding agent phụ trách module M08 — Giới thiệu nhà xe. Hãy kiểm tra và sửa đúng phạm vi hồ sơ doanh nghiệp, banner, thư viện ảnh hoặc infographic theo yêu cầu được giao. Nội dung AI tạo ra phải là kết quả thật, không dùng ảnh giả/placeholder thay thế. ${PROMPT_GUARDRAILS}` },
  { code:'M09', group:'tms', name:'Trung tâm AI', scope:'AI Command Center, AI Workforce, nhiệm vụ AI, tri thức và giám sát AI trong phạm vi nhà xe.', prompt:`Bạn là coding agent phụ trách module M09 — Trung tâm AI. Hãy kiểm tra và sửa đúng phạm vi AI Command Center, AI Workforce, nhiệm vụ, tri thức hoặc giám sát AI theo yêu cầu được giao. Credential AI của nhà xe này không được dùng cho nhà xe khác và không đưa xuống trình duyệt. ${PROMPT_GUARDRAILS}` },
  { code:'M10', group:'tms', name:'Tích hợp', scope:'Vé Xe Rẻ, tiện ích trình duyệt và các dịch vụ bên ngoài.', prompt:`Bạn là coding agent phụ trách module M10 — Tích hợp. Hãy kiểm tra và sửa đúng phạm vi đồng bộ Vé Xe Rẻ, tiện ích trình duyệt hoặc adapter dịch vụ ngoài theo yêu cầu được giao. Luồng đồng bộ hiện có phải được bảo toàn; webhook và API ghi phải chống xử lý lặp. ${PROMPT_GUARDRAILS}` },
  { code:'SA01', group:'sa', name:'Quản lý Tenant', scope:'Tạo nhà xe, thông tin nền tảng, trạng thái hoạt động, hostname/domain và vòng đời tenant.', prompt:`Bạn là coding agent phụ trách module SA01 — Quản lý Tenant. Hãy kiểm tra và sửa đúng phạm vi tạo tenant, metadata nền tảng, trạng thái hoạt động hoặc gán hostname/domain theo yêu cầu được giao. Super Admin chỉ quản lý metadata; hostname đang hoạt động phải ánh xạ duy nhất tới một nhà xe và không đọc dữ liệu vận hành bên trong nhà xe. ${PROMPT_GUARDRAILS}` },
  { code:'SA02', group:'sa', name:'Gói dịch vụ và thuê bao', scope:'Trial, Basic, Premium, thời hạn, gia hạn, hạn mức và trạng thái thuê bao.', prompt:`Bạn là coding agent phụ trách module SA02 — Gói dịch vụ và thuê bao. Hãy kiểm tra và sửa đúng phạm vi gói Trial/Basic/Premium, thời hạn, gia hạn, hạn mức hoặc trạng thái thuê bao theo yêu cầu được giao. Không thay đổi chính sách tính phí nếu yêu cầu chưa nêu rõ. ${PROMPT_GUARDRAILS}` },
  { code:'SA03', group:'sa', name:'Tài khoản quản trị nền tảng', scope:'Tài khoản Super Admin, xác thực nền tảng và trạng thái tài khoản quản trị.', prompt:`Bạn là coding agent phụ trách module SA03 — Tài khoản quản trị nền tảng. Hãy kiểm tra và sửa đúng phạm vi tài khoản Super Admin, đăng nhập nền tảng hoặc cấp/thu hồi quyền quản trị theo yêu cầu được giao. Cổng Super Admin độc lập với đăng nhập của nhà xe; không gộp hai ngữ cảnh xác thực. ${PROMPT_GUARDRAILS}` },
  { code:'SA04', group:'sa', name:'AI Platform', scope:'Danh mục provider/model, năng lực model, Free Tier, thứ tự fallback và cấu hình AI cấp nền tảng.', prompt:`Bạn là coding agent phụ trách module SA04 — AI Platform. Hãy kiểm tra và sửa đúng phạm vi danh mục provider/model, năng lực model hoặc cấu hình AI cấp nền tảng theo yêu cầu được giao. API key chỉ lưu qua cơ chế secret phía máy chủ, không hiển thị plaintext và không dùng key của nhà xe này cho nhà xe khác. ${PROMPT_GUARDRAILS}` },
  { code:'SA05', group:'sa', name:'AI Self-Healing và Code Agent', scope:'Điều phối agent, phạm vi file/quyền, phê duyệt, giới hạn vòng sửa, dừng khẩn cấp, kết quả và lịch sử thực thi.', prompt:`Bạn là coding agent phụ trách module SA05 — AI Self-Healing và Code Agent. Hãy kiểm tra và sửa đúng phạm vi điều phối agent, giới hạn vòng sửa, dừng khẩn cấp hoặc lịch sử thực thi theo yêu cầu được giao. Agent chỉ làm việc trong phạm vi được phép, tôn trọng công tắc dừng khẩn cấp, tạo Draft PR để kiểm thử và không tự merge hoặc deploy Production. Không dùng Arena, OpenRouter, SambaNova hay Cloudflare Workers AI cho coding. ${PROMPT_GUARDRAILS}` },
  { code:'SA06', group:'sa', name:'Giám sát và cảnh báo nền tảng', scope:'Sức khỏe dịch vụ, backend, database, storage, auth, AI, backup, telemetry và cảnh báo quản trị.', prompt:`Bạn là coding agent phụ trách module SA06 — Giám sát và cảnh báo nền tảng. Hãy kiểm tra và sửa đúng phạm vi sức khỏe dịch vụ, chỉ số kỹ thuật hoặc cảnh báo nền tảng theo yêu cầu được giao. Chỉ hiển thị trạng thái kỹ thuật/metadata, không hiển thị nội dung riêng của nhà xe. ${PROMPT_GUARDRAILS}` },
  { code:'SA07', group:'sa', name:'Hạ tầng và Database', scope:'Danh mục nhà cung cấp, frontend/backend, database, storage, auth và kiểm tra sức khỏe hạ tầng.', prompt:`Bạn là coding agent phụ trách module SA07 — Hạ tầng và Database. Hãy kiểm tra và sửa đúng phạm vi cấu hình thành phần hạ tầng hoặc kiểm tra kết nối theo yêu cầu được giao. Không tự ý thay đổi môi trường Production; thay đổi cấu trúc database phải bằng migration an toàn trong phạm vi được giao. ${PROMPT_GUARDRAILS}` },
  { code:'SA08', group:'sa', name:'Bảo mật nền tảng', scope:'RBAC nền tảng, chính sách truy cập, secrets/Vault, OTP/MFA, chống đăng nhập sai và nhật ký bảo mật.', prompt:`Bạn là coding agent phụ trách module SA08 — Bảo mật nền tảng. Hãy kiểm tra và sửa đúng phạm vi phân quyền nền tảng, chính sách truy cập, khóa đăng nhập sai hoặc nhật ký bảo mật theo yêu cầu được giao. Mọi đường đọc/ghi secret phải truy vết tới phía máy chủ và không làm lộ plaintext. ${PROMPT_GUARDRAILS}` },
  { code:'SA09', group:'sa', name:'Tích hợp và di dời hệ thống', scope:'Tích hợp dịch vụ ngoài, adapter/provider, backup, dry-run, kiểm thử, cutover và rollback.', prompt:`Bạn là coding agent phụ trách module SA09 — Tích hợp và di dời hệ thống. Hãy kiểm tra và sửa đúng phạm vi adapter/provider, backup, dry-run hoặc quy trình di dời theo yêu cầu được giao. Cutover thật và thao tác không thể hoàn tác phải dừng lại chờ phê duyệt rõ ràng. ${PROMPT_GUARDRAILS}` },
  { code:'SA10', group:'sa', name:'Dashboard và báo cáo nền tảng', scope:'Tổng quan metadata tenant, trạng thái dịch vụ, chỉ số vận hành nền tảng và báo cáo quản trị.', prompt:`Bạn là coding agent phụ trách module SA10 — Dashboard và báo cáo nền tảng. Hãy kiểm tra và sửa đúng phạm vi tổng quan metadata, trạng thái dịch vụ hoặc báo cáo quản trị theo yêu cầu được giao. Báo cáo chỉ dùng metadata nền tảng, không hiển thị dữ liệu nghiệp vụ hay nội dung riêng tư của nhà xe. ${PROMPT_GUARDRAILS}` },
];
export function SuperAdminSelfHealing() {
  const [settings,setSettings] = useState<Settings>(DEFAULT);
  const [runs,setRuns] = useState<Run[]>([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [stopBusy,setStopBusy] = useState(false);
  const [scanActivity,setScanActivity] = useState<string|null>(null);
  const [message,setMessage] = useState('');
  const [datesText,setDatesText] = useState('');
  const [promptGroup,setPromptGroup] = useState<ModulePromptGroup>('sa');
  const [selectedPromptCode,setSelectedPromptCode] = useState('SA05');
  const [promptDrafts,setPromptDrafts] = useState<Record<string,string>>(()=>Object.fromEntries(MODULE_PROMPTS.map(p=>[p.code,p.prompt])));
  const [promptNotice,setPromptNotice] = useState('');
  const [promptBusy,setPromptBusy] = useState(false);
  const load = useCallback(async () => {
    const [s,r] = await Promise.all([
      rpc<Settings>('platform_self_heal_settings_get'),
      rpc<Run[]>('platform_self_heal_runs_list'),
    ]);
    setSettings({...DEFAULT,...s});
    setDatesText((s.selected_dates ?? []).join(', '));
    const currentRuns = r ?? [];
    await Promise.all(currentRuns.filter(x=>['queued','dispatching','running'].includes(x.status)).map(async x=>{
      await supabase.functions.invoke('platform-self-heal',{body:{action:'status',run_id:x.id}}).catch(()=>undefined);
    }));
    const refreshed = currentRuns.some(x=>['queued','dispatching','running'].includes(x.status)) ? await rpc<Run[]>('platform_self_heal_runs_list') : currentRuns;
    setRuns(refreshed ?? []);
  },[]);
  useEffect(()=>{ void load().catch(e=>setMessage(formatPlatformError(e))).finally(()=>setLoading(false)); },[load]);
  useEffect(()=>{
    const active = runs.some(r=>['queued','dispatching','running'].includes(r.status));
    if(!active) return;
    const timer = window.setInterval(()=>{ void load().catch(e=>setMessage(formatPlatformError(e))); },5000);
    return ()=>window.clearInterval(timer);
  },[runs,load]);
  const workforceWorkers: GoldMinerWorker[] = runs.flatMap(run => {
    const workers = Array.isArray(run.details?.worker_runs) ? run.details.worker_runs as Array<GoldMinerWorker & {id?:number}> : [];
    return workers.map(worker => ({ ...worker, runId: String(worker.id ?? run.id), branch: worker.branch ?? undefined }));
  });
  const update = (patch:Partial<Settings>) => setSettings(v=>({...v,...patch}));
  const selectedPrompt = MODULE_PROMPTS.find(p=>p.code===selectedPromptCode) ?? MODULE_PROMPTS[0];
  const visiblePrompts = MODULE_PROMPTS.filter(p=>p.group===promptGroup);
  const selectedPromptText = promptDrafts[selectedPrompt.code] ?? selectedPrompt.prompt;
  function selectPromptGroup(group: ModulePromptGroup) {
    setPromptGroup(group); setPromptNotice('');
    const first = MODULE_PROMPTS.find(p=>p.group===group);
    if (first) setSelectedPromptCode(first.code);
  }
  async function copyPrompt() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard không khả dụng trong ngữ cảnh này.');
      await navigator.clipboard.writeText(selectedPromptText);
      setPromptNotice(`Đã sao chép prompt ${selectedPrompt.code} — ${selectedPrompt.name}.`);
    } catch {
      setPromptNotice('Chưa sao chép tự động được; hãy chạm vào khung prompt, chọn toàn bộ nội dung rồi sao chép thủ công.');
    }
  }
  function resetPrompt() {
    setPromptDrafts(v=>({...v,[selectedPrompt.code]:selectedPrompt.prompt}));
    setPromptNotice(`Đã khôi phục prompt mẫu ${selectedPrompt.code}.`);
  }
  async function dispatchPrompt() {
    if (selectedPrompt.code === 'M07') {
      setPromptNotice('M07 đang bị khóa khỏi luồng tự sửa tự động theo quy tắc bảo mật.');
      return;
    }
    if (selectedPromptText.trim().length < 40 || selectedPromptText.length > 12000) {
      setPromptNotice('Prompt phải có từ 40 đến 12.000 ký tự.');
      return;
    }
    if (!settings.enabled || settings.stop_requested) {
      setPromptNotice('Hãy bật Self-Healing, lưu cấu hình và tắt Emergency Stop trước khi giao prompt.');
      return;
    }
    setPromptBusy(true);
    setPromptNotice('');
    try {
      const runId = await rpc<string>('platform_self_heal_run_now');
      const { data, error } = await supabase.functions.invoke('platform-self-heal', {
        body: { action: 'prompt_dispatch', run_id: runId, module_code: selectedPrompt.code, prompt: selectedPromptText },
      });
      if (error) throw new Error(error.message);
      if (data?.error) throw new Error(String(data.error));
      if (data?.accepted !== true) throw new Error('Backend chưa xác nhận đã nhận prompt.');
      setPromptNotice(`Đã giao ${selectedPrompt.code} cho OpenCode. Mã lượt: ${runId}. Theo dõi trạng thái và Draft PR ở Lịch sử bảo trì.`);
      await load();
    } catch (error) {
      setPromptNotice(formatPlatformError(error));
    } finally {
      setPromptBusy(false);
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
  async function runSourceScan(depth:'quick'|'deep') {
    setBusy(true);setScanActivity('ĐANG QUÉT MÃ NGUỒN');setMessage('');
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
    finally { setScanActivity(null);setBusy(false); }
  }
  async function stop() {
    setStopBusy(true);setMessage('');
    try {
      await rpc('platform_self_heal_stop');
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'stop'}});
      if(error) throw new Error(error.message);
      update({enabled:false,stop_requested:true});
      setMessage(data?.cancelled_workers ? 'Đã dừng khẩn cấp và gửi lệnh hủy '+data.cancelled_workers+' tác tử đang chạy.' : 'Đã khóa nhận việc mới và hủy các yêu cầu đang chờ.');
      await load();
    }
    catch(e){setMessage(formatPlatformError(e));} finally{setStopBusy(false);}
  }
  if(loading) return <section><h2>Tự phát hiện và khắc phục lỗi bằng AI – Bảo trì thông minh</h2><p>Đang tải cấu hình…</p></section>;
  return <section>
    <SelfHealingModeShowcase workers={workforceWorkers} activityLabel={scanActivity ?? undefined} />
    
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:14}}>
      <div><h2 style={{margin:'0 0 4px'}}>Tự phát hiện và khắc phục lỗi bằng AI – Bảo trì thông minh</h2><p className="muted small" style={{margin:0}}>Tự phục hồi CI trên từng nhánh độc lập; worker OpenCode tạo Draft PR để kiểm thử, không tự merge hoặc deploy Production.</p>
        <p className="small muted" style={{margin:'6px 0 0'}}>Lưu ý: Quét nhanh/sâu mã nguồn chỉ chẩn đoán và lưu báo cáo, không tự sửa code. Muốn giao AI sửa lỗi CI, dùng nút kiểm tra CI bên dưới.</p></div>
      <span style={{marginLeft:'auto',fontWeight:700,color:settings.stop_requested?'var(--danger)':settings.enabled?'var(--success)':'var(--muted)'}}>{settings.stop_requested?'DỪNG KHẨN CẤP':settings.enabled?'ĐANG BẬT':'ĐANG TẮT'}</span>
    </div>
    <section style={panel} data-testid="sa05-module-prompt-library" aria-labelledby="sa05-module-prompts-title">
      <h3 id="sa05-module-prompts-title" style={{marginTop:0}}>Thư viện prompt theo module</h3>
      <p className="small muted" style={{marginTop:0}}>Khung prompt này chỉ nằm trên Super Admin (SA05). Chọn nhóm và module, sửa bản nháp trong phiên này rồi sao chép để dùng đúng nơi được giao việc. Bản sửa chưa được lưu vào hệ thống.</p>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(220px,100%),1fr))',gap:12}}>
        <label>Nhóm module
          <select style={{...field,width:'100%',display:'block',marginTop:5}} aria-label="Nhóm module" value={promptGroup} onChange={e=>selectPromptGroup(e.target.value as ModulePromptGroup)}>
            <option value="tms">TMS tenant (M01–M10)</option><option value="sa">Super Admin (SA01–SA10)</option>
          </select>
        </label>
        <label>Module
          <select style={{...field,width:'100%',display:'block',marginTop:5}} aria-label="Module" value={selectedPrompt.code} onChange={e=>{setSelectedPromptCode(e.target.value);setPromptNotice('');}}>
            {visiblePrompts.map(p=><option key={p.code} value={p.code}>{p.code} — {p.name}</option>)}
          </select>
        </label>
      </div>
      <p className="small muted">Phạm vi: {selectedPrompt.scope}</p>
      <label style={{display:'block'}}>Prompt {selectedPrompt.code} — {selectedPrompt.name} (sửa trực tiếp tại đây)
        <textarea style={{...field,width:'100%',display:'block',marginTop:5,boxSizing:'border-box',maxHeight:'min(340px,55vh)',overflowY:'auto',fontSize:13,lineHeight:1.5,resize:'vertical'}} rows={10} aria-label={`Prompt ${selectedPrompt.code} — ${selectedPrompt.name}`} value={selectedPromptText} onChange={e=>{setPromptDrafts(v=>({...v,[selectedPrompt.code]:e.target.value}));setPromptNotice('');}}/>
      </label>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginTop:10}}>
        <button className="btn primary" type="button" onClick={()=>void copyPrompt()}>Sao chép prompt</button>
        <button className="btn" type="button" onClick={resetPrompt}>Khôi phục prompt mẫu</button>
        <button className="btn primary" type="button" disabled={promptBusy || selectedPrompt.code === 'M07' || !settings.enabled || settings.stop_requested || selectedPromptText.trim().length < 40 || selectedPromptText.length > 12000} onClick={()=>void dispatchPrompt()}>{promptBusy?'Đang giao OpenCode…':'Giao OpenCode thực hiện'}</button>
        <span className="small muted">{selectedPromptText.length} ký tự</span>
      </div>
      <p className="small muted">Khi giao, hệ thống tạo lượt bảo trì, xác minh quyền Super Admin và trạng thái dừng khẩn cấp, sau đó gọi GitHub Actions/OpenCode. Agent chỉ sửa đúng module đã chọn, chạy kiểm tra và tạo Draft PR; không tự merge hoặc deploy. M07 bị khóa khỏi luồng tự sửa.</p>
      {promptNotice?<p role="status" className="small">{promptNotice}</p>:null}
    </section>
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
        <button className="btn primary" disabled={busy || stopBusy} onClick={()=>void save()}>{busy?'Đang xử lý…':'Lưu lịch bảo trì'}</button>
        <button className="btn" disabled={busy || stopBusy || settings.stop_requested} onClick={()=>void runSourceScan('quick')}>Quét nhanh mã nguồn (chỉ đọc)</button>
        <button className="btn" disabled={busy || stopBusy || settings.stop_requested} onClick={()=>void runSourceScan('deep')}>Quét sâu mã nguồn (chỉ đọc)</button>
        <button className="btn" disabled={busy || stopBusy || settings.stop_requested} onClick={()=>void runNow()}>Kiểm tra CI và giao OpenCode sửa</button>
        <button className="btn danger" disabled={stopBusy} onClick={()=>void stop()}>{stopBusy?'Đang dừng…':'Dừng khẩn cấp'}</button>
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
    <div style={panel}><div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><b>Lịch sử yêu cầu bảo trì</b><button className="btn small" disabled={busy || stopBusy} onClick={()=>void load()}>Làm mới</button></div>
      {runs.length===0?<p className="small muted">Chưa có yêu cầu bảo trì.</p>:<div style={{display:'grid',gap:8,marginTop:10}}>{runs.map(r=>{
        const scan=r.details?.scan as {scan_id?:string;commit_sha?:string;depth?:string;complete?:boolean;summary?:{total?:number;critical?:number;high?:number;medium?:number};coverage?:{source_files_scanned?:number;source_files_eligible?:number;dependency_advisories?:string;runtime_health?:string};comparison?:{status?:string;counts?:{new?:number;resolved?:number;persistent?:number};baseline_commit_sha?:string|null};findings?:Array<{id:string;severity:string;path:string;line:number;message:string}>}|undefined;
        const branches=Array.isArray(r.details?.branches)?r.details.branches as Array<{branch:string;ci_run_id:string}>:[];
        const workers=Array.isArray(r.details?.worker_runs)?r.details.worker_runs as Array<{id?:number;title?:string;branch?:string;status?:string;conclusion?:string|null;url?:string}>:[];
        return <div key={r.id} style={{padding:10,border:'1px solid var(--line)',borderRadius:8}}>
          <b>{r.mode==='manual'?'Chạy thủ công':'Theo lịch'} · {platformStatusLabel(r.status)}</b>
          <div className="small muted">{new Date(r.requested_at).toLocaleString('vi-VN')} · {r.id}</div>
          {r.details?.result==='no_failed_branch_ci'?<div className="small muted" style={{marginTop:8}}>Không có nhánh độc lập nào có CI thất bại ở commit mới nhất; không có worker sửa code nào được khởi chạy.</div>:null}
          {branches.length>0?<div className="small" style={{marginTop:8}}>Đã giao xử lý {branches.length} nhánh: {branches.map(x=>x.branch).join(', ')}</div>:null}
          {workers.length>0?<div className="small" style={{marginTop:8}}><b>Worker OpenCode:</b>{workers.map(w=><div key={w.id??w.url??w.title}>{w.branch??w.title??'Nhánh sửa'} · {w.status??'không rõ'}{w.conclusion?` · ${w.conclusion}`:''}{w.url?<> · <a href={w.url} target="_blank" rel="noreferrer">Mở workflow</a></>:null}</div>)}</div>:null}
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
