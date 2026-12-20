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
export type ProbeStatus =
  | 'ready'            // có tồn tại (và với bảng: đọc được bằng quyền hiện tại)
  | 'missing'          // máy chủ chưa tạo
  | 'permission_error' // có tồn tại nhưng tài khoản không có quyền
  | 'network_error'    // không liên lạc được máy chủ
  | 'server_error'     // máy chủ trả lỗi khác
  | 'unknown_check';   // KHÔNG đủ khả năng xác minh (không được coi là ready, cũng không phải hỏng)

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

export type AgentStatus = 'hoat_dong' | 'tam_dung' | 'nhap' | 'thu_hoi';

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
  /** Nghiệp vụ AI đã cấp (Phase 02.7) — danh sách mã có kiểm chứng, ví dụ `trip.read` */
  capabilities?: string[] | null;
  /** Vị trí nghiệp vụ (mã trong `ai_role_templates`) */
  template_code?: string | null;
  /** Dấu thu hồi quyền (Phase 02.7): khác trạng thái tạm dừng */
  revoked_at?: string | null;
  revoked_reason?: string | null;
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
  execution_state?: 'queued' | 'claimed' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled';
  attempt_count?: number;
  max_attempts?: number;
  retry_after?: string | null;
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
  capabilities: 'ai_capabilities',
  roleTemplates: 'ai_role_templates',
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
  authorizeWorker: 'ai_task_worker_authorize',
  revokeAgent: 'ai_agent_revoke',
  restoreAgent: 'ai_agent_restore',
  /** Đổi nghiệp vụ của một nhân viên AI (backend chặn vượt quyền người thao tác). */
  setAgentCapabilities: 'ai_agent_set_capabilities',
  createAgent: 'ai_agent_create',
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
  { name: TBL.capabilities, note: 'Danh mục nghiệp vụ AI được cấp' },
  { name: TBL.roleTemplates, note: 'Danh mục vị trí nhân viên AI' },
];

