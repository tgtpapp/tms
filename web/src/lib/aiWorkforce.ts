// Phase 02.5 — lớp dữ liệu AI Workforce (gọi Supabase).
// Kiểu dữ liệu + phân loại lỗi + tên bảng/RPC nằm ở `aiWorkforceLogic.ts` (thuần, test được bằng Node).
//
// Nguyên tắc: chỉ đọc/ghi bảng THẬT của Backend Phase 02.4, không dữ liệu mẫu.
// Quyền do DATABASE quyết định; lớp này chỉ trình bày lỗi cho đúng nghĩa.

import { supabase } from './supabase';
import {
  TBL, RPC, toFailure, isMissingRelation,
  type AgentStatus, type AiActivity, type AiAgent, type AiApproval, type AiTask,
  type ApprovalStatus, type BackendProbe, type WorkforceResult,
} from './aiWorkforceLogic';

export * from './aiWorkforceLogic';

// ---------------------------------------------------------------- Dò Backend đã sẵn sàng chưa

/**
 * Kiểm tra thật từng bảng cần dùng bằng truy vấn nhẹ (head + count).
 * Không bịa kết quả: chỉ dựa vào việc máy chủ trả dữ liệu hay báo thiếu bảng.
 */
export async function probeBackend(): Promise<BackendProbe[]> {
  const tables: { name: string; note: string }[] = [
    { name: TBL.agents, note: 'Danh mục nhân viên AI' },
    { name: TBL.tasks, note: 'Nhiệm vụ được giao' },
    { name: TBL.approvals, note: 'Yêu cầu chờ con người phê duyệt' },
    { name: TBL.activity, note: 'Nhật ký hoạt động của AI' },
  ];
  const out: BackendProbe[] = [];
  for (const t of tables) {
    const { error } = await supabase.from(t.name).select('*', { head: true, count: 'exact' }).limit(0);
    out.push({ name: t.name, kind: 'table', ready: !error || !isMissingRelation(error.message), note: t.note });
  }
  return out;
}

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
    .select('id, agent_id, title, status, progress, result, error, created_at, finished_at')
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
