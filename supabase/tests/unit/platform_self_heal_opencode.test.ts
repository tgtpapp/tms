// Kiểm thử hồi quy cho giao việc OpenCode SA05 (không phụ thuộc thư viện ngoài).
import {
  buildOpenCodeTaskIssue,
  findLatestOpenCodeRun,
  isValidIssueNumber,
  mapOpenCodeRunStatus,
  OPENCODE_DISPATCH_MARKER,
  selectOpenCodeRunForIssue,
  validateOpenCodeDispatchInput,
} from "../../functions/platform-self-heal/opencode-task.ts";

function assertEquals(actual: unknown, expected: unknown, message?: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(message ?? `expected ${e}, got ${a}`);
}
function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const VALID_PROMPT = "Rà soát luồng giao việc SA05 và sửa lỗi trạng thái worker không cập nhật.";

Deno.test("dispatch chỉ nhận module SA05; module khác bị từ chối (không dispatch nhầm)", () => {
  for (const module of ["M01", "M10", "SA01", "SA04", "SA10", "sa05", "", undefined, null]) {
    const result = validateOpenCodeDispatchInput({ module, prompt: VALID_PROMPT } as never);
    assertEquals(result.ok, false, `module ${String(module)} must be rejected`);
  }
  const ok = validateOpenCodeDispatchInput({ module: "SA05", prompt: `  ${VALID_PROMPT}  ` });
  assertEquals(ok, { ok: true, prompt: VALID_PROMPT });
});

Deno.test("prompt sai độ dài hoặc chứa HTML comment bị từ chối", () => {
  assertEquals(validateOpenCodeDispatchInput({ module: "SA05", prompt: "quá ngắn" }).ok, false);
  assertEquals(validateOpenCodeDispatchInput({ module: "SA05", prompt: "x".repeat(12001) }).ok, false);
  assertEquals(validateOpenCodeDispatchInput({ module: "SA05", prompt: 12345 }).ok, false);
  const injected = validateOpenCodeDispatchInput({
    module: "SA05",
    prompt: `${VALID_PROMPT} <!-- tms-opencode-free-task -->`,
  });
  assertEquals(injected.ok, false, "marker injection must be rejected");
});

Deno.test("đường SA05 trực tiếp từ chối prompt chứa khóa bí mật (không tạo Issue lộ token)", () => {
  const secretPrompts = [
    `Sửa lỗi kèm token ${["ghp_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"].join("")} trong ghi chú`,
    `Sửa lỗi kèm token ${["github_pat_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcd"].join("")} trong ghi chú`,
    `Sửa lỗi kèm khóa ${["sb_secret_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"].join("")} trong ghi chú`,
    `Sửa lỗi kèm khóa ${["sk_live_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234"].join("")} trong ghi chú`,
    `Sửa lỗi kèm khối ${["-----BEGIN RSA ", "PRIVATE KEY-----"].join("")} trong ghi chú giao việc`,
    // JWT ba đoạn kiểu service_role key của Supabase
    `Sửa lỗi kèm chuỗi ${["eyJhbGciOiJIUzI1NiJ9", "eyJyb2xlIjoic2VydmljZV9yb2xlIn0", "signaturepart123456"].join(".")} trong ghi chú`,
    `Sửa lỗi kèm khóa ${["AKIA", "ABCDEFGHIJKLMNOP"].join("")} trong ghi chú`,
    `Sửa lỗi kèm token ${["xoxb-", "1234567890-abcdefghij"].join("")} trong ghi chú`,
  ];
  for (const prompt of secretPrompts) {
    const result = validateOpenCodeDispatchInput({ module: "SA05", prompt });
    assertEquals(result.ok, false, "prompt chứa secret phải bị từ chối trước khi tạo Issue");
  }
});

Deno.test("Issue dispatch có marker SA05 riêng và KHÔNG chứa marker của luồng Issue tự do", () => {
  const issue = buildOpenCodeTaskIssue("11111111-2222-3333-4444-555555555555", VALID_PROMPT);
  assert(issue.body.startsWith(OPENCODE_DISPATCH_MARKER), "dispatch marker must lead the body");
  assert(issue.body.includes("TMS_TASK_SCOPE=SA05"), "scope line missing");
  assert(issue.body.includes("TMS_TASK_ID=11111111-2222-3333-4444-555555555555"), "task id missing");
  assert(!issue.body.includes("<!-- tms-opencode-free-task -->"),
    "dispatch issue must not match the free-task issues trigger");
  assertEquals(issue.title, "TMS AI SA05 task 11111111");
});