export const REQUIRED_RPCS: { name: string; note: string }[] = [
  { name: RPC.setAgentStatus, note: 'Bật / tạm dừng nhân viên AI' },
  { name: RPC.assignTask, note: 'Giao nhiệm vụ' },
  { name: RPC.cancelTask, note: 'Dừng nhiệm vụ' },
  { name: RPC.decideApproval, note: 'Phê duyệt / từ chối' },
  { name: RPC.authorizeWorker, note: 'Xác minh quyền trước khi Worker nhận nhiệm vụ' },
  { name: RPC.revokeAgent, note: 'Thu hồi quyền nhân viên AI' },
  { name: RPC.restoreAgent, note: 'Khôi phục nhân viên AI bị thu hồi' },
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
 * Nhãn người quyết định cho bản ghi phê duyệt (A8): ưu tiên tên thật từ app_users,
 * KHÔNG bao giờ để uuid thô ra màn hình; khi không tra được tên thì mã rút gọn 8 ký tự.
 */
export function deciderLabel(name: string | null | undefined, id: string | null | undefined): string {
  if (!id) return '';
  return name || `Người dùng ${id.slice(0, 8)}`;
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
  const out: Record<ProbeStatus, number> = { ready: 0, missing: 0, permission_error: 0, network_error: 0, server_error: 0, unknown_check: 0 };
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
  // Không đọc được catalog (PostgREST tắt openapi, trình duyệt chặn, CORS…) ⇒ chưa xác minh được.
  if (code === 'PGRST_UNVERIFIED' || /không xác minh/i.test(msg)) {
    return { status: 'unknown_check', detail: msg };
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

/** Kết quả RPC kiểm tra chỉ đọc do ai_workforce_probe trả về. */
export type RpcProbeRow = { name: string; is_present: boolean; can_execute: boolean };

/** Phân loại sự tồn tại và quyền EXECUTE mà không gọi bất kỳ RPC nghiệp vụ ghi nào. */
export function buildRpcProbe(
  target: { name: string; note: string },
  row: RpcProbeRow | undefined,
): BackendProbe {
  if (!row || !row.is_present) {
    return { name: target.name, kind: 'rpc', status: 'missing', ready: false, note: target.note, detail: 'RPC không tồn tại.' };
  }
  if (!row.can_execute) {
    return { name: target.name, kind: 'rpc', status: 'permission_error', ready: false, note: target.note, detail: 'Role hiện tại không có quyền EXECUTE RPC.' };
  }
  return { name: target.name, kind: 'rpc', status: 'ready', ready: true, note: target.note };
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

// ---------------------------------------------------------------- Đọc catalog schema (KHÔNG gọi hàm)

/**
 * Hình dạng tối thiểu của tài liệu OpenAPI do PostgREST sinh ở `GET /rest/v1/`.
 * Chỉ cần hai nhánh: `paths` (RPC) và `definitions` (bảng).
 */
export type OpenApiSpec = {
  paths?: Record<string, unknown>;
  definitions?: Record<string, unknown>;
  components?: { schemas?: Record<string, unknown> };
};

/** Kết quả đọc catalog: hoặc đọc được (biết chính xác có gì), hoặc lý do không đọc được. */
export type CatalogResult =
  | { ok: true; rpcs: string[]; tables: string[] }
  | { ok: false; status: ProbeStatus; detail: string };

/** Đường dẫn RPC trong OpenAPI của PostgREST: `/rpc/<tên_hàm>`. */
export function listRpcsFromSpec(spec: OpenApiSpec): string[] {
  const out: string[] = [];
  for (const path of Object.keys(spec.paths ?? {})) {
    const m = /^\/rpc\/([^/?#]+)$/.exec(path);
    if (m) out.push(decodeURIComponent(m[1]));
  }
  return out.sort();
}

/** Tên bảng: PostgREST khai ở `definitions` (v10+) hoặc `components.schemas` (v11+). */
export function listTablesFromSpec(spec: OpenApiSpec): string[] {
  const fromDefs = Object.keys(spec.definitions ?? {});
  const fromComp = Object.keys(spec.components?.schemas ?? {});
  return [...new Set([...fromDefs, ...fromComp])].sort();
}

/**
 * Dựng BackendProbe cho một RPC **chỉ dựa trên catalog**, không gọi hàm.
 *
 * Vì sao không gọi `supabase.rpc(name)` để dò (lỗi của bản trước):
 *  - RPC ghi dữ liệu có thể THỰC THI thật nếu mọi tham số đều có giá trị mặc định;
 *  - không phân biệt được "hàm có, thiếu tham số" với "hàm không có" nếu chỉ đọc câu lỗi;
 *  - trộn lẫn "hàm tồn tại" với "tài khoản này được gọi hay không".
 *
 * Catalog chỉ nói SỰ TỒN TẠI. Quyền gọi là chuyện của người dùng và do server quyết định
 * lúc thao tác thật (xem `canAttempt` bên dưới) — KHÔNG suy ra quyền từ việc dò.
 */
/** Tạo header đọc PostgREST catalog theo đúng phiên đăng nhập hiện tại. */
export function buildCatalogHeaders(publishableKey?: string | null, accessToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (publishableKey) headers.apikey = publishableKey;
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

export function probeRpcFromCatalog(target: { name: string; note: string }, catalog: CatalogResult): BackendProbe {
  if (!catalog.ok) {
    return { name: target.name, kind: 'rpc', status: catalog.status, ready: false, note: target.note, detail: catalog.detail };
  }
  const exists = catalog.rpcs.includes(target.name);
  return {
    name: target.name, kind: 'rpc',
    status: exists ? 'ready' : 'missing',
    ready: exists,
    note: target.note,
    detail: exists ? undefined : `Không thấy /rpc/${target.name} trong catalog của máy chủ`,
  };
}

/** Dựng BackendProbe cho một bảng từ catalog (dùng khi không muốn/không thể đọc thử bảng). */
export function probeTableFromCatalog(target: { name: string; note: string }, catalog: CatalogResult): BackendProbe {
  if (!catalog.ok) {
    return { name: target.name, kind: 'table', status: catalog.status, ready: false, note: target.note, detail: catalog.detail };
  }
  const exists = catalog.tables.includes(target.name);
  return {
    name: target.name, kind: 'table',
    status: exists ? 'ready' : 'missing',
    ready: exists,
    note: target.note,
    detail: exists ? undefined : `Không thấy bảng ${target.name} trong catalog của máy chủ`,
  };
}

// ---------------------------------------------------------------- Tách "backend sẵn sàng" khỏi "quyền của tôi"

/**
 * Quyền thao tác của NGƯỜI DÙNG, tách khỏi tình trạng backend.
 *
 * Lỗi bản trước: gộp chung. Người chỉ có quyền xem bị báo "backend hỏng" chỉ vì không có
 * quyền quản lý/phê duyệt. Nay:
 *  - `backendReady` : máy chủ có đủ bảng + RPC (đúng/sai như nhau với mọi người dùng).
 *  - `canX`         : quyền của chính tài khoản đang đăng nhập, lấy từ `my_permissions`.
 * Quyền ở đây chỉ dùng để ẩn/hiện nút; server vẫn là nơi quyết định cuối cùng.
 */
export type Capabilities = {
  view: boolean;
  manage: boolean;
  assign: boolean;
  approve: boolean;
};

export function capabilitiesFrom(has: (perm: string) => boolean): Capabilities {
  return {
    view: has('ai.use'),
    manage: has('ai.agent.edit'),
    assign: has('ai.task.assign'),
    approve: has('ai.task.approve'),
  };
}

/**
 * Người dùng có được phép BẤM nút này không — chỉ là ẩn/hiện ở giao diện.
 * Trả kèm lý do để giao diện nói rõ thay vì im lặng.
 */
export function canAttempt(caps: Capabilities, action: keyof Capabilities): { allowed: boolean; reason?: string } {
  if (!caps.view) return { allowed: false, reason: 'Bạn chưa được cấp quyền dùng AI.' };
  if (action === 'view') return { allowed: true };
  if (action === 'manage' && !caps.manage) return { allowed: false, reason: 'Bạn không có quyền quản lý nhân viên AI.' };
  if (action === 'assign' && !caps.assign) return { allowed: false, reason: 'Bạn không có quyền giao nhiệm vụ.' };
  if (action === 'approve' && !caps.approve) return { allowed: false, reason: 'Bạn không có quyền phê duyệt.' };
  return { allowed: true };
}

// ---------------------------------------------------------------- Kết quả nhiệm vụ (báo cáo)
// Worker ghi `ai_tasks.result` dạng JSON { reply, model, provider, execution_mode, note, ... }
// hoặc chuỗi thuần. Giao diện phải HIỂN THỊ kết quả này — nhiệm vụ xong mà không xem được
// kết quả thì không gọi là "báo cáo kết quả".

/** Giới hạn ký tự khi hiển thị kết quả; phần bị cắt đánh dấu rõ, không âm thầm nuốt dữ liệu. */
export const TASK_RESULT_MAX_CHARS = 12000;

export type TaskResultView = {
  /** none = không có kết quả; text = văn bản trả lời; json = payload khác (hiển thị JSON thuần) */
  kind: 'none' | 'text' | 'json';
  /** Văn bản sẵn sàng hiển thị, đã cắt theo TASK_RESULT_MAX_CHARS */
  text: string;
  truncated: boolean;
  /** Thông tin phụ có thật trong payload (không suy đoán, thiếu thì để trống) */
  meta: { model: string | null; configuredModel: string | null; provider: string | null; fallbackAttempts: number | null; fallbackReason: string | null; generatedAt: string | null; startedAt: string | null; durationMs: number | null; note: string | null; mode: string | null };
};

const EMPTY_META = { model: null, configuredModel: null, provider: null, fallbackAttempts: null, fallbackReason: null, generatedAt: null, startedAt: null, durationMs: null, note: null, mode: null } as const;

function limitText(text: string): { text: string; truncated: boolean } {
  if (text.length <= TASK_RESULT_MAX_CHARS) return { text, truncated: false };
  return { text: text.slice(0, TASK_RESULT_MAX_CHARS) + '…', truncated: true };
}

export function formatTaskResult(result: unknown): TaskResultView {
  if (result === null || result === undefined) return { kind: 'none', text: '', truncated: false, meta: { ...EMPTY_META } };
  if (typeof result === 'string') {
    const body = result.trim();
    if (!body) return { kind: 'none', text: '', truncated: false, meta: { ...EMPTY_META } };
    const { text, truncated } = limitText(body);
    return { kind: 'text', text, truncated, meta: { ...EMPTY_META } };
  }
  if (typeof result === 'object') {
    const obj = result as Record<string, unknown>;
    const meta = {
      model: typeof obj.active_model === 'string' && obj.active_model
        ? obj.active_model
        : typeof obj.provider === 'string' && obj.provider.startsWith('gemini:')
          ? obj.provider.slice('gemini:'.length) || null
          : typeof obj.model === 'string' && obj.model ? obj.model : null,
      configuredModel: typeof obj.configured_model === 'string' && obj.configured_model ? obj.configured_model : null,
      provider: typeof obj.provider === 'string' && obj.provider ? obj.provider : null,
      fallbackAttempts: Number.isInteger(obj.fallback_attempts) && Number(obj.fallback_attempts) >= 0 ? Number(obj.fallback_attempts) : null,
      fallbackReason: typeof obj.fallback_reason === 'string' && obj.fallback_reason ? obj.fallback_reason : null,
      generatedAt: typeof obj.generated_at === 'string' && obj.generated_at ? obj.generated_at : null,
      startedAt: typeof obj.execution_started_at === 'string' && obj.execution_started_at ? obj.execution_started_at : null,
      durationMs: Number.isFinite(obj.execution_duration_ms) && Number(obj.execution_duration_ms) >= 0 ? Number(obj.execution_duration_ms) : null,
      note: typeof obj.note === 'string' && obj.note ? obj.note : null,
      mode: typeof obj.execution_mode === 'string' && obj.execution_mode ? obj.execution_mode : null,
    };
    const reply = typeof obj.reply === 'string' ? obj.reply.trim() : '';
    if (reply) {
      const { text, truncated } = limitText(reply);
      return { kind: 'text', text, truncated, meta };
    }
    // Không có trường reply: hiển thị JSON thô để người vận hành vẫn đọc được toàn bộ dữ liệu thật.
    const { text, truncated } = limitText(JSON.stringify(obj, null, 2));
    return { kind: 'json', text, truncated, meta };
  }
  const { text, truncated } = limitText(String(result));
  return { kind: 'text', text, truncated, meta: { ...EMPTY_META } };
}

// ---------------------------------------------------------------- Lỗi Worker (Edge Function ai-task-worker)
// supabase.functions.invoke trả error.name phân biệt 3 loại; phản hồi HTTP lỗi có thân JSON
// { error } hoặc { ok:false, state:'not_claimed', reason }. Phải đọc thân trả về để nói đúng
// nguyên nhân — dùng câu lỗi chung chung ("non-2xx status code") sẽ làm người vận hành hiểu sai.

export type WorkerInvokeFailure = {
  /** Tên lỗi của supabase-js: FunctionsFetchError | FunctionsHttpError | FunctionsRelayError */
  name?: string | null;
  message?: string | null;
  /** Mã HTTP nếu có */
  status?: number | null;
  /** Thân JSON đã đọc từ phản hồi lỗi (nếu đọc được) */
  body?: unknown;
};

export function classifyWorkerFailure(f: WorkerInvokeFailure): { code: WorkforceErrorCode; message: string } {
  const body = (f.body && typeof f.body === 'object' ? f.body : null) as Record<string, unknown> | null;

  // Worker không nhận nhiệm vụ (409): lý do cụ thể quan trọng hơn mã HTTP.
  if (body && body.state === 'not_claimed') {
    const reason = typeof body.reason === 'string' ? body.reason : 'unknown';
    const byReason: Record<string, string> = {
      retry_later: 'Nhiệm vụ đang trong thời gian chờ trước khi thử lại (backoff sau lỗi tạm thời của AI). Hệ thống chưa có bộ chạy tự động: hết thời gian chờ, bấm Chạy để thử lại.',
      already_claimed: 'Một Worker khác đang thực thi nhiệm vụ này; không nhận trùng.',
      terminal: 'Nhiệm vụ đã kết thúc; không thể chạy lại.',
      max_attempts: 'Nhiệm vụ đã hết số lần thử cho phép.',
      agent_inactive: 'Nhân viên AI đã bị tạm dừng hoặc thu hồi quyền nên không chạy được.',
      not_found: 'Không tìm thấy nhiệm vụ trên máy chủ.',
    };
    return { code: 'invalid', message: byReason[reason] ?? 'Máy chủ chưa nhận nhiệm vụ (không rõ lý do).' };
  }

  if (body && typeof body.error === 'string' && body.error.trim()) {
    const status = typeof f.status === 'number' ? f.status : 0;
    const code: WorkforceErrorCode = status === 401 || status === 403 ? 'denied'
      : status >= 400 && status < 500 ? 'invalid'
      : 'unknown';
    return { code, message: body.error.trim() };
  }

  if (f.name === 'FunctionsFetchError' || /failed to fetch|network|load failed|ECONN/i.test(f.message ?? '')) {
    return { code: 'network', message: 'Mất kết nối khi gọi Worker AI. Kiểm tra mạng rồi thử lại.' };
  }
  return { code: 'unknown', message: f.message?.trim() || 'Worker AI chưa xác nhận kết quả nhiệm vụ.' };
}

// ---------------------------------------------------------------- Trạng thái chờ thử lại
// Khi AI Provider hết quota / lỗi tạm thời, Worker ghi `retry_after` + hạ nhiệm vụ về hàng đợi
// (tối đa max_attempts, backoff ≤ 5 phút — xem ai_task_worker_fail). KHÔNG có cron tự gọi Worker
// (Worker đòi phiên đăng nhập người vận hành và quyền ai.task.assign), nên lần thử lại do người
// bấm "Chạy"; giao diện chỉ NHẬN DIỆN và hiển thị thời điểm thử lại, không tự tạo nhiệm vụ,
// không gọi dịch vụ trả phí.

/** Mô tả "đang chờ thử lại" nếu retry_after còn ở tương lai; ngược lại trả null. */
export function describeRetry(retryAfter: string | null | undefined, now: Date = new Date()): string | null {
  if (!retryAfter) return null;
  const t = new Date(retryAfter).getTime();
  if (!Number.isFinite(t) || t <= now.getTime()) return null;
  return `Chờ thử lại lúc ${new Date(t).toLocaleString('vi-VN')} · bấm Chạy sau thời điểm này`;
}

// ---------------------------------------------------------------- Tổng hợp cho bảng điều khiển

export type AgentCounts = { total: number; hoat_dong: number; tam_dung: number; nhap: number; thu_hoi: number };

export type TaskCounts = {
  total: number;
  cho_giao: number;
  dang_chay: number;
  xong: number;
  loi: number;
  huy: number;
  cho_duyet: number;
  /** Nhiệm vụ đang chờ thử lại sau lỗi tạm thời (retry_after còn hiệu lực) */
  cho_thu_lai: number;
};

export function summarizeAgents(agents: AiAgent[]): AgentCounts {
  const out: AgentCounts = { total: agents.length, hoat_dong: 0, tam_dung: 0, nhap: 0, thu_hoi: 0 };
  for (const a of agents) {
    if (a.status === 'hoat_dong') out.hoat_dong += 1;
    else if (a.status === 'tam_dung') out.tam_dung += 1;
    else if (a.status === 'nhap') out.nhap += 1;
    else if (a.status === 'thu_hoi') out.thu_hoi += 1;
  }
  return out;
}

export function summarizeTasks(tasks: AiTask[], now: Date = new Date()): TaskCounts {
  const out: TaskCounts = {
    total: tasks.length, cho_giao: 0, dang_chay: 0, xong: 0, loi: 0, huy: 0, cho_duyet: 0, cho_thu_lai: 0,
  };
  for (const t of tasks) {
    if (t.status === 'cho_giao') out.cho_giao += 1;
    else if (t.status === 'dang_chay') out.dang_chay += 1;
    else if (t.status === 'xong') out.xong += 1;
    else if (t.status === 'loi') out.loi += 1;
    else if (t.status === 'huy') out.huy += 1;
    else if (t.status === 'cho_duyet') out.cho_duyet += 1;
    if (describeRetry(t.retry_after, now)) out.cho_thu_lai += 1;
  }
  return out;
}


// ---------------------------------------------------------------- Nghiệp vụ của một nhân viên AI
// Backend `ai_agent_set_capabilities` chỉ nhận nghiệp vụ nằm trong danh mục vị trí và chỉ khi
// người thao tác có đúng mã quyền tương ứng (chặn nâng quyền). Giao diện phải hiện cùng ràng buộc
// đó TRƯỚC khi bấm lưu, kèm lý do, thay vì để người dùng bấm rồi bị từ chối.

export type AiCapability = {
  code: string;
  name: string;
  mo_ta?: string | null;
  permission_code: string;
  chi_doc?: boolean | null;
  nhom?: string | null;
};

export type CapabilityOption = {
  code: string;
  name: string;
  description: string;
  permissionCode: string;
  readOnly: boolean;
  /** Nghiệp vụ có thuộc vị trí (role template) của nhân viên AI này không */
  inTemplate: boolean;
  /** Người đang đăng nhập có mã quyền tương ứng không (thiếu ⇒ không cấp được) */
  allowed: boolean;
  /** Lý do không chọn được (chỉ có khi allowed = false) */
  reason?: string;
  checked: boolean;
};

/**
 * Dựng danh sách nghiệp vụ cho hộp chọn.
 * - `templateCodes`: nghiệp vụ thuộc vị trí của nhân viên AI (backend từ chối mọi mã ngoài danh mục).
 * - `selected`: nghiệp vụ đang được cấp.
 * - `hasPermission`: quyền của chính người thao tác.
 */
export function planCapabilityOptions(
  catalog: readonly AiCapability[],
  templateCodes: readonly string[],
  selected: readonly string[],
  hasPermission: (code: string) => boolean,
): CapabilityOption[] {
  const template = new Set(templateCodes);
  const chosen = new Set(selected);
  return catalog
    .filter((item) => template.has(item.code))
    .map((item) => {
      const allowed = hasPermission(item.permission_code);
      return {
        code: item.code,
        name: item.name,
        description: String(item.mo_ta ?? '').trim(),
        permissionCode: item.permission_code,
        readOnly: item.chi_doc === true,
        inTemplate: true,
        allowed,
        ...(allowed ? {} : { reason: `Bạn không có quyền “${item.permission_code}” nên không cấp được nghiệp vụ này.` }),
        checked: chosen.has(item.code),
      };
    })
    // Nghiệp vụ chỉ đọc lên trước: cấp quyền đọc an toàn hơn quyền ghi.
    .sort((a, b) => Number(!a.readOnly) - Number(!b.readOnly) || a.code.localeCompare(b.code));
}

/** Nghiệp vụ đã chọn có gì thay đổi so với hiện tại? (tránh gọi RPC vô ích) */
export function capabilitiesChanged(selected: readonly string[], current: readonly string[]): boolean {
  const a = [...new Set(selected)].sort().join('|');
  const b = [...new Set(current)].sort().join('|');
  return a !== b;
}


// ---------------------------------------------------------------- Tạo nhân viên AI
// Ràng buộc này phải khớp backend `ai_agent_create`: mã a-z0-9-_ (2–60), tên 1–120, bắt buộc vị trí.

export type AiRoleTemplate = {
  code: string;
  name: string;
  capabilities: string[];
};

export type NewAgentForm = {
  code: string;
  name: string;
  template: string;
  description: string;
};

export type NewAgentValidation = { ok: true } | { ok: false; field: 'code' | 'name' | 'template'; message: string };

export function validateNewAgentForm(form: NewAgentForm, templates: readonly string[]): NewAgentValidation {
  const code = form.code.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,59}$/.test(code)) {
    return {
      ok: false,
      field: 'code',
      message: 'Mã nhân viên AI: 2–60 ký tự, chỉ a-z, 0-9, gạch dưới hoặc gạch ngang, bắt đầu bằng chữ/số.',
    };
  }
  const name = form.name.trim();
  if (name.length < 1 || name.length > 120) {
    return { ok: false, field: 'name', message: 'Tên nhân viên AI phải từ 1 đến 120 ký tự.' };
  }
  if (!form.template || !templates.includes(form.template)) {
    return { ok: false, field: 'template', message: 'Chọn vị trí nghiệp vụ cho nhân viên AI.' };
  }
  return { ok: true };
}
