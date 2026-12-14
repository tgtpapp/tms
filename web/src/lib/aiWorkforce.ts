// Phase 02.5 — lớp dữ liệu AI Workforce (gọi Supabase).
// Kiểu dữ liệu + phân loại lỗi + tên bảng/RPC nằm ở `aiWorkforceLogic.ts` (thuần, test được bằng Node).
//
// Nguyên tắc: chỉ đọc/ghi bảng THẬT của Backend Phase 02.4, không dữ liệu mẫu.
// Quyền do DATABASE quyết định; lớp này chỉ trình bày lỗi cho đúng nghĩa.

import { supabase } from './supabase';
import { config } from '../config';
import {
  TBL, RPC, toFailure, buildProbe, isNetworkError, probeRpcFromCatalog, probeTableFromCatalog,
  listRpcsFromSpec, listTablesFromSpec, buildCatalogHeaders, REQUIRED_TABLES, REQUIRED_RPCS,
  type CatalogResult, type OpenApiSpec,
  type AgentStatus, type AiActivity, type AiAgent, type AiApproval, type AiTask,
  type ApprovalStatus, type BackendProbe, type WorkforceDeps, type WorkforceResult,
} from './aiWorkforceLogic';

export * from './aiWorkforceLogic';

// ---------------------------------------------------------------- Dò Backend đã sẵn sàng chưa

/**
 * Đọc catalog của PostgREST: `GET {supabaseUrl}/rest/v1/` trả OpenAPI mô tả các bảng và RPC
 * mà API công bố. ĐÂY LÀ THAO TÁC CHỈ ĐỌC — không thực thi hàm nào.
 *
 * Vì sao không dùng `supabase.rpc(name)` để dò (lỗi đã sửa):
 *  - RPC ghi dữ liệu có thể chạy thật nếu mọi tham số có giá trị mặc định;
 *  - "hàm có nhưng thiếu tham số" và "hàm không có" đều trả lỗi, chỉ khác câu chữ ⇒ dễ nhận nhầm;
 *  - không tách được "tồn tại" với "tài khoản này có quyền gọi".
 */
async function loadCatalog(): Promise<CatalogResult> {
  const base = config.supabaseUrl.replace(/\/$/, '');
  if (!base || base.includes('cau-hinh-thieu')) {
    return { ok: false, status: 'unknown_check', detail: 'Chưa cấu hình địa chỉ máy chủ.' };
  }
  try {
    // Không có phiên thì dừng, không gửi request catalog dưới vai trò anon.
    const { data: authData, error: authError } = await supabase.auth.getSession();
    if (authError || !authData.session?.access_token) {
      return { ok: false, status: 'permission_error', detail: 'Không tìm thấy phiên đăng nhập để kiểm tra quyền AI Workforce.' };
    }
    const res = await fetch(`${base}/rest/v1/`, {
      method: 'GET',
      headers: buildCatalogHeaders(config.supabasePublishableKey, authData.session.access_token),
    });
    if (res.status === 401 || res.status === 403) {
      // HTTP 401/403 của catalog không chứng minh từng RPC thiếu quyền.
      return { ok: false, status: 'unknown_check', detail: `Catalog PostgREST không cho phép đọc (HTTP ${res.status}); chưa đủ căn cứ kết luận RPC thiếu quyền.` };
    }
    if (!res.ok) {
      return { ok: false, status: 'server_error', detail: `Máy chủ trả HTTP ${res.status} khi đọc catalog.` };
    }
    const spec = (await res.json()) as OpenApiSpec;
    return { ok: true, rpcs: listRpcsFromSpec(spec), tables: listTablesFromSpec(spec) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      status: isNetworkError(msg) ? 'network_error' : 'unknown_check',
      detail: `Không đọc được catalog: ${msg}`,
    };
  }
}

/**
 * Dò toàn bộ bảng + RPC bắt buộc của AI Workforce.
 *
 * - RPC: dựa HOÀN TOÀN vào catalog (`/rest/v1/`), không gọi hàm. Catalog nói sự tồn tại;
 *   quyền gọi là chuyện của từng người dùng, do server quyết định lúc thao tác thật.
 * - Bảng: đọc thử bằng truy vấn rỗng (`head` + `limit 0`) — chỉ đọc, và cho biết đúng
 *   "tài khoản này có đọc được bảng hay không" (RLS áp dụng), khác với "bảng có tồn tại".
 *   Đọc thử bị chặn quyền ⇒ ghi `permission_error`, không phải `missing`.
 *
 * Không bao giờ ném: mọi lỗi được ghi thành trạng thái của từng đối tượng.
 */
export async function probeBackend(): Promise<BackendProbe[]> {
  const catalog = await loadCatalog();
  const out: BackendProbe[] = [];

  for (const t of REQUIRED_TABLES) {
    try {
      const { error } = await supabase.from(t.name).select('*', { head: true, count: 'exact' }).limit(0);
      if (!error) {
        out.push({ name: t.name, kind: 'table', status: 'ready', ready: true, note: t.note });
        continue;
      }
      // Bảng đọc được nhưng bị chặn quyền ⇒ vẫn là "có tồn tại", chỉ thiếu quyền
      const p = buildProbe(t, 'table', { kind: 'error', message: error.message, code: error.code });
      out.push(p);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Đọc thử ném ra (mạng): dùng catalog làm nguồn thứ hai thay vì đoán
      out.push(probeTableFromCatalog(t, catalog.ok ? catalog : { ok: false, status: isNetworkError(msg) ? 'network_error' : 'unknown_check', detail: msg }));
    }
  }

  for (const r of REQUIRED_RPCS) out.push(probeRpcFromCatalog(r, catalog));

  return out;
}

