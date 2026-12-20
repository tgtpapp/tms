// Phase 02.5 — lớp dữ liệu AI Workforce (gọi Supabase).
// Kiểu dữ liệu + phân loại lỗi + tên bảng/RPC nằm ở `aiWorkforceLogic.ts` (thuần, test được bằng Node).
//
// Nguyên tắc: chỉ đọc/ghi bảng THẬT của Backend Phase 02.4, không dữ liệu mẫu.
// Quyền do DATABASE quyết định; lớp này chỉ trình bày lỗi cho đúng nghĩa.

import { supabase } from './supabase';
import {
  TBL, RPC, toFailure, buildProbe, buildRpcProbe, classifyWorkerFailure, REQUIRED_TABLES, REQUIRED_RPCS,
  type AgentStatus, type AiActivity, type AiAgent, type AiApproval, type AiCapability, type AiRoleTemplate, type AiTask,
  type NewAgentForm,
  type ApprovalStatus, type BackendProbe, type WorkforceDeps, type WorkforceResult,
} from './aiWorkforceLogic';

export * from './aiWorkforceLogic';

// ---------------------------------------------------------------- Dò Backend đã sẵn sàng chưa

/**
 * Dò RPC qua một hàm kiểm tra CHỈ ĐỌC được triển khai riêng.
 * Không phụ thuộc OpenAPI catalog (có thể bị tắt trên PostgREST), và tuyệt đối
 * không gọi thử các RPC nghiệp vụ có khả năng ghi dữ liệu.
 */