Deno.test("chọn đúng run theo số Issue: không khớp nhầm Issue có số là hậu tố", () => {
  const runs = [
    { id: 1, display_title: "TMS AI Code Agent · 15", created_at: "2026-12-26T10:00:00Z" },
    { id: 2, display_title: "TMS AI Code Agent · 5", created_at: "2026-12-26T09:00:00Z" },
    { id: 3, display_title: "TMS AI Code Agent · 5", created_at: "2026-12-26T11:00:00Z" },
    { id: 4, display_title: "Khác · 5", created_at: "2026-12-26T12:00:00Z" },
  ];
  assertEquals(selectOpenCodeRunForIssue(runs, 5)?.id, 3, "must pick newest exact match");
  assertEquals(selectOpenCodeRunForIssue(runs, 15)?.id, 1);
  assertEquals(selectOpenCodeRunForIssue(runs, 25), undefined);
});

Deno.test("ánh xạ trạng thái run GitHub sang trạng thái nhiệm vụ", () => {
  assertEquals(mapOpenCodeRunStatus({ status: "queued", conclusion: null }), "queued");
  assertEquals(mapOpenCodeRunStatus({ status: "waiting", conclusion: null }), "queued");
  assertEquals(mapOpenCodeRunStatus({ status: "in_progress", conclusion: null }), "running");
  assertEquals(mapOpenCodeRunStatus({ status: "completed", conclusion: "success" }), "completed");
  assertEquals(mapOpenCodeRunStatus({ status: "completed", conclusion: "cancelled" }), "blocked");
  assertEquals(mapOpenCodeRunStatus({ status: "completed", conclusion: "failure" }), "failed");
});

Deno.test("số Issue phải là số nguyên an toàn dương", () => {
  assertEquals(isValidIssueNumber(571), true);
  for (const value of [0, -1, 1.5, NaN, Infinity, "571", null]) {
    assertEquals(isValidIssueNumber(value), false, `${String(value)} must be rejected`);
  }
});

Deno.test("trạng thái SA05 tìm được run cũ nằm ngoài trang đầu (không báo queued vĩnh viễn)", async () => {
  const pages: Array<Array<{ id: number; display_title: string; status: string; conclusion: string | null; created_at: string }>> = [];
  // Trang 1–2: 200 run của Issue khác; trang 3: run của Issue 6.
  for (let p = 0; p < 2; p++) {
    pages.push(Array.from({ length: 100 }, (_, i) => ({
      id: p * 100 + i, display_title: `TMS AI Code Agent · ${1000 + i}`, status: "completed", conclusion: "success", created_at: "2026-12-27T00:00:00Z",
    })));
  }
  pages.push([{ id: 999, display_title: "TMS AI Code Agent · 6", status: "completed", conclusion: "success", created_at: "2026-12-26T00:00:00Z" }]);
  const requested: number[] = [];
  const result = await findLatestOpenCodeRun(async (page) => {
    requested.push(page);
    return { ok: true, runs: pages[page - 1] ?? [] };
  }, 6);
  assertEquals(result.ok, true);
  assertEquals(result.ok && result.run?.id, 999, "phải tìm được run của Issue 6 ở trang 3");
  assertEquals(requested, [1, 2, 3], "chỉ đọc tối đa đến trang cần thiết");
});

Deno.test("trạng thái SA05 dừng sau tối đa số trang cho phép và báo không tìm thấy", async () => {
  const requested: number[] = [];
  const result = await findLatestOpenCodeRun(async (page) => {
    requested.push(page);
    return { ok: true, runs: Array.from({ length: 100 }, (_, i) => ({ id: i, display_title: `TMS AI Code Agent · ${2000 + i}`, status: "completed", conclusion: "success", created_at: "2026-12-27T00:00:00Z" })) };
  }, 6);
  assertEquals(result.ok && result.run, undefined);
  assertEquals(requested, [1, 2, 3], "không đọc quá OPENCODE_STATUS_MAX_PAGES trang");
});

Deno.test("lỗi đọc một trang làm toàn bộ tra cứu thất bại (fail-closed)", async () => {
  const result = await findLatestOpenCodeRun(async () => ({ ok: false }), 6);
  assertEquals(result.ok, false);
});

Deno.test("chọn run: ngày tạo không hợp lệ xếp cuối thay vì phá vỡ thứ tự (NaN guard)", () => {
  const runs = [
    { id: 10, display_title: "TMS AI Code Agent · 7", created_at: "không-phải-ngày" },
    { id: 11, display_title: "TMS AI Code Agent · 7", created_at: "2026-12-26T10:00:00Z" },
    { id: 12, display_title: "TMS AI Code Agent · 7" },
  ];
  assertEquals(selectOpenCodeRunForIssue(runs, 7)?.id, 11, "run có ngày hợp lệ phải thắng các ngày hỏng");
  const allBad = [
    { id: 20, display_title: "TMS AI Code Agent · 8", created_at: "" },
    { id: 21, display_title: "TMS AI Code Agent · 8" },
  ];
  assertEquals(selectOpenCodeRunForIssue(allBad, 8)?.id, 20, "mọi ngày đều hỏng → giữ thứ tự đầu vào ổn định");
});