/** Bộ phụ thuộc thật cho lớp điều phối (dùng trong component và test tích hợp). */
export const realDeps: WorkforceDeps = {
  probe: probeBackend,
  listAgents,
  listTasks: () => listTasks(),
  listApprovals,
  listActivity: () => listActivity(),
};

// ---------------------------------------------------------------- Đọc dữ liệu

export async function listAgents(): Promise<WorkforceResult<AiAgent[]>> {
  const { data, error } = await supabase.from(TBL.agents)
    .select('id, code, name, role, expertise, description, status, scope, created_at, updated_at')
    .order('name', { ascending: true });
  if (error) return toFailure(error, 'danh mục nhân viên AI');
  return { ok: true, data: (data ?? []) as AiAgent[] };
}

export async function listTasks(agentId?: string): Promise<WorkforceResult<AiTask[]>> {
  let q = supabase.from(TBL.tasks)
    .select('id, agent_id, title, status, progress, result, error, created_at, finished_at, execution_state, attempt_count, max_attempts, retry_after')
    .order('created_at', { ascending: false }).limit(200);
  if (agentId) q = q.eq('agent_id', agentId);
  const { data, error } = await q;
  if (error) return toFailure(error, 'danh sách nhiệm vụ');
  return { ok: true, data: (data ?? []) as AiTask[] };
}

/** Hàng đợi phê duyệt. Mặc định chỉ lấy yêu cầu đang chờ — việc của người vận hành. */
export async function listApprovals(status: ApprovalStatus | 'all' = 'cho_duyet'): Promise<WorkforceResult<AiApproval[]>> {
  let q = supabase.from(TBL.approvals)
    .select('id, agent_id, task_id, action, impact, status, requested_at, decided_at, decided_by, decision_note')
    .order('requested_at', { ascending: false }).limit(200);
  if (status !== 'all') q = q.eq('status', status);
  const { data, error } = await q;
  if (error) return toFailure(error, 'hàng đợi phê duyệt');
  return { ok: true, data: (data ?? []) as AiApproval[] };
}

export async function listActivity(agentId?: string): Promise<WorkforceResult<AiActivity[]>> {
  let q = supabase.from(TBL.activity)
    .select('id, agent_id, task_id, level, message, created_at')
    .order('created_at', { ascending: false }).limit(300);
  if (agentId) q = q.eq('agent_id', agentId);
  const { data, error } = await q;
  if (error) return toFailure(error, 'nhật ký hoạt động');
  return { ok: true, data: (data ?? []) as AiActivity[] };
}

// ---------------------------------------------------------------- Ghi dữ liệu (server là nơi quyết định)

/** Tạm dừng / kích hoạt một nhân viên AI. Ghi qua RPC để server kiểm quyền và ghi nhật ký. */
export async function setAgentStatus(agentId: string, status: Extract<AgentStatus, 'hoat_dong' | 'tam_dung'>): Promise<WorkforceResult<null>> {
  const { error } = await supabase.rpc(RPC.setAgentStatus, { p_agent: agentId, p_status: status });
  if (error) return toFailure(error, 'đổi trạng thái nhân viên AI');
  return { ok: true, data: null };
}

/** Giao nhiệm vụ cho một nhân viên AI. */
export async function assignTask(agentId: string, title: string, scope?: string[]): Promise<WorkforceResult<{ id: string }>> {
  if (!title.trim()) return { ok: false, code: 'invalid', message: 'Nhập nội dung nhiệm vụ.' };
  const { data, error } = await supabase.rpc(RPC.assignTask, {
    p_agent: agentId, p_title: title.trim(), p_scope: scope ?? null,
  });
  if (error) return toFailure(error, 'giao nhiệm vụ');
  return { ok: true, data: data as { id: string } };
}

/** Dừng nhiệm vụ đang chạy (nếu backend cho phép). */
export async function cancelTask(taskId: string, reason?: string): Promise<WorkforceResult<null>> {
  const { error } = await supabase.rpc(RPC.cancelTask, { p_task: taskId, p_reason: reason ?? null });
  if (error) return toFailure(error, 'dừng nhiệm vụ');
  return { ok: true, data: null };
}

/**
 * Người có thẩm quyền phê duyệt / từ chối.
 * AI KHÔNG được gọi được hàm này: quyền kiểm ở server, và thiết kế 02.4 phải chặn
 * trường hợp người duyệt chính là tác nhân AI đã tạo yêu cầu.
 */
export async function decideApproval(id: string, approve: boolean, note?: string): Promise<WorkforceResult<null>> {
  const { error } = await supabase.rpc(RPC.decideApproval, {
    p_id: id, p_approve: approve, p_note: note ?? null,
  });
  if (error) return toFailure(error, approve ? 'phê duyệt' : 'từ chối');
  return { ok: true, data: null };
}


/** Gọi Edge Function Worker thật; mọi quyền và tenant được xác minh lại ở server. */
export async function runTask(taskId: string): Promise<WorkforceResult<{
  task_id: string;
  result: unknown;
  approval_id: string | null;
}>> {
  if (!taskId.trim()) return { ok: false, code: 'invalid', message: 'Thiếu mã nhiệm vụ.' };
  const { data, error } = await supabase.functions.invoke('ai-task-worker', {
    body: { task_id: taskId },
  });
  if (error) return toFailure(error, 'thực thi nhiệm vụ AI');
  if (!data || data.ok !== true || typeof data.task_id !== 'string') {
    return {
      ok: false,
      code: 'unknown',
      message: typeof data?.error === 'string' ? data.error : 'Worker chưa xác nhận hoàn tất nhiệm vụ.',
    };
  }
  return {
    ok: true,
    data: {
      task_id: data.task_id,
      result: data.result,
      approval_id: typeof data.approval_id === 'string' ? data.approval_id : null,
    },
  };
}
