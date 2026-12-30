// Pure validation/payload logic for manual OpenCode tasks dispatched from SA05.
// Server-side mirror of web/src/lib/opencodeModuleTask.ts (client gives early
// feedback only; this module is authoritative). Keep allowlists in sync.
//
// Nguồn gốc: port từ PR #574 (branch opencode/task-571) với các thích ứng bắt buộc:
// - Issue body dùng marker SA05 dispatch riêng + dòng TMS_TASK_SCOPE, KHÔNG dùng
//   marker cũ (đường ISSUE_REQUEST không giới hạn module của workflow).
// - Dispatch chỉ thực sự giao việc khi workflow đã enforce ownership của scope;
//   shared-ci #634 đã mở rộng workflow_dispatch + validator theo từng module
//   (vòng sửa này), nên WORKFLOW_ENFORCED_SCOPES bao phủ toàn bộ allowlist.
// - draft_pr_ready chỉ được báo khi xác minh live Draft PR khớp đúng issue/branch.

export const MODULE_TASK_KIND = "opencode_module_task";
export const OPENCODE_DISPATCH_MARKER = "<!-- tms-opencode-sa05-dispatch -->";
export const PROMPT_MIN_LENGTH = 10;
export const PROMPT_MAX_LENGTH = 12000;
export const BRANCH_STRATEGY_NEW = "new_branch" as const;

// Các scope mà workflow hiện tại thật sự enforce ownership rule sau khi agent chạy
// (shared-ci #634: validator dùng đúng rule của scope đã chọn; SYSTEM dùng shared-*).
// Scope nằm ngoài danh sách này luôn fail-closed BLOCKED ở tầng dispatch.
export const WORKFLOW_ENFORCED_SCOPES: readonly string[] = [
  "SA05", "M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08", "M09", "M10", "SYSTEM",
];

export function isWorkflowScopeEnforced(moduleCode: string): boolean {
  return WORKFLOW_ENFORCED_SCOPES.includes(moduleCode);
}

export type ModuleTaskDepth = "quick" | "deep" | "full";
export type ModuleTaskBranchStrategy = typeof BRANCH_STRATEGY_NEW;
export type OpenCodeTaskStatus = "queued" | "running" | "failed" | "blocked" | "draft_pr_ready";

export interface ModuleTaskOption {
  code: string;
  name: string;
}

// Exact Vietnamese names from docs/MODULE-REGISTRY.md, plus SYSTEM.
export const MODULE_TASK_OPTIONS: readonly ModuleTaskOption[] = [
  { code: "M01", name: "Nhân sự" },
  { code: "M02", name: "Phương tiện" },
  { code: "M03", name: "Điều hành vận tải" },
  { code: "M04", name: "Kinh doanh" },
  { code: "M05", name: "Bảo dưỡng – nhiên liệu" },
  { code: "M06", name: "Văn bản – hồ sơ" },
  { code: "M07", name: "Quản trị hệ thống" },
  { code: "M08", name: "Giới thiệu nhà xe" },
  { code: "M09", name: "Trung tâm AI" },
  { code: "M10", name: "Tích hợp" },
  { code: "SYSTEM", name: "Hệ thống dùng chung (lỗi dùng chung/CI/tích hợp)" },
];

export const MODULE_TASK_DEPTH_LABELS: Record<ModuleTaskDepth, string> = {
  quick: "Quét nhanh",
  deep: "Quét sâu",
  full: "Toàn bộ phạm vi module",
};

const DEPTH_INSTRUCTIONS: Record<ModuleTaskDepth, string> = {
  quick:
    "Quét nhanh: chỉ đọc và sửa các file liên quan trực tiếp tới yêu cầu trong module đã chọn; kiểm thử mục tiêu tối thiểu.",
  deep:
    "Quét sâu: lần theo caller/callee và dependency trực tiếp trong module đã chọn; kiểm thử hồi quy liên quan.",
  full:
    "Toàn bộ phạm vi module: rà soát toàn bộ module đã chọn theo ownership map trước khi sửa; vẫn không vượt ra ngoài module.",
};

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

