// Logic thuần cho việc giao việc OpenCode từ Super Admin (SA05).
// Không import thư viện bên ngoài để có thể kiểm thử độc lập bằng `deno test`.

export const OPENCODE_TASK_SCOPE = "SA05" as const;
export const OPENCODE_DISPATCH_MARKER = "<!-- tms-opencode-sa05-dispatch -->";
export const OPENCODE_RUN_TITLE_PREFIX = "TMS AI Code Agent · ";
export const OPENCODE_TASK_MIN_LENGTH = 40;
export const OPENCODE_TASK_MAX_LENGTH = 12000;

export type OpenCodeDispatchInput =
  | { ok: true; prompt: string }
  | { ok: false; status: 400; error: string };

// Chặn credential có hình dạng rõ ràng trước khi prompt được tạo thành Issue
// (đường SA05 trực tiếp trước đây thiếu kiểm tra này, trong khi đường
// module-task đã chặn secret — dán nhầm token sẽ lộ lên GitHub Issue).
const SECRET_SHAPES = [
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /sb_secret_[A-Za-z0-9_-]{10,}/,
  /AIza[0-9A-Za-z_-]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bsk_live_[A-Za-z0-9]{20,}\b/,
  // JWT (vd service_role key của Supabase) gồm phần đầu eyJ... và hai đoạn nữa.
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  // AWS access key id + Slack token (dán nhầm vào prompt sẽ lộ lên Issue).
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
];

// Chỉ SA05 được giao trực tiếp; prompt phải có độ dài hợp lệ và không chứa HTML comment
// (tránh nhúng marker điều khiển workflow vào nội dung Issue).
export function validateOpenCodeDispatchInput(
  body: { module?: unknown; prompt?: unknown } | null | undefined,
): OpenCodeDispatchInput {
  if (body?.module !== OPENCODE_TASK_SCOPE) {
    return { ok: false, status: 400, error: "Hiện chỉ cho phép giao trực tiếp module SA05." };
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < OPENCODE_TASK_MIN_LENGTH || prompt.length > OPENCODE_TASK_MAX_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: `Prompt phải dài từ ${OPENCODE_TASK_MIN_LENGTH} đến ${OPENCODE_TASK_MAX_LENGTH} ký tự.`,
    };
  }
  if (prompt.includes("<!--") || prompt.includes("-->")) {
    return { ok: false, status: 400, error: "Prompt không được chứa HTML comment hoặc marker điều khiển." };
  }
  if (SECRET_SHAPES.some((pattern) => pattern.test(prompt))) {
    return { ok: false, status: 400, error: "Prompt có vẻ chứa khóa bí mật; hãy loại bỏ trước khi giao việc." };
  }
  return { ok: true, prompt };
}

export function isValidIssueNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

export function buildOpenCodeTaskIssue(taskId: string, prompt: string): { title: string; body: string } {
  const body = [
    OPENCODE_DISPATCH_MARKER,
    `TMS_TASK_ID=${taskId}`,
    `TMS_TASK_SCOPE=${OPENCODE_TASK_SCOPE}`,
    "",
    "## Nhiệm vụ do Super Admin giao",
    prompt,
    "",
    "## Giới hạn bắt buộc",
    "- Chỉ sửa SA05 theo .github/module-ownership.json; không sửa module khác hoặc shared workflow.",
    "- Đọc CLAUDE.md, AGENTS.md, docs/MODULE-REGISTRY.md và Evolution Memory.",
    "- Một repair branch; kiểm thử đúng phạm vi; không đọc secrets/.env hoặc dữ liệu tenant.",
    "- Không dùng Arena, OpenRouter, SambaNova, Cloudflare Workers AI hoặc model trả phí.",
    "- Không merge, deploy Production, chạy migration Production hoặc thay đổi secrets/quyền.",
    "- Nếu phát hiện dependency ngoài SA05, dừng và báo BLOCKED, không tự mở rộng.",
  ].join("\n");
  return { title: `TMS AI SA05 task ${taskId.slice(0, 8)}`, body };
}

export type WorkflowRunLite = {
  id: number;
  display_title?: string | null;
  status?: string | null;
  conclusion?: string | null;
  html_url?: string;
  created_at?: string;
};

// Khớp chính xác tiêu đề run theo số Issue (không dùng endsWith để tránh "· 5" khớp "· 15").
export function selectOpenCodeRunForIssue<T extends WorkflowRunLite>(runs: T[], issueNumber: number): T | undefined {
  const expected = `${OPENCODE_RUN_TITLE_PREFIX}${issueNumber}`;
  return runs
    .filter((run) => run.display_title === expected)
    // Ngày thiếu/không hợp lệ tính là 0 (xếp cuối) thay vì NaN phá vỡ thứ tự sắp xếp (§33).
    .sort((a, b) => (Date.parse(b.created_at ?? "") || 0) - (Date.parse(a.created_at ?? "") || 0))[0];
}

export type OpenCodeTaskStatus = "queued" | "running" | "completed" | "failed" | "blocked";

export function mapOpenCodeRunStatus(run: Pick<WorkflowRunLite, "status" | "conclusion">): OpenCodeTaskStatus {
  if (run.status === "completed") {
    if (run.conclusion === "success") return "completed";
    if (run.conclusion === "cancelled") return "blocked";
    return "failed";
  }
  if (run.status === "in_progress") return "running";
  return "queued";
}

// Số run mỗi trang và số trang tối đa khi tra cứu trạng thái theo Issue.
// Các run được trả về theo thứ tự mới nhất trước, nên dừng ở trang đầu tiên có kết quả.
export const OPENCODE_STATUS_PAGE_SIZE = 100;
export const OPENCODE_STATUS_MAX_PAGES = 3;

export type OpenCodeRunPageResult<T> = { ok: true; runs: T[] } | { ok: false };

// Tra cứu run của một Issue qua nhiều trang; fail-closed nếu bất kỳ trang nào lỗi.
export async function findLatestOpenCodeRun<T extends WorkflowRunLite>(
  fetchPage: (page: number) => Promise<OpenCodeRunPageResult<T>>,
  issueNumber: number,
): Promise<{ ok: true; run: T | undefined } | { ok: false }> {
  const collected: T[] = [];
  for (let page = 1; page <= OPENCODE_STATUS_MAX_PAGES; page++) {
    const result = await fetchPage(page);
    if (!result.ok) return { ok: false };
    collected.push(...result.runs);
    const run = selectOpenCodeRunForIssue(collected, issueNumber);
    if (run) return { ok: true, run };
    if (result.runs.length < OPENCODE_STATUS_PAGE_SIZE) break;
  }
  return { ok: true, run: undefined };
}
