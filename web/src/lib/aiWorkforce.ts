// Phase 02.5 — lớp dữ liệu AI Workforce (gọi Supabase).
// Kiểu dữ liệu + phân loại lỗi + tên bảng/RPC nằm ở `aiWorkforceLogic.ts` (thuần, test được bằng Node).
//
// Nguyên tắc: chỉ đọc/ghi bảng THẬT của Backend Phase 02.4, không dữ liệu mẫu.
// Quyền do DATABASE quyết định; lớp này chỉ trình bày lỗi cho đúng nghĩa.

import { supabase } from './supabase';
import {
  TBL, RPC, toFailure, buildProbe, REQUIRED_TABLES, REQUIRED_RPCS,
  type AgentStatus, type AiActivity, type AiAgent, type AiApproval, type AiTask,
  type ApprovalStatus, type BackendProbe, type WorkforceDeps, type WorkforceResult,
} from './aiWorkforceLogic';

export * from './aiWorkforceLogic';

// ---------------------------------------------------------------- Dò Backend đã sẵn sàng chưa

/** Kiểm tra một bảng: truy vấn nhẹ (head + limit 0) — chỉ cần biết có đọc được hay không. */
async function probeTable(name: string) {
  const { error } = await supabase.from(name).select('*', { head: true, count: 'exact' }).limit(0);
  return error ? { kind: 'error' as const, message: error.message, code: error.code } : { kind: 'ok' as const };
}

/**
 * Kiểm tra một RPC có tồn tại và GỌI ĐƯỢC hay không.
 *
 * Cách làm: gọi bằng tham số rỗng. Ba kết quả có thể xảy ra và phải phân biệt:
 *  - máy chủ báo "function does not exist"            → chưa triển khai (missing)
 *  - máy chủ báo thiếu tham số / sai kiểu tham số     → hàm CÓ, chỉ là mình gọi sai hình thức
 *    ⇒ coi như 'ok' (tồn tại), vì ta chỉ cần biết nó có mặt.
 *  - máy chủ báo không có quyền                       → permission_error
 * Không truyền dữ liệu thật: tham số rỗng nên nếu hàm có thực thi thì cũng bị chính nó từ chối.
 */
async function probeRpc(name: string) {
  const { error } = await supabase.rpc(name);
  if (!error) return { kind: 'ok' as const };
  const msg = error.message ?? '';
  const code = error.code ?? '';
  // Hàm CÓ nhưng gọi thiếu tham số ⇒ Postgres báo 42883 kèm "No function matches the given name and argument types".
  // Trường hợp này KHÁC "function ... does not exist": phân biệt bằng chữ "matches the given name".
  if (/no function matches the given name/i.test(msg)) return { kind: 'ok' as const };
  return { kind: 'error' as const, message: msg, code };
}

/**
 * Dò TOÀN BỘ bảng + RPC bắt buộc của AI Workforce (danh mục ở `REQUIRED_TABLES` / `REQUIRED_RPCS`).
 *
 * Không bao giờ ném ra: lỗi mạng được bắt và ghi thành trạng thái 'network_error' cho từng đối tượng,
 * để giao diện báo đúng thay vì một Promise rejection không xử lý.
 */
export async function probeBackend(): Promise<BackendProbe[]> {
  const out: BackendProbe[] = [];

  for (const t of REQUIRED_TABLES) {
    try {
      out.push(buildProbe(t, 'table', await probeTable(t.name)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.push(buildProbe(t, 'table', { kind: 'error', message: msg }));
    }
  }

  for (const r of REQUIRED_RPCS) {
    try {
      out.push(buildProbe(r, 'rpc', await probeRpc(r.name)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.push(buildProbe(r, 'rpc', { kind: 'error', message: msg }));
    }
  }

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