// Reject obvious credential shapes so a pasted secret is never dispatched to
// GitHub or stored in task history. This is a safety net, not a secret scanner.
const SECRET_SHAPES = [
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /sb_secret_[A-Za-z0-9_-]{10,}/,
  /AIza[0-9A-Za-z_-]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bsk_live_[A-Za-z0-9]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  // AWS access key id + Slack token (đồng bộ với đường SA05 trực tiếp ở opencode-task.ts, §33/§34).
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
];

export interface ValidModuleTask {
  taskId: string;
  moduleCode: string;
  moduleName: string;
  prompt: string;
  depth: ModuleTaskDepth;
  branchStrategy: ModuleTaskBranchStrategy;
}

export type ModuleTaskValidation =
  | { ok: true; value: ValidModuleTask }
  | { ok: false; error: string };

export function validateModuleTaskInput(input: {
  task_id?: unknown;
  module_code?: unknown;
  prompt?: unknown;
  depth?: unknown;
  branch_strategy?: unknown;
}): ModuleTaskValidation {
  const taskId = typeof input?.task_id === "string" ? input.task_id.trim() : "";
  if (!isUuid(taskId)) {
    return { ok: false, error: "Mã task (task_id) không hợp lệ; hãy tải lại trang và gửi lại." };
  }
  const moduleCode = typeof input?.module_code === "string" ? input.module_code.trim() : "";
  const option = MODULE_TASK_OPTIONS.find((item) => item.code === moduleCode);
  if (!option) {
    return { ok: false, error: "Module không thuộc danh sách M01–M10/SYSTEM; từ chối giao việc." };
  }
  const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
  if (prompt.length < PROMPT_MIN_LENGTH) {
    return { ok: false, error: `Prompt quá ngắn; cần ít nhất ${PROMPT_MIN_LENGTH} ký tự.` };
  }
  if (prompt.length > PROMPT_MAX_LENGTH) {
    return { ok: false, error: `Prompt quá dài; giới hạn ${PROMPT_MAX_LENGTH} ký tự mỗi lần giao việc.` };
  }
  if (prompt.includes("<!--") || prompt.includes("-->")) {
    return { ok: false, error: "Prompt không được chứa HTML comment hoặc marker điều khiển workflow." };
  }
  if (SECRET_SHAPES.some((pattern) => pattern.test(prompt))) {
    return { ok: false, error: "Prompt có vẻ chứa khóa bí mật; hãy loại bỏ trước khi giao việc." };
  }
  const depth = input?.depth;
  if (depth !== "quick" && depth !== "deep" && depth !== "full") {
    return { ok: false, error: "Độ sâu quét không hợp lệ (chọn quét nhanh, quét sâu hoặc toàn bộ phạm vi module)." };
  }
  if (input?.branch_strategy !== BRANCH_STRATEGY_NEW) {
    return {
      ok: false,
      error:
        "Chỉ hỗ trợ tạo nhánh riêng an toàn cho task này; tiếp tục nhánh hiện tại chưa có cơ chế chứng minh nhánh an toàn nên không được giao việc theo cách đó.",
    };
  }
  return {
    ok: true,
    value: {
      taskId,
      moduleCode: option.code,
      moduleName: option.name,
      prompt,
      depth,
      branchStrategy: BRANCH_STRATEGY_NEW,
    },
  };
}

