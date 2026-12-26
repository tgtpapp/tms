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
const MODULE_PROMPTS: Record<string, { label:string; prompt:string }> = {
  M01: { label:'M01 – Nhân sự', prompt:`TRA SOÁT & SỬA LỖI SÂU M01 – NHÂN SỰ
Rà soát hồ sơ nhân sự, vai trò, trạng thái làm việc, phân quyền xem/sửa và các luồng liên quan. Truy nguyên lỗi UI/API/RPC/RLS, kiểm tra quyền theo tenant và chi nhánh; ngăn xem chéo dữ liệu. Bổ sung kiểm thử quyền và dữ liệu biên. Chỉ sửa M01, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/sửa dữ liệu nhân sự thật, không truy cập Supabase SV1/SV2, không đổi quyền nhạy cảm/Production, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M02: { label:'M02 – Phương tiện', prompt:`TRA SOÁT & SỬA LỖI SÂU M02 – PHƯƠNG TIỆN
Rà soát danh sách xe, hồ sơ, trạng thái, phân loại, gán xe và liên kết chi nhánh. Tìm nguyên nhân gốc lỗi giao diện, API/RPC, lọc và phân quyền; kiểm tra không trùng định danh và không lộ dữ liệu tenant khác. Chỉ sửa M02, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không sửa dữ liệu xe thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M03: { label:'M03 – Điều hành vận tải', prompt:`TRA SOÁT & SỬA LỖI SÂU M03 – ĐIỀU HÀNH VẬN TẢI
Rà soát tuyến, chuyến, lịch chạy, phân công tài xế/phụ xe, phương tiện, giờ chạy và trạng thái chuyến. Truy nguyên lỗi trùng lịch, chặn nhầm chuyến cũ, sai vai trò hoặc sai phân quyền; kiểm thử biên thời gian và luồng cập nhật. Chỉ sửa M03, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không thay đổi chuyến/điều hành thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M04: { label:'M04 – Kinh doanh & vé', prompt:`TRA SOÁT & SỬA LỖI SÂU M04 – KINH DOANH & VÉ
Rà soát bán vé, đặt chỗ, trạng thái vé, quầy vé, thanh toán và luồng nghiệp vụ liên quan. Kiểm tra tính nhất quán, chống bán trùng, sai trạng thái, sai quyền quầy/chi nhánh và rò rỉ dữ liệu khách hàng. Bổ sung kiểm thử phân quyền và nghiệp vụ. Chỉ sửa M04, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/sửa vé, giao dịch hoặc thông tin hành khách thật; không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M05: { label:'M05 – Bảo dưỡng, nhiên liệu & vận hành', prompt:`TRA SOÁT & SỬA LỖI SÂU M05 – BẢO DƯỠNG, NHIÊN LIỆU & VẬN HÀNH
Rà soát lịch bảo dưỡng, định mức, nhiên liệu, chi phí, nhắc hạn và lịch sử phương tiện. Tìm lỗi tính toán, ngày hạn, trùng phiếu, liên kết xe và phân quyền. Bổ sung kiểm thử số liệu biên và luồng lỗi. Chỉ sửa M05, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không sửa hồ sơ/chi phí vận hành thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M06: { label:'M06 – Tài liệu & tệp', prompt:`TRA SOÁT & SỬA LỖI SÂU M06 – TÀI LIỆU & TỆP
Rà soát tải lên/tải xuống, xem trước, phân loại, dung lượng, quyền truy cập, lưu trữ và vòng đời tệp. Kiểm tra truy cập trái phép, URL công khai, lỗi MIME/kích thước và rò rỉ tệp chéo tenant. Bổ sung kiểm thử bảo mật và lỗi mạng. Chỉ sửa M06, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/xuất/xóa tệp thật, không truy cập SV1/SV2, không thay bucket/Secrets/Production, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M07: { label:'M07 – Quản trị hệ thống TMS', prompt:`TRA SOÁT & SỬA LỖI SÂU M07 – QUẢN TRỊ HỆ THỐNG TMS
Rà soát cấu hình, người dùng, vai trò, quyền, chi nhánh và các chức năng quản trị trong phạm vi TMS. Tìm lỗi bypass UI, API/RPC/RLS, quyền vượt tenant và cấu hình không nhất quán. Bổ sung kiểm thử adversarial theo vai trò. Chỉ sửa M07, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không tự cấp quyền, không thay Secrets/RLS/Production khi chưa duyệt; không truy cập SV1/SV2, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M08: { label:'M08 – Hồ sơ công ty', prompt:`TRA SOÁT & SỬA LỖI SÂU M08 – HỒ SƠ CÔNG TY
Rà soát thông tin doanh nghiệp, cấu hình hồ sơ, chi nhánh, địa chỉ và dữ liệu hiển thị trên hệ thống. Truy nguyên lỗi lưu/đọc, xác thực dữ liệu, phân quyền cập nhật và ảnh hưởng giữa các tenant. Chỉ sửa M08, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không sửa hồ sơ công ty thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M09: { label:'M09 – TMS AI Center', prompt:`TRA SOÁT & SỬA LỖI SÂU M09 – TMS AI CENTER
Rà soát giao diện AI Center, cấu hình trợ lý, quyền sử dụng, ngữ cảnh, nhật ký và tích hợp AI runtime. Kiểm tra rò rỉ dữ liệu giữa tenant, lộ prompt/Secrets, xử lý lỗi/quota và hành vi fallback. Không sử dụng AI runtime để tự ý truy cập dữ liệu ngoài quyền người dùng. Chỉ sửa M09, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không dùng Arena/OpenRouter/SambaNova/Cloudflare Workers AI cho coding; không đọc Secrets hoặc dữ liệu tenant thật; không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M10: { label:'M10 – Tích hợp & VeXeRe', prompt:`TRA SOÁT & SỬA LỖI SÂU M10 – TÍCH HỢP
Rà soát kết nối VeXeRe và các tích hợp ngoài, đồng bộ, ánh xạ dữ liệu, timeout, retry, token và xử lý lỗi. Kiểm tra không lưu mật khẩu trái phép, không đồng bộ trùng hoặc ghi sai tenant; bổ sung kiểm thử mock cho lỗi mạng, token hết hạn và dữ liệu không hợp lệ. Chỉ sửa M10, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đăng nhập hệ thống đối tác thật, không đọc/ghi Secrets, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA01: { label:'SA01 – Quản lý nhà xe/tenant', prompt:`TRA SOÁT & SỬA LỖI SÂU SA01 – QUẢN LÝ TENANT
Rà soát danh sách, tạo, cập nhật, kích hoạt/tạm khóa tenant, phân tách dữ liệu và quản lý domain. Truy nguyên lỗi UI, API, RPC, RLS và quyền truy cập; ngăn tenant này xem/sửa dữ liệu tenant khác. Bổ sung kiểm thử quyền chủ nhà xe và Super Admin. Chỉ sửa SA01, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không truy cập SV1/SV2 hoặc dữ liệu tenant thật; không đổi quyền nhạy cảm, Secrets hay Production khi chưa được duyệt; không tự merge. Báo cáo lỗi gốc, sửa đổi, PASS/FAIL và PR.` },
  SA02: { label:'SA02 – Gói dịch vụ & thuê bao', prompt:`TRA SOÁT & SỬA LỖI SÂU SA02 – GÓI DỊCH VỤ
Rà soát Trial/Basic/Premium, thời hạn, gia hạn, trạng thái thuê bao, giới hạn tính năng và cơ chế thực thi quyền lợi. Truy nguyên lỗi tính gói, hết hạn, nâng/hạ gói và đồng bộ giao diện/API. Bổ sung kiểm thử biên và ngăn tenant dùng vượt quyền lợi. Chỉ sửa SA02, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không giao dịch thật, không thay billing/Secrets/Production, không truy cập SV1/SV2, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA03: { label:'SA03 – Tài khoản quản trị nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA03 – TÀI KHOẢN QUẢN TRỊ
Rà soát đăng nhập, tạo/mời tài khoản, phiên, thu hồi quyền, khóa/mở khóa và vòng đời tài khoản quản trị. Kiểm tra xác thực phía máy chủ, chống leo thang đặc quyền, phiên hết hạn và audit. Bổ sung kiểm thử người chưa xác thực, admin thường và quyền bị thu hồi. Chỉ sửa SA03, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/sửa tài khoản thật, không thay Secrets/MFA/Production hoặc quyền nhạy cảm khi chưa duyệt; không truy cập SV1/SV2, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA04: { label:'SA04 – AI Platform & mô hình', prompt:`TRA SOÁT & SỬA LỖI SÂU SA04 – AI PLATFORM
Rà soát danh mục provider/model, cấu hình năng lực, bật/tắt, thứ tự fallback, giới hạn Free Tier và xử lý lỗi/quota. Kiểm tra không lộ API key, không gọi provider bị cấm, không tự chuyển sang mô hình trả phí; kiểm thử fallback và trạng thái hết quota. Chỉ sửa SA04, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/ghi Secrets thật, không phát sinh chi phí, không gọi dịch vụ trả phí, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA05: { label:'SA05 – AI Self-Healing & Code Agent', prompt:`TRA SOÁT & SỬA LỖI SÂU SA05 – AI SELF-HEALING
Rà soát quét nhanh/sâu, phân loại phạm vi, lịch chạy, Emergency Stop, dispatch OpenCode, giới hạn vòng sửa, nhánh sửa riêng và PR. Truy nguyên lỗi khiến agent không nhận việc/không sửa tiếp; ngăn vòng lặp, sửa sai module, lộ secrets và tự merge/deploy. Kiểm thử dừng khẩn cấp, quota, lỗi CI và quyền worker. Chỉ sửa SA05, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không truy cập SV1/SV2, không dùng Arena/OpenRouter/SambaNova/Workers AI, không Production deploy, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA06: { label:'SA06 – Giám sát & cảnh báo nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA06 – GIÁM SÁT NỀN TẢNG
Rà soát telemetry, trạng thái dịch vụ, độ mới dữ liệu, cảnh báo, lịch sử sự cố và xử lý nguồn dữ liệu thiếu. Phân biệt rõ healthy/degraded/unknown; không hiển thị xanh khi thiếu dữ liệu. Kiểm thử timeout, stale data, nguồn lỗi và cảnh báo trùng. Chỉ sửa SA06, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Chỉ dùng dữ liệu kỹ thuật tối thiểu; không truy cập dữ liệu nghiệp vụ tenant, SV1/SV2 hoặc Production. Không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA07: { label:'SA07 – Hạ tầng & cơ sở dữ liệu', prompt:`TRA SOÁT & SỬA LỖI SÂU SA07 – HẠ TẦNG & DATABASE
Rà soát cấu hình hiển thị hạ tầng, health check, trạng thái kết nối, cảnh báo và xử lý lỗi nhà cung cấp. Truy nguyên sai lệch trạng thái, timeout và lỗi kiểm tra; bảo đảm fail-closed khi không xác minh được. Chỉ sửa SA07, tạo nhánh/PR riêng, kiểm thử bằng mock/local đến PASS.
An toàn: Tuyệt đối không truy cập/đụng SV1 (tgtpapp), không dùng SV2; không chạy SQL, migration, backup/restore, thay Secrets, cấu hình hoặc hạ tầng thật; không Production/merge. Nếu cần quyền nhạy cảm, dừng xin duyệt.` },
  SA08: { label:'SA08 – Bảo mật nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA08 – BẢO MẬT NỀN TẢNG
Rà soát RBAC, phân quyền API/RPC, audit, OTP/MFA, lockout, phiên đăng nhập và bảo vệ Secrets. Tìm lỗi bypass giao diện, leo thang quyền, thiếu kiểm tra server-side và lộ thông tin. Bổ sung kiểm thử adversarial cho từng vai trò; mặc định từ chối khi không rõ quyền. Chỉ sửa SA08, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không tự cấp quyền, thay Secrets/MFA thật, không truy cập SV1/SV2, không Production deploy hoặc tự merge. Thay đổi quyền nhạy cảm phải dừng xin chủ sở hữu phê duyệt.` },
  SA09: { label:'SA09 – Di dời hạ tầng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA09 – SUPER ADMIN MIGRATION
Kiểm tra toàn bộ giao diện, RPC, Edge Function, database và phân quyền. Chặn vượt bước, bỏ qua quy trình, xác nhận hoàn tất giả. Bắt buộc bằng chứng xác thực cho Backup, Migration, Testing, Cutover và Rollback. Ngăn Super Admin tự phê duyệt Cutover. Bổ sung audit log và kiểm thử các tình huống vượt quyền. Chỉ sửa SA09, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không truy cập SV1/SV2; không di dời dữ liệu thật, Cutover hoặc Production deploy; không tự cấp quyền Platform Owner; không tự merge. Nếu cần thay đổi quyền nhạy cảm, dừng xin chủ sở hữu phê duyệt. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA10: { label:'SA10 – Dashboard & báo cáo nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA10 – DASHBOARD & BÁO CÁO
Rà soát chỉ số tổng quan, số tenant, trạng thái hệ thống, bộ lọc, thời gian cập nhật và tính nhất quán báo cáo. Truy nguyên dữ liệu sai, đếm trùng, thiếu nguồn và trạng thái stale; bảo đảm dashboard không đọc/hiển thị dữ liệu nghiệp vụ riêng tư của tenant. Bổ sung kiểm thử dữ liệu rỗng, lỗi nguồn và quyền truy cập. Chỉ sửa SA10, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Chỉ dùng metadata nền tảng và số liệu tổng hợp tối thiểu; không đọc/xuất dữ liệu nghiệp vụ tenant, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` }
};
const field: CSSProperties = { padding:'9px 10px', border:'1px solid var(--line)', borderRadius:8, background:'var(--surface)', color:'var(--text)', minWidth:0 };
const panel: React.CSSProperties = { border:'1px solid var(--line)', borderRadius:12, padding:16, background:'var(--surface)', marginBottom:14 };
export function SuperAdminSelfHealing() {
  const [settings,setSettings] = useState<Settings>(DEFAULT);
  const [runs,setRuns] = useState<Run[]>([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [datesText,setDatesText] = useState('');
  const [selectedTaskModule,setSelectedTaskModule] = useState('SA05');
  const [taskPrompt,setTaskPrompt] = useState(MODULE_PROMPTS.SA05.prompt);
  const [modulePickerOpen,setModulePickerOpen] = useState(false);
  const [opencodeTask,setOpencodeTask] = useState<{task_id:string;issue_number:number;issue_url:string;status:string;workflow_url?:string;workflow_run_id?:number}|null>(null);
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
      setMessage('Đã sao chép prompt ' + selectedTaskModule + '.');
    } catch {
      setMessage('Không thể truy cập clipboard trên thiết bị này. Hãy chọn toàn bộ nội dung trong khung prompt và sao chép thủ công.');
    }
  }
  async function dispatchOpenCodeTask() {
    if (selectedTaskModule !== 'SA05') { setMessage('Hiện workflow chỉ cho phép giao trực tiếp SA05; các module khác chỉ sao chép prompt.'); return; }
    setBusy(true);setMessage('');
    try {
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'opencode_dispatch',module:selectedTaskModule,prompt:taskPrompt}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setOpencodeTask({task_id:String(data.task_id),issue_number:Number(data.issue_number),issue_url:String(data.issue_url),status:String(data.status ?? 'queued')});
      setMessage('GitHub đã nhận nhiệm vụ SA05. OpenCode đang chờ workflow khởi chạy; chưa có nghĩa là đã bắt đầu sửa.');
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
  }
  async function refreshOpenCodeTask() {
    if(!opencodeTask) return;
    setBusy(true);
    try {
      const {data,error}=await supabase.functions.invoke('platform-self-heal',{body:{action:'opencode_status',issue_number:opencodeTask.issue_number}});
      if(error) throw new Error(error.message);
      if(data?.error) throw new Error(String(data.error));
      setOpencodeTask(v=>v?({...v,...data}):v);
    } catch(e) { setMessage(formatPlatformError(e)); }
    finally { setBusy(false); }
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
        <div><b>Khung giao việc OpenCode</b><p className="small muted" style={{margin:'4px 0 0'}}>Chọn module để nạp prompt; chỉ SA05 hiện được phép dispatch thật.</p></div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button className="btn" type="button" onClick={()=>void copyTaskPrompt()}>Sao chép prompt</button>
          <button className="btn primary" type="button" disabled={busy||selectedTaskModule!=='SA05'} onClick={()=>void dispatchOpenCodeTask()}>Giao OpenCode</button>
        </div>
      </div>
      <div style={{display:'block',marginTop:10}}>
        <label id="opencode-module-label" style={{display:'block',fontWeight:600,marginBottom:5}}>Chọn module</label>
        <div style={{position:'relative',width:'100%'}}>
          <button
            type="button"
            className="btn"
            aria-labelledby="opencode-module-label"
            aria-haspopup="listbox"
            aria-expanded={modulePickerOpen}
            onClick={()=>setModulePickerOpen(value=>!value)}
            onKeyDown={event=>{if(event.key==='Escape')setModulePickerOpen(false);}}
            style={{...field,width:'100%',display:'flex',alignItems:'center',justifyContent:'space-between',textAlign:'left',fontSize:14,minHeight:42}}
          >
            <span>{MODULE_PROMPTS[selectedTaskModule].label}</span><span aria-hidden="true">{modulePickerOpen?'▴':'▾'}</span>
          </button>
          {modulePickerOpen?<div
            role="listbox"
            aria-labelledby="opencode-module-label"
            aria-activedescendant={`opencode-module-${selectedTaskModule}`}
            onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();setModulePickerOpen(false);}}}
            style={{position:'absolute',zIndex:30,top:'calc(100% + 4px)',left:0,right:0,maxHeight:'min(55vh, 360px)',overflowY:'auto',overscrollBehavior:'contain',border:'1px solid var(--line)',borderRadius:10,background:'var(--surface)',boxShadow:'0 12px 32px rgba(0,0,0,.22)',padding:6}}
          >
            <div role="group" aria-label="TMS – 10 module nghiệp vụ">
              <div style={{padding:'7px 9px',fontSize:11,fontWeight:700,color:'var(--muted)'}}>TMS – 10 MODULE NGHIỆP VỤ</div>
              {Object.entries(MODULE_PROMPTS).filter(([key])=>key.startsWith('M')).map(([key,item])=><button
                key={key} id={`opencode-module-${key}`} type="button" role="option" aria-selected={selectedTaskModule===key}
                onClick={()=>{setSelectedTaskModule(key);setTaskPrompt(item.prompt);setModulePickerOpen(false);}}
                style={{display:'block',width:'100%',textAlign:'left',padding:'8px 10px',minHeight:38,border:0,borderRadius:7,background:selectedTaskModule===key?'var(--surface-hover, rgba(100,130,180,.18))':'transparent',color:'var(--text)',fontSize:13,lineHeight:1.35,cursor:'pointer',whiteSpace:'normal'}}
              >{item.label}</button>)}
            </div>
            <div role="group" aria-label="Super Admin – 10 module nền tảng">
              <div style={{padding:'7px 9px',fontSize:11,fontWeight:700,color:'var(--muted)'}}>SUPER ADMIN – 10 MODULE NỀN TẢNG</div>
              {Object.entries(MODULE_PROMPTS).filter(([key])=>key.startsWith('SA')).map(([key,item])=><button
                key={key} id={`opencode-module-${key}`} type="button" role="option" aria-selected={selectedTaskModule===key}
                onClick={()=>{setSelectedTaskModule(key);setTaskPrompt(item.prompt);setModulePickerOpen(false);}}
                style={{display:'block',width:'100%',textAlign:'left',padding:'8px 10px',minHeight:38,border:0,borderRadius:7,background:selectedTaskModule===key?'var(--surface-hover, rgba(100,130,180,.18))':'transparent',color:'var(--text)',fontSize:13,lineHeight:1.35,cursor:'pointer',whiteSpace:'normal'}}
              >{item.label}</button>)}
            </div>
          </div>:null}
        </div>
      </div>
      <label style={{display:'block',marginTop:10}}>Nội dung nhiệm vụ
        <textarea aria-label="Prompt giao việc OpenCode" rows={12} value={taskPrompt} onChange={e=>setTaskPrompt(e.target.value)} style={{...field,width:'100%',display:'block',marginTop:5,fontFamily:'ui-monospace, SFMono-Regular, Menlo, monospace',fontSize:12,lineHeight:1.5,resize:'vertical'}} />
      </label>
      {selectedTaskModule!=='SA05'?<p className="small muted" style={{marginBottom:0}}>Module này chưa được cấp workflow dispatch riêng. Bạn vẫn có thể sao chép prompt; nút giao thật chỉ mở cho SA05.</p>:null}
      {opencodeTask?<div style={{marginTop:10,padding:10,border:'1px solid var(--line)',borderRadius:8}}>
        <b>Nhiệm vụ OpenCode #{opencodeTask.issue_number}</b>
        <p className="small" style={{margin:'5px 0'}}>Task ID: <code>{opencodeTask.task_id}</code> · Trạng thái: <b>{opencodeTask.status}</b></p>
        <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
          <a href={opencodeTask.issue_url} target="_blank" rel="noreferrer">Issue nhiệm vụ</a>
          {opencodeTask.workflow_url?<a href={opencodeTask.workflow_url} target="_blank" rel="noreferrer">Workflow log</a>:null}
          <button className="btn" type="button" disabled={busy} onClick={()=>void refreshOpenCodeTask()}>Cập nhật trạng thái</button>
        </div>
      </div>:null}
      <p className="small muted" style={{marginBottom:0}}>Dispatch chỉ được xác nhận khi GitHub nhận workflow. Trạng thái chạy/hoàn tất được đọc từ workflow thật; không giả lập.</p>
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
          <b>{r.mode==='manual'?'Chạy thủ công':'Theo lịch'} · {platformStatusLabel(r.status, r.status === 'failure' ? 'Thất bại' : 'Chưa xác định')}</b>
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
