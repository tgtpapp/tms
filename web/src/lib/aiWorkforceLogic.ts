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

/**
 * Tình trạng một đối tượng backend (bảng hoặc RPC).
 * Phải phân biệt rõ 5 trường hợp — gộp lại sẽ khiến người vận hành hiểu sai hệ thống:
 *  - ready            : có và truy cập được
 *  - missing          : máy chủ chưa tạo (chưa chạy migration Phase 02.4)
 *  - permission_error : có nhưng tài khoản này không được đọc/gọi (RLS / has_permission)
 *  - network_error    : không liên lạc được máy chủ
 *  - server_error     : máy chủ trả lỗi khác (không xác định)
 */
export type ProbeStatus = 'ready' | 'missing' | 'permission_error' | 'network_error' | 'server_error';

/** Trạng thái một bảng/RPC mà Phase 02.5 cần. */
export type BackendProbe = {
  /** Tên đối tượng: bảng hoặc hàm RPC */
  name: string;
  kind: 'table' | 'rpc';
  status: ProbeStatus;
  /** Chỉ true khi status === 'ready'. Giữ trường này để chỗ dùng cũ không phải sửa nhiều. */
  ready: boolean;
  /** Câu mô tả dùng trên giao diện */
  note: string;
  /** Thông điệp gốc của máy chủ (để soát lỗi), không hiển thị thô cho người dùng */
  detail?: string;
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

/**
 * RPC tiện ích do Backend Phase 02.4 cung cấp (nếu có): trả về danh sách đối tượng đã tạo.
 *
 * QUYẾT ĐỊNH: KHÔNG dùng nó làm điều kiện bắt buộc, và KHÔNG dùng nó làm nguồn sự thật duy nhất.
 * Lý do: (1) hiện repository chưa có định nghĩa hàm này (0 migration) nên phụ thuộc vào nó sẽ
 * khiến màn hình luôn ở trạng thái "chưa sẵn sàng" kể cả khi các bảng thật đã có;
 * (2) tự dò từng bảng/RPC cho kết quả đúng với QUYỀN CỦA CHÍNH TÀI KHOẢN đang đăng nhập
 * (RLS áp dụng), trong khi một hàm tổng hợp chạy security definer có thể báo "có" dù người
 * dùng không đọc được — sai bản chất "tôi có dùng được không".
 * Giữ tên ở đây để phía Backend/nhãn giao diện dùng chung một hằng, tránh gõ sai.
 */
export const RPC_PROBE_OPTIONAL = 'ai_workforce_probe';

export const RPC = {
  probe: RPC_PROBE_OPTIONAL,
  setAgentStatus: 'ai_agent_set_status',
  assignTask: 'ai_task_assign',
  cancelTask: 'ai_task_cancel',
  decideApproval: 'ai_approval_decide',
} as const;

/**
 * Danh mục bắt buộc phải dò — nguồn duy nhất.
 * MỖI đối tượng ở đây là hợp đồng với Backend Phase 02.4. Thêm/bớt phải sửa cả hai phía.
 */
export const REQUIRED_TABLES: { name: string; note: string }[] = [
  { name: TBL.agents, note: 'Danh mục nhân viên AI' },
  { name: TBL.tasks, note: 'Nhiệm vụ được giao' },
  { name: TBL.approvals, note: 'Yêu cầu chờ con người phê duyệt' },
  { name: TBL.activity, note: 'Nhật ký hoạt động của AI' },
];

export const REQUIRED_RPCS: { name: string; note: string }[] = [
  { name: RPC.setAgentStatus, note: 'Bật / tạm dừng nhân viên AI' },
  { name: RPC.assignTask, note: 'Giao nhiệm vụ' },
  { name: RPC.cancelTask, note: 'Dừng nhiệm vụ' },
  { name: RPC.decideApproval, note: 'Phê duyệt / từ chối' },
];

/** Tổng số đối tượng bắt buộc (bảng + RPC). */
export const REQUIRED_COUNT = REQUIRED_TABLES.length + REQUIRED_RPCS.length;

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

/**
 * Backend chỉ được coi là sẵn sàng khi:
 *  - đã dò ĐỦ số đối tượng bắt buộc (bảng + RPC), không phải một phần;
 *  - mọi đối tượng đều ở trạng thái 'ready'.
 * Bất kỳ 'missing' / 'permission_error' / 'network_error' / 'server_error' đều ⇒ chưa sẵn sàng.
 * Lỗi quyền KHÔNG được coi là "sẵn sàng" (đây là lỗi của bản sửa trước).
 */
export function allReady(probes: BackendProbe[]): boolean {
  if (probes.length === 0) return false;
  if (probes.length !== REQUIRED_TABLES.length + REQUIRED_RPCS.length) return false;
  const names = new Set(probes.map((p) => `${p.kind}:${p.name}`));
  for (const t of REQUIRED_TABLES) if (!names.has(`table:${t.name}`)) return false;
  for (const r of REQUIRED_RPCS) if (!names.has(`rpc:${r.name}`)) return false;
  return probes.every((p) => p.status === 'ready');
}

/** Đếm theo trạng thái để giao diện tóm tắt ("2 bảng thiếu, 1 lỗi quyền"). */
export function summarizeProbes(probes: BackendProbe[]): Record<ProbeStatus, number> {
  const out: Record<ProbeStatus, number> = { ready: 0, missing: 0, permission_error: 0, network_error: 0, server_error: 0 };
  for (const p of probes) out[p.status] += 1;
  return out;
}

// ---------------------------------------------------------------- Phân loại kết quả dò

/** Kết quả thô của MỘT lần kiểm tra do tầng gọi mạng trả về. */
export type ProbeAttempt =
  | { kind: 'ok' }
  | { kind: 'error'; message: string; code?: string | null };

/**
 * Đổi kết quả thô thành ProbeStatus.
 *
 * ĐÂY LÀ CHỖ SỬA LỖI QUAN TRỌNG NHẤT:
 * bản trước dùng `ready: !error || !isMissingRelation(error.message)` ⇒ lỗi quyền,
 * lỗi mạng hay lỗi máy chủ đều bị coi là "sẵn sàng". Nay mọi lỗi khác "không tồn tại"
 * đều KHÔNG phải ready.
 */
export function classifyProbe(attempt: ProbeAttempt): { status: ProbeStatus; detail?: string } {
  if (attempt.kind === 'ok') return { status: 'ready' };
  const msg = attempt.message ?? '';
  const code = attempt.code ?? '';
  if (isMissingRelation(msg) || code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205') {
    return { status: 'missing', detail: msg };
  }
  if (isDenied(msg) || code === '42501' || code === 'PGRST301') {
    return { status: 'permission_error', detail: msg };
  }
  if (isNetworkError(msg) || code === '' && /fetch|network/i.test(msg)) {
    return { status: 'network_error', detail: msg };
  }
  return { status: 'server_error', detail: msg };
}

/** Lỗi mất kết nối (trình duyệt hoặc Supabase client ném ra). */
export function isNetworkError(msg: string | null | undefined): boolean {
  if (!msg) return false;
  return /Failed to fetch|NetworkError|network error|ECONNREFUSED|ECONNRESET|ETIMEDOUT|timeout|Load failed|ERR_INTERNET/i.test(msg);
}

/** Dựng một BackendProbe từ kết quả thô (dùng chung cho bảng và RPC). */
export function buildProbe(
  target: { name: string; note: string },
  kind: 'table' | 'rpc',
  attempt: ProbeAttempt,
): BackendProbe {
  const { status, detail } = classifyProbe(attempt);
  return { name: target.name, kind, status, ready: status === 'ready', note: target.note, detail };
}

// ---------------------------------------------------------------- Điều phối tải dữ liệu cho màn hình

/** Phần dữ liệu màn hình AI Command Center cần. */
export type WorkforceData = {
  agents: AiAgent[];
  tasks: AiTask[];
  approvals: AiApproval[];
  activity: AiActivity[];
};

/** Kết quả một lần tải, đủ để giao diện chọn đúng màn hình hiển thị. */
export type LoadOutcome = {
  probes: BackendProbe[];
  /** Backend đủ bảng + RPC và tất cả đều ready */
  ready: boolean;
  /** Đã thử tải dữ liệu thật (chỉ khi ready) */
  data: WorkforceData | null;
  /** Thông điệp hiển thị cho người dùng (đã dịch sang tiếng Việt), null nếu không có lỗi */
  error: string | null;
  /** Mã lỗi để giao diện chọn màu/nút phù hợp */
  errorCode: WorkforceErrorCode | null;
};

/** Bộ hàm mà lớp điều phối cần — tiêm vào để kiểm thử không cần Supabase. */
export type WorkforceDeps = {
  probe: () => Promise<BackendProbe[]>;
  listAgents: () => Promise<WorkforceResult<AiAgent[]>>;
  listTasks: () => Promise<WorkforceResult<AiTask[]>>;
  listApprovals: (status: ApprovalStatus | 'all') => Promise<WorkforceResult<AiApproval[]>>;
  listActivity: () => Promise<WorkforceResult<AiActivity[]>>;
};

/**
 * Một vòng tải của AI Command Center. KHÔNG BAO GIỜ ném lỗi:
 * lỗi mạng, lỗi quyền, backend thiếu đều quy về `LoadOutcome` để giao diện hiển thị đúng.
 * Đây là lý do hàm này nằm ở tầng thuần: test được toàn bộ nhánh lỗi bằng Node.
 */
export async function runWorkforceLoad(deps: WorkforceDeps, approvalFilter: ApprovalStatus | 'all' = 'cho_duyet'): Promise<LoadOutcome> {
  let probes: BackendProbe[] = [];
  try {
    probes = await deps.probe();
  } catch (e) {
    // probeBackend() ném ra (mạng chết giữa vòng lặp, client chưa cấu hình…)
    const msg = e instanceof Error ? e.message : String(e);
    const status: ProbeStatus = isNetworkError(msg) ? 'network_error' : 'server_error';
    const fallback: BackendProbe[] = [
      ...REQUIRED_TABLES.map((t) => ({ name: t.name, kind: 'table' as const, status, ready: false, note: t.note, detail: msg })),
      ...REQUIRED_RPCS.map((r) => ({ name: r.name, kind: 'rpc' as const, status, ready: false, note: r.note, detail: msg })),
    ];
    return {
      probes: fallback, ready: false, data: null,
      error: status === 'network_error'
        ? 'Mất kết nối máy chủ khi kiểm tra AI Workforce. Kiểm tra mạng rồi thử lại.'
        : 'Máy chủ báo lỗi khi kiểm tra AI Workforce.',
      errorCode: status === 'network_error' ? 'network' : 'unknown',
    };
  }

  const ready = allReady(probes);
  if (!ready) {
    const sum = summarizeProbes(probes);
    const parts: string[] = [];
    if (sum.missing) parts.push(`${sum.missing} đối tượng chưa được tạo trên máy chủ`);
    if (sum.permission_error) parts.push(`${sum.permission_error} đối tượng bị từ chối quyền`);
    if (sum.network_error) parts.push(`${sum.network_error} đối tượng không kiểm tra được do mất mạng`);
    if (sum.server_error) parts.push(`${sum.server_error} đối tượng máy chủ báo lỗi`);
    return {
      probes, ready: false, data: null,
      error: parts.length ? `Chưa dùng được AI Workforce: ${parts.join('; ')}.` : null,
      errorCode: sum.permission_error ? 'denied' : sum.network_error ? 'network' : sum.missing ? 'not_ready' : 'unknown',
    };
  }

  const [a, t, ap, ac] = await Promise.all([
    deps.listAgents(), deps.listTasks(), deps.listApprovals(approvalFilter), deps.listActivity(),
  ]);
  const first = [a, t, ap, ac].find((r) => !r.ok);
  const data: WorkforceData = {
    agents: a.ok ? a.data : [], tasks: t.ok ? t.data : [],
    approvals: ap.ok ? ap.data : [], activity: ac.ok ? ac.data : [],
  };
  if (first && !first.ok) {
    return { probes, ready: true, data, error: first.message, errorCode: first.code };
  }
  return { probes, ready: true, data, error: null, errorCode: null };
}