export async function probeBackend(): Promise<BackendProbe[]> {
  const out: BackendProbe[] = [];

  for (const t of REQUIRED_TABLES) {
    try {
      const { error } = await supabase.from(t.name).select('*', { head: true, count: 'exact' }).limit(0);
      if (!error) {
        out.push({ name: t.name, kind: 'table', status: 'ready', ready: true, note: t.note });
      } else {
        out.push(buildProbe(t, 'table', { kind: 'error', message: error.message, code: error.code }));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.push(buildProbe(t, 'table', { kind: 'error', message: msg }));
    }
  }

  const { data, error } = await supabase.rpc('ai_workforce_probe');
  if (error) {
    for (const r of REQUIRED_RPCS) {
      out.push(buildProbe(r, 'rpc', { kind: 'error', message: error.message, code: error.code }));
    }
    return out;
  }

  const rows = Array.isArray(data) ? data as Array<{ name: string; is_present: boolean; can_execute: boolean }> : [];
  const byName = new Map(rows.map((row) => [row.name, row]));
  for (const r of REQUIRED_RPCS) out.push(buildRpcProbe(r, byName.get(r.name)));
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
    .select('id, code, name, role, expertise, description, status, scope, capabilities, template_code, revoked_at, revoked_reason, created_at, updated_at')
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

/**
 * Tra tên người dùng theo id (A8 — tab Phê duyệt hiển thị tên thay cho uuid thô).
 * Chỉ lấy cột full_name trong nhà xe của mình (RLS app_users đã giới hạn); lỗi tra tên
 * không làm hỏng màn hình — giao diện tự rút gọn uuid khi không có tên.
 */
export async function listUserNames(ids: string[]): Promise<WorkforceResult<Map<string, string>>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (uniq.length === 0) return { ok: true, data: new Map() };
  const { data, error } = await supabase.from('app_users').select('id, full_name').in('id', uniq);
  if (error) return toFailure(error, 'tên người quyết định');
  return { ok: true, data: new Map(((data ?? []) as { id: string; full_name: string }[]).map((u) => [u.id, u.full_name])) };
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
  const after = await supabase.from(TBL.approvals).select('status').eq('id', id).maybeSingle();
  if (after.error) return toFailure(after.error, 'kiểm tra trạng thái phê duyệt');
  if (after.data?.status === 'het_han') return { ok: false, code: 'invalid', message: 'Yêu cầu đã hết hạn; không thể phê duyệt hoặc từ chối.' };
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
  if (error) return await workerInvokeFailure(error);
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

// ---------------------------------------------------------------- Phase 02.8 — AI Collaboration

export type CollaborationRunStatus =
  | 'queued' | 'running' | 'waiting_approval' | 'succeeded' | 'partial' | 'failed' | 'cancelled';

export type CollaborationTaskInput = {
  key: string;
  agent_id: string;
  title: string;
  depends_on?: string[];
  scope?: string[];
};

export type CollaborationRunSummary = {
  id: string;
  goal: string;
  status: CollaborationRunStatus;
  created_by: string;
  created_at: string;
  finished_at: string | null;
  deadline_at: string | null;
  max_parallel_tasks: number;
  error: string | null;
};

export type CollaborationTask = {
  key: string;
  task_id: string;
  agent_id: string;
  title: string;
  status: 'queued' | 'claimed' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled';
  progress: number | null;
  result: unknown;
  error: string | null;
  retry_after: string | null;
  depends_on: string[];
};

export type CollaborationRun = {
  id: string;
  goal: string;
  status: CollaborationRunStatus;
  created_by: string;
  can_execute: boolean;
  created_at: string;
  deadline_at: string | null;
  max_parallel_tasks: number;
  error: string | null;
  result: unknown;
  tasks: CollaborationTask[];
};

/** Danh sách run theo tenant; RLS quyết định phạm vi dữ liệu được xem. */
export async function listCollaborationRuns(): Promise<WorkforceResult<CollaborationRunSummary[]>> {
  const { data, error } = await supabase.from('ai_collaboration_runs')
    .select('id, goal, status, created_by, created_at, finished_at, deadline_at, max_parallel_tasks, error')
    .order('created_at', { ascending: false }).limit(30);
  if (error) return toFailure(error, 'danh sách phối hợp AI');
  return { ok: true, data: (data ?? []) as CollaborationRunSummary[] };
}

/** Tạo DAG qua RPC; server kiểm tenant, capability, chu trình, giới hạn và idempotency. */
export async function createCollaborationRun(
  goal: string,
  tasks: CollaborationTaskInput[],
  idempotencyKey: string,
  maxParallelTasks = 2,
  deadlineAt?: string | null,
): Promise<WorkforceResult<{ run_id: string; existing: boolean }>> {
  if (!goal.trim() || tasks.length === 0) {
    return { ok: false, code: 'invalid', message: 'Nhập mục tiêu và ít nhất một nhiệm vụ.' };
  }
  const { data, error } = await supabase.rpc('ai_collaboration_create', {
    p_goal: goal.trim(),
    p_tasks: tasks,
    p_idempotency_key: idempotencyKey,
    p_max_parallel_tasks: maxParallelTasks,
    p_deadline_at: deadlineAt ?? null,
  });
  if (error) return toFailure(error, 'tạo quy trình phối hợp AI');
  if (!data || typeof data.run_id !== 'string') {
    return { ok: false, code: 'unknown', message: 'Máy chủ chưa xác nhận mã quy trình phối hợp.' };
  }
  return { ok: true, data: { run_id: data.run_id, existing: data.existing === true } };
}

/** Đọc trạng thái và kết quả từng Agent trong run. */
export async function getCollaborationRun(runId: string): Promise<WorkforceResult<CollaborationRun>> {
  const { data, error } = await supabase.rpc('ai_collaboration_get', { p_run: runId });
  if (error) return toFailure(error, 'chi tiết quy trình phối hợp AI');
  if (!data || typeof data.id !== 'string' || !Array.isArray(data.tasks)) {
    return { ok: false, code: 'unknown', message: 'Dữ liệu quy trình phối hợp không hợp lệ.' };
  }
  return { ok: true, data: data as CollaborationRun };
}

/** Hủy run và các task con qua RPC; trigger xử lý đồng bộ trạng thái/audit. */
export async function cancelCollaborationRun(runId: string, reason?: string): Promise<WorkforceResult<null>> {
  const { error } = await supabase.rpc('ai_collaboration_cancel', {
    p_run: runId, p_reason: reason ?? 'Người vận hành hủy',
  });
  if (error) return toFailure(error, 'hủy quy trình phối hợp AI');
  return { ok: true, data: null };
}

/**
 * Đọc thân phản hồi lỗi của Edge Function (JSON `{ error }` hoặc `{ ok:false, state, reason }`)
 * rồi phân loại cho đúng nguyên nhân. supabase-js chỉ trả câu "non-2xx status code" chung chung;
 * nếu dừng ở đó thì người vận hành sẽ không phân biệt được hết quota, chưa kết nối Gemini,
 * nhiệm vụ đang chờ thử lại hay thiếu quyền.
 */
async function workerInvokeFailure(error: unknown): Promise<WorkforceResult<never>> {
  const ctx = (error as { context?: { status?: number; json?: () => Promise<unknown> } } | null)?.context;
  let body: unknown = null;
  if (ctx && typeof ctx.json === 'function') {
    try { body = await ctx.json(); } catch { body = null; }
  }
  const failure = classifyWorkerFailure({
    name: (error as { name?: string } | null)?.name ?? null,
    message: (error as { message?: string } | null)?.message ?? null,
    status: typeof ctx?.status === 'number' ? ctx.status : null,
    body,
  });
  return { ok: false, code: failure.code, message: failure.message };
}

/** Thu hồi quyền nhân viên AI (dừng agent, ghi dấu, hủy nhiệm vụ dở) — server kiểm quyền và ghi nhật ký. */
export async function revokeAgent(agentId: string, reason: string): Promise<WorkforceResult<null>> {
  const trimmed = reason.trim();
  if (trimmed.length < 3) return { ok: false, code: 'invalid', message: 'Ghi lý do thu hồi (ít nhất 3 ký tự).' };
  const { error } = await supabase.rpc(RPC.revokeAgent, { p_agent: agentId, p_reason: trimmed });
  if (error) return toFailure(error, 'thu hồi quyền nhân viên AI');
  return { ok: true, data: null };
}

/** Gỡ thu hồi quyền — agent về `tam_dung`, chờ người có quyền kích hoạt lại. */
export async function restoreAgent(agentId: string): Promise<WorkforceResult<null>> {
  const { error } = await supabase.rpc(RPC.restoreAgent, { p_agent: agentId, p_capabilities: null });
  if (error) return toFailure(error, 'khôi phục nhân viên AI');
  return { ok: true, data: null };
}

/** Danh mục nghiệp vụ AI (chỉ đọc; quyền cấp do backend quyết định). */
export async function listCapabilityCatalog(): Promise<WorkforceResult<AiCapability[]>> {
  const { data, error } = await supabase.from(TBL.capabilities)
    .select('code, name, mo_ta, permission_code, chi_doc, nhom')
    .order('code', { ascending: true });
  if (error) return toFailure(error, 'danh mục nghiệp vụ AI');
  return { ok: true, data: (data ?? []) as AiCapability[] };
}

/** Danh mục vị trí nhân viên AI kèm nghiệp vụ mặc định (mã trong `ai_role_templates`). */
export async function listRoleTemplates(): Promise<WorkforceResult<AiRoleTemplate[]>> {
  const { data, error } = await supabase.from(TBL.roleTemplates).select('code, name, capabilities').order('code', { ascending: true });
  if (error) return toFailure(error, 'danh mục vị trí nhân viên AI');
  return {
    ok: true,
    data: ((data ?? []) as { code: string; name: string | null; capabilities: string[] | null }[]).map((row) => ({
      code: row.code,
      name: row.name ?? row.code,
      capabilities: Array.isArray(row.capabilities) ? row.capabilities : [],
    })),
  };
}

/**
 * Tạo nhân viên AI mới. Backend kiểm mã/tên/vị trí và **chặn nâng quyền**: nghiệp vụ mặc định của vị trí
 * chỉ được cấp khi người tạo có đủ mã quyền tương ứng. Ghi nhật ký `Đã tạo nhân viên AI …`.
 */
export async function createAgent(
  form: NewAgentForm,
): Promise<WorkforceResult<{ id: string }>> {
  const { data, error } = await supabase.rpc(RPC.createAgent, {
    p_code: form.code.trim().toLowerCase(),
    p_name: form.name.trim(),
    p_template: form.template,
    p_capabilities: null,
    p_description: form.description.trim() || null,
  });
  if (error) return toFailure(error, 'tạo nhân viên AI');
  const id = (data as { id?: unknown } | null)?.id;
  if (typeof id !== 'string') {
    return { ok: false, code: 'unknown', message: 'Máy chủ chưa xác nhận mã nhân viên AI vừa tạo.' };
  }
  return { ok: true, data: { id } };
}

/**
 * Đổi nghiệp vụ của một nhân viên AI. Backend tự kiểm: nghiệp vụ phải thuộc vị trí của nhân viên
 * và người thao tác phải có mã quyền tương ứng (chặn nâng quyền); mọi thay đổi đều ghi nhật ký.
 */
export async function setAgentCapabilities(
  agentId: string,
  capabilities: string[],
): Promise<WorkforceResult<null>> {
  const { error } = await supabase.rpc(RPC.setAgentCapabilities, {
    p_agent: agentId,
    p_capabilities: capabilities,
  });
  if (error) return toFailure(error, 'cập nhật nghiệp vụ nhân viên AI');
  return { ok: true, data: null };
}

// ---------------------------------------------------------------- Trạng thái kết nối AI của nhà xe
// `tenant_gemini_connection('status')` chỉ trả đã kết nối + tên model; KHÔNG trả khóa.
// Quyền xem: ai.use hoặc settings.edit — server kiểm, lớp này chỉ phân loại lỗi.

export type AiRuntimeStatus = {
  provider: string;
  model: string;
  configuredModel: string | null;
  fallbackAttempts: number;
  fallbackReason: string | null;
  updatedAt: string | null;
};

export type AiConnectionStatus = {
  connected: boolean;
  /** Tên model Gemini nhà xe đang cấu hình (chỉ khi connected) */
  model: string | null;
  connected_at: string | null;
  runtime: AiRuntimeStatus | null;
};

export async function getAiConnectionStatus(): Promise<WorkforceResult<AiConnectionStatus>> {
  const { data, error } = await supabase.rpc('tenant_gemini_connection', { p_action: 'status' });
  if (error) return toFailure(error, 'trạng thái kết nối AI của nhà xe');
  const row = data as { connected?: unknown; model?: unknown; connected_at?: unknown } | null;
  const connected = row?.connected === true;
  let runtime: AiRuntimeStatus | null = null;
  const runtimeResponse = await supabase.functions.invoke('ai-chat', { body: { action: 'status' } });
  if (!runtimeResponse.error && runtimeResponse.data && typeof runtimeResponse.data === 'object') {
    const payload = runtimeResponse.data as { runtime?: unknown; runtimeUpdatedAt?: unknown };
    const value = payload.runtime as Record<string, unknown> | null | undefined;
    if (value && typeof value.provider === 'string' && typeof value.model === 'string') {
      runtime = {
        provider: value.provider,
        model: value.model,
        configuredModel: typeof value.configuredModel === 'string' ? value.configuredModel : null,
        fallbackAttempts: Number.isInteger(value.fallbackAttempts) && Number(value.fallbackAttempts) >= 0 ? Number(value.fallbackAttempts) : 0,
        fallbackReason: typeof value.fallbackReason === 'string' ? value.fallbackReason : null,
        updatedAt: typeof payload.runtimeUpdatedAt === 'string' ? payload.runtimeUpdatedAt : null,
      };
    }
  }
  return {
    ok: true,
    data: {
      connected,
      model: connected && typeof row?.model === 'string' && row.model ? row.model : null,
      connected_at: connected && typeof row?.connected_at === 'string' ? row.connected_at : null,
      runtime,
    },
  };
}
