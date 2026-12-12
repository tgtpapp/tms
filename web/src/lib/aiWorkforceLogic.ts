// Phase 02.5 — logic thuần cho AI Workforce: kiểu dữ liệu, tên bảng/RPC, phân loại lỗi.
// KHÔNG import supabase ⇒ kiểm thử được bằng Node (npm run test:unit) không cần trình duyệt.
// Phần gọi mạng nằm ở `aiWorkforce.ts`.

// Phase 02.5 — lớp dữ liệu AI Workforce (giao diện gọi vào đây, không gọi Supabase rải rác trong component).
//
// Nguyên tắc:
// - Chỉ đọc/ghi bảng THẬT do Backend Phase 02.4 tạo. Không có API giả, không dữ liệu mẫu.
// - Backend chưa triển khai thì trả `not_ready` (kèm tên bảng/RPC thiếu) để giao diện hiện
//   trạng thái "chưa sẵn sàng" trung thực thay vì hiện danh sách rỗng gây hiểu sai.
// - Quyền do DATABASE quyết định (RLS + has_permission). Ở đây chỉ *ẩn nút* cho gọn mắt;
//   mọi thao tác ghi vẫn bị server từ chối nếu thiếu quyền.
// - Không chứa khóa/secret. Không tự cấp quyền.


/** Mã lỗi nghiệp vụ của lớp dữ liệu (giao diện đổi sang câu tiếng Việt). */
export type WorkforceErrorCode = 'not_ready' | 'denied' | 'network' | 'invalid' | 'unknown';

export type WorkforceResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: WorkforceErrorCode; message: string; missing?: string[] };

/** Trạng thái một bảng/RPC mà Phase 02.5 cần. */
export type BackendProbe = {
  /** Tên đối tượng: bảng hoặc hàm RPC */
  name: string;
  kind: 'table' | 'rpc';
  ready: boolean;
  /** Câu mô tả dùng trên giao diện */
  note: string;
};

// ---------------------------------------------------------------- Kiểu dữ liệu (khớp thiết kế 02.4 đề xuất)

export type AgentStatus = 'hoat_dong' | 'tam_dung' | 'nhap';

export type AiAgent = {
  id: string;
  code: string;
  name: string;
  role: string;
  expertise: string[] | null;
  description: string | null;
  status: AgentStatus;
  /** Phạm vi nhiệm vụ được giao (mã quyền / mã công cụ) */
  scope: string[] | null;
  created_at: string;
  updated_at?: string | null;
};

export type TaskStatus = 'cho_giao' | 'dang_chay' | 'xong' | 'loi' | 'huy' | 'cho_duyet';

export type AiTask = {
  id: string;
  agent_id: string;
  title: string;
  status: TaskStatus;
  progress: number | null;
  result: unknown;
  error: string | null;
  created_at: string;
  finished_at: string | null;
};

export type ApprovalStatus = 'cho_duyet' | 'da_duyet' | 'tu_choi' | 'het_han';

export type AiApproval = {
  id: string;
  agent_id: string;
  task_id: string | null;
  action: string;
  impact: string | null;
  status: ApprovalStatus;
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_note: string | null;
};

export type AiActivity = {
  id: number | string;
  agent_id: string | null;
  task_id: string | null;
  level: 'info' | 'canh_bao' | 'loi';
  message: string;
  created_at: string;
};

// ---------------------------------------------------------------- Tên bảng / RPC Backend 02.4

export const TBL = {
  agents: 'ai_agents',
  tasks: 'ai_tasks',
  approvals: 'ai_approvals',
  activity: 'ai_activity_log',
} as const;

export const RPC = {
  probe: 'ai_workforce_probe',
  setAgentStatus: 'ai_agent_set_status',
  assignTask: 'ai_task_assign',
  cancelTask: 'ai_task_cancel',
  decideApproval: 'ai_approval_decide',
} as const;

// ---------------------------------------------------------------- Chuyển lỗi Supabase thành kết quả có nghĩa

/** Postgres báo "bảng/hàm không tồn tại" hoặc PostgREST 404 ⇒ Backend chưa triển khai. */
export function isMissingRelation(msg: string | null | undefined): boolean {
  if (!msg) return false;
  return /does not exist|not find the (table|function)|schema cache|PGRST20[0-9]|42P01|42883/i.test(msg);
}

/** Người dùng không có quyền (RLS chặn hoặc has_permission ném 42501). */
export function isDenied(msg: string | null | undefined): boolean {
  if (!msg) return false;
  return /42501|permission denied|không có quyền|violates row-level security/i.test(msg);
}

/**
 * Đổi lỗi thô của Supabase thành WorkforceResult lỗi.
 * Quan trọng: "chưa có bảng" KHÁC "không có quyền" — giao diện phải nói đúng
 * để người vận hành không tưởng hệ thống hỏng hoặc tưởng mình bị tước quyền.
 */
export function toFailure(err: { message?: string; code?: string } | null, what: string): WorkforceResult<never> {
  const msg = err?.message ?? '';
  if (isMissingRelation(msg) || err?.code === '42P01' || err?.code === '42883' || err?.code === 'PGRST202') {
    return { ok: false, code: 'not_ready', message: `Máy chủ chưa có ${what}.`, missing: [what] };
  }
  if (isDenied(msg) || err?.code === '42501') {
    return { ok: false, code: 'denied', message: `Bạn không có quyền ${what}.` };
  }
  if (/Failed to fetch|NetworkError|timeout|ECONN/i.test(msg)) {
    return { ok: false, code: 'network', message: 'Mất kết nối máy chủ. Kiểm tra mạng rồi thử lại.' };
  }
  return { ok: false, code: 'unknown', message: msg || `Không ${what} được.` };
}

/** true nếu mọi bảng cần dùng đều có ⇒ giao diện chuyển từ "chưa sẵn sàng" sang chế độ thật. */
export function allReady(probes: BackendProbe[]): boolean {
  return probes.length > 0 && probes.every((p) => p.ready);
}