export function buildModuleTaskIssue(
  task: ValidModuleTask,
  requesterId: string,
  createdAtIso: string,
): { title: string; body: string } {
  const title = `OpenCode ${task.moduleCode}: ${task.moduleName} — ${task.taskId.slice(0, 8)}`;
  const scopeInstruction = task.moduleCode === "SYSTEM"
    ? "Phạm vi SYSTEM (lỗi dùng chung/CI/tích hợp) chỉ được xử lý vì quản trị viên đã chọn rõ ràng SYSTEM; chỉ sửa phần dùng chung liên quan trực tiếp tới prompt."
    : `Chỉ đọc và sửa source thuộc module ${task.moduleCode} — ${task.moduleName} theo docs/MODULE-OWNERSHIP-MAP.md và .github/module-ownership.json. Không sửa source của module khác.`;
  const body = [
    OPENCODE_DISPATCH_MARKER,
    `TMS_TASK_ID=${task.taskId}`,
    `TMS_TASK_SCOPE=${task.moduleCode}`,
    "",
    "## Giao việc OpenCode từ SA05 (AI Self-Healing)",
    "",
    `- Module: ${task.moduleCode} — ${task.moduleName}`,
    `- Độ sâu quét: ${MODULE_TASK_DEPTH_LABELS[task.depth]}`,
    `- Cách tạo nhánh: ${task.branchStrategy} (workflow tạo nhánh riêng theo issue và trả kết quả bằng Draft PR; không push vào main)`,
    `- Task ID: ${task.taskId}`,
    `- Người giao việc (Super Admin): ${requesterId}`,
    `- Thời điểm giao: ${createdAtIso}`,
    "",
    "## Bắt buộc đọc trước khi làm",
    "",
    "- Trước khi đọc source/log task, lập kế hoạch, chạy lệnh hoặc sửa bất kỳ file nào: đọc toàn văn CLAUDE.md → AGENTS.md → docs/MODULE-REGISTRY.md và hướng dẫn module → docs/TEST_ENVIRONMENT.md → test/acceptance criteria liên quan.",
    "- Ghi lại read-set, app/module scope và tier TEST dự kiến trước source edit đầu tiên; M06 phải đọc thêm docs/rules/TMS-DOC-BASELINE-01.md.",
    "- Sau patch, chạy TEST tier phù hợp trong môi trường cô lập và required CI của đúng SHA. Quick check/build chỉ là preflight; Draft PR chỉ được báo sẵn sàng sau khi CI của commit đó PASS.",
    "- Nếu TEST/CI chưa chạy, timeout hoặc không có bằng chứng thì ghi NOT RUN/BLOCKED, tuyệt đối không báo PASS.",
    "",
    "## Chế độ thực hiện liên tục — bắt buộc",
    "",
    "- Không dừng giữa chừng để báo cáo tiến độ hoặc chờ quản trị viên nhắn tiếp; tiếp tục điều tra, sửa, kiểm thử, đọc log và lặp lại đến PASS hoặc blocker/giới hạn thực tế có bằng chứng.",
    "- Khi một test/CI thất bại, đọc log đúng commit, sửa root cause và chạy lại; khi job đang chờ, tiếp tục phần độc lập an toàn.",
    "- Lưu checkpoint task/scope/branch/SHA/files/hypotheses/test evidence/current step/next step; khi retry hoặc resume phải tiếp tục từ checkpoint, chống tạo task trùng.",
    "- Chỉ dừng khi đạt điều kiện nghiệm thu, thiếu quyền/credential/dịch vụ bắt buộc, cần xác nhận an toàn, hoặc chạm giới hạn cấu hình/nền tảng. Không báo PASS giả.",
    "- Không được vượt retry/time/resource limit hoặc Emergency Stop; khi chạm giới hạn phải lưu checkpoint và ghi BLOCKED/NOT RUN đúng thực tế.",
    "",
    "## Giới hạn phạm vi bắt buộc",
    "",
    `- ${scopeInstruction}`,
    `- ${DEPTH_INSTRUCTIONS[task.depth]}`,
    "- Không sửa .github/workflows, CLAUDE.md, AGENTS.md, secrets, khóa riêng hoặc dữ liệu Production.",
    "- Không đọc/sửa dữ liệu nghiệp vụ tenant; không vượt RLS/RBAC; không tự merge hoặc deploy Production.",
    "- Chỉ kiểm thử đúng module đã chọn và dependency trực tiếp; ghi rõ test đã chạy trong Draft PR.",
    "",
    "## Prompt từ quản trị viên",
    "",
    task.prompt,
    "",
  ].join("\n");
  return { title, body };
}

export type ModuleTaskDedupDecision = "create" | "reuse" | "in_progress";

// Terminal failures without a GitHub issue may be retried with the same
// task_id (latest run wins); a run already creating its issue blocks dupes.
export function decideModuleTaskDedup(
  existing: { issue_url?: unknown; module_task_status?: unknown } | null | undefined,
): ModuleTaskDedupDecision {
  if (!existing) return "create";
  if (typeof existing.issue_url === "string" && existing.issue_url.trim()) return "reuse";
  if (existing.module_task_status === "failed" || existing.module_task_status === "blocked") return "create";
  return "in_progress";
}

const TASK_STATUSES: readonly OpenCodeTaskStatus[] = [
  "queued", "running", "failed", "blocked", "draft_pr_ready",
];

export function mapOpenCodeTaskStatus(
  runStatus: string,
  details: Record<string, unknown> | null | undefined,
): OpenCodeTaskStatus {
  // A stored URL/status is not proof that the PR is still open and Draft.
  // refreshModuleTaskStatus must verify the live GitHub PR before reporting ready.
  // Emergency stop cancels the run row but may leave stale details; the column wins.
  if (runStatus === "cancelled") return "blocked";
  const recorded = details?.module_task_status;
  if (
    typeof recorded === "string"
    && recorded !== "draft_pr_ready"
    && (TASK_STATUSES as readonly string[]).includes(recorded)
  ) {
    return recorded as OpenCodeTaskStatus;
  }
  switch (runStatus) {
    case "queued":
    case "dispatching":
      return "queued";
    case "running":
      return "running";
    case "failure":
      return "failed";
    case "cancelled":
      return "blocked";
    case "success":
      // A successful standard run without a Draft PR link is not evidence of
      // draft_pr_ready for module tasks.
      return "blocked";
    default:
      return "queued";
  }
}

// Run chỉ được đặt "success" sau khi refresh đã xác minh live Draft PR, nhưng
// mapOpenCodeTaskStatus cố ý không tin URL đã lưu nên ánh xạ success đó thành
// "blocked". Refresh vì vậy phải xác minh live lại thay vì early-return theo
// trạng thái đã ánh xạ — nếu không, trạng thái Draft PR đã xác minh sẽ bị lật
// thành "blocked" ở lần làm mới kế tiếp. Mọi trạng thái khác giữ nguyên tắc
// terminal (đặc biệt cancelled do Emergency Stop không bao giờ được hồi sinh).
export function needsLiveModuleTaskReverification(
  runStatus: string,
  details: Record<string, unknown> | null | undefined,
): boolean {
  return runStatus === "success" && details?.module_task_status === "draft_pr_ready";
}

export interface ModuleTaskPullRequestEvidence {
  html_url?: unknown;
  state?: unknown;
  draft?: unknown;
  head?: { ref?: unknown } | null;
  base?: { ref?: unknown } | null;
  body?: unknown;
}

// A task is ready only when the exact issue branch links back to that issue,
// targets main, and remains an open Draft PR in this repository.
export function findOpenDraftModuleTaskPullRequest(
  pulls: readonly ModuleTaskPullRequestEvidence[],
  issueNumber: number,
): { html_url: string } | null {
  const expectedBranch = `opencode/task-${issueNumber}`;
  const issueReference = new RegExp(`(?:^|\\D)#${issueNumber}(?:\\D|$)`);
  const pull = pulls.find((item) =>
    item.state === "open"
    && item.draft === true
    && item.head?.ref === expectedBranch
    && item.base?.ref === "main"
    && typeof item.body === "string"
    && issueReference.test(item.body)
    && typeof item.html_url === "string"
    && /^https:\/\/github\.com\/tgtpapp\/tms\/pull\/\d+\/?$/.test(item.html_url)
  );
  return pull && typeof pull.html_url === "string" ? { html_url: pull.html_url } : null;
}
