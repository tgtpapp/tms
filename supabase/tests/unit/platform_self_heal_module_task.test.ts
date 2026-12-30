import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  buildModuleTaskIssue,
  decideModuleTaskDedup,
  findOpenDraftModuleTaskPullRequest,
  isWorkflowScopeEnforced,
  mapOpenCodeTaskStatus,
  MODULE_TASK_OPTIONS,
  needsLiveModuleTaskReverification,
  OPENCODE_DISPATCH_MARKER,
  PROMPT_MAX_LENGTH,
  validateModuleTaskInput,
  WORKFLOW_ENFORCED_SCOPES,
} from "../../functions/platform-self-heal/module-task.ts";

const TASK_ID = "123e4567-e89b-42d3-a456-426614174000";
const validInput = {
  task_id: TASK_ID,
  module_code: "M03",
  prompt: "Sửa lỗi phân công xe không lưu được chuyến đã chọn trong Điều hành vận tải.",
  depth: "deep",
  branch_strategy: "new_branch",
};

Deno.test("module allowlist matches M01-M10 registry names plus SYSTEM", () => {
  assertEquals(MODULE_TASK_OPTIONS.map((option) => option.code), [
    "M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08", "M09", "M10", "SYSTEM",
  ]);
  assertEquals(MODULE_TASK_OPTIONS.map((option) => option.name), [
    "Nhân sự",
    "Phương tiện",
    "Điều hành vận tải",
    "Kinh doanh",
    "Bảo dưỡng – nhiên liệu",
    "Văn bản – hồ sơ",
    "Quản trị hệ thống",
    "Giới thiệu nhà xe",
    "Trung tâm AI",
    "Tích hợp",
    "Hệ thống dùng chung (lỗi dùng chung/CI/tích hợp)",
  ]);
});

Deno.test("valid module task input passes with trimmed prompt", () => {
  const result = validateModuleTaskInput({ ...validInput, prompt: `  ${validInput.prompt}  ` });
  assertEquals(result.ok, true);
  if (result.ok) {
    assertEquals(result.value.moduleName, "Điều hành vận tải");
    assertEquals(result.value.prompt, validInput.prompt);
    assertEquals(result.value.branchStrategy, "new_branch");
  }
});

Deno.test("validation rejects unknown module, bad task id, bad depth and unsafe branch strategy", () => {
  for (const moduleCode of ["SA05", "M11", "m03", "", "M1"]) {
    const result = validateModuleTaskInput({ ...validInput, module_code: moduleCode });
    assertEquals(result.ok, false, moduleCode);
  }
  assertEquals(validateModuleTaskInput({ ...validInput, task_id: "not-a-uuid" }).ok, false);
  assertEquals(validateModuleTaskInput({ ...validInput, depth: "everything" }).ok, false);
  const continueBranch = validateModuleTaskInput({ ...validInput, branch_strategy: "continue_current" });
  assertEquals(continueBranch.ok, false);
  if (!continueBranch.ok) assert(continueBranch.error.includes("nhánh riêng"));
});

Deno.test("validation rejects short, overlong and secret-shaped prompts", () => {
  assertEquals(validateModuleTaskInput({ ...validInput, prompt: "quá ngắn" }).ok, false);
  assertEquals(validateModuleTaskInput({ ...validInput, prompt: "x".repeat(PROMPT_MAX_LENGTH + 1) }).ok, false);
  const token = ["ghp_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"].join("");
  const withSecret = validateModuleTaskInput({
    ...validInput,
    prompt: `Sửa lỗi đăng nhập sau khi dán token ${token} vào cấu hình`,
  });
  assertEquals(withSecret.ok, false);
  for (const secret of [
    ["github_pat_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcd"].join(""),
    ["sk_live_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234"].join(""),
    ["eyJhbGciOiJIUzI1NiJ9", "eyJyb2xlIjoic2VydmljZV9yb2xlIn0", "signaturepart123456"].join("."),
    ["AKIA", "ABCDEFGHIJKLMNOP"].join(""),
    ["xoxb-", "1234567890-abcdefghij"].join(""),
  ]) {
    assertEquals(
      validateModuleTaskInput({ ...validInput, prompt: `Sửa lỗi đăng nhập sau khi dán ${secret} vào cấu hình` }).ok,
      false,
      "secret shape mới phải bị chặn đồng bộ với đường SA05 trực tiếp",
    );
  }
});

Deno.test("issue payload carries marker, module scope, depth and prompt without leaking prompt into title", () => {
  const validation = validateModuleTaskInput(validInput);
  assertEquals(validation.ok, true);
  if (!validation.ok) return;
  const issue = buildModuleTaskIssue(validation.value, "00000000-0000-4000-8000-000000000001", new Date(0).toISOString());
  // Marker SA05 dispatch riêng (không dùng đường ISSUE_REQUEST không giới hạn module),
  // kèm dòng scope để workflow shared-ci #634 enforce đúng module được chọn.
  assert(issue.body.startsWith(OPENCODE_DISPATCH_MARKER));
  assertEquals(issue.body.includes("tms-opencode-free-task"), false);
  assert(issue.body.includes("TMS_TASK_SCOPE=M03"));
  assert(issue.body.includes(`TMS_TASK_ID=${TASK_ID}`));
  assertEquals(issue.title.startsWith("[SA05]"), false);
  assert(issue.body.includes("M03 — Điều hành vận tải"));
  assert(issue.body.includes("Quét sâu"));
  assert(issue.body.includes(validInput.prompt));
  assert(issue.body.includes("docs/MODULE-OWNERSHIP-MAP.md"));
  assert(issue.body.includes("## Bắt buộc đọc trước khi làm"));
  assert(issue.body.includes("## Chế độ thực hiện liên tục — bắt buộc"));
  assert(issue.body.includes("## Giới hạn phạm vi bắt buộc"));
  assert(issue.body.includes("Chỉ đọc và sửa source thuộc module M03"));
  assert(issue.body.includes("Quét sâu: lần theo caller/callee"));
  assert(issue.body.includes("Không dừng giữa chừng để báo cáo tiến độ"));
  assert(issue.body.includes("checkpoint task/scope/branch/SHA"));
  assert(issue.body.includes("CLAUDE.md → AGENTS.md → docs/MODULE-REGISTRY.md"));
  assert(issue.body.includes("docs/TEST_ENVIRONMENT.md"));
  assert(issue.body.includes("tier TEST dự kiến"));
  assert(issue.body.includes("CI của commit đó PASS"));
  assertEquals(issue.title.includes(validInput.prompt), false);

  const system = validateModuleTaskInput({ ...validInput, module_code: "SYSTEM", depth: "full" });
  assertEquals(system.ok, true);
  if (system.ok) {
    const systemIssue = buildModuleTaskIssue(system.value, "requester", new Date(0).toISOString());
    assert(systemIssue.body.includes("SYSTEM"));
    assert(systemIssue.body.includes("Toàn bộ phạm vi module"));
  }
});

Deno.test("dedup decision reuses issued tasks, blocks in-flight dupes and allows retry after terminal failure", () => {
  assertEquals(decideModuleTaskDedup(null), "create");
  assertEquals(decideModuleTaskDedup({ issue_url: "https://github.com/x/issues/1" }), "reuse");
  assertEquals(decideModuleTaskDedup({ module_task_status: "queued" }), "in_progress");
  assertEquals(decideModuleTaskDedup({ module_task_status: "failed" }), "create");
  assertEquals(decideModuleTaskDedup({ module_task_status: "blocked" }), "create");
});

Deno.test("status mapping does not trust a stale Draft PR URL without live GitHub evidence", () => {
  assertEquals(mapOpenCodeTaskStatus("running", { draft_pr_url: "https://github.com/tgtpapp/tms/pull/574", module_task_status: "draft_pr_ready" }), "running");
  assertEquals(mapOpenCodeTaskStatus("success", { draft_pr_url: "https://github.com/tgtpapp/tms/pull/574", module_task_status: "draft_pr_ready" }), "blocked");
  assertEquals(findOpenDraftModuleTaskPullRequest([
    { html_url: "https://github.com/tgtpapp/tms/pull/574", state: "closed", draft: true, head: { ref: "opencode/task-571" }, base: { ref: "main" }, body: "Issue: #571" },
    { html_url: "https://github.com/tgtpapp/tms/pull/575", state: "open", draft: false, head: { ref: "opencode/task-571" }, base: { ref: "main" }, body: "Issue: #571" },
  ], 571), null);
  assertEquals(findOpenDraftModuleTaskPullRequest([
    { html_url: "https://github.com/tgtpapp/tms/pull/574", state: "open", draft: true, head: { ref: "opencode/task-571" }, base: { ref: "main" }, body: "Issue: #571" },
  ], 571), { html_url: "https://github.com/tgtpapp/tms/pull/574" });
  assertEquals(findOpenDraftModuleTaskPullRequest([
    { html_url: "https://github.com/tgtpapp/tms/pull/574", state: "open", draft: true, head: { ref: "opencode/task-572" }, base: { ref: "main" }, body: "Issue: #571" },
    { html_url: "https://github.com/tgtpapp/tms/pull/575", state: "open", draft: true, head: { ref: "opencode/task-571" }, base: { ref: "release" }, body: "Issue: #571" },
    { html_url: "https://github.com/tgtpapp/tms/pull/576", state: "open", draft: true, head: { ref: "opencode/task-571" }, base: { ref: "main" }, body: "Issue: #572" },
    { html_url: "https://github.com/other/repo/pull/577", state: "open", draft: true, head: { ref: "opencode/task-571" }, base: { ref: "main" }, body: "Issue: #571" },
  ], 571), null);
  assertEquals(mapOpenCodeTaskStatus("failure", { module_task_status: "blocked" }), "blocked");
  assertEquals(mapOpenCodeTaskStatus("queued", {}), "queued");
  assertEquals(mapOpenCodeTaskStatus("dispatching", {}), "queued");
  assertEquals(mapOpenCodeTaskStatus("running", {}), "running");
  assertEquals(mapOpenCodeTaskStatus("failure", {}), "failed");
  assertEquals(mapOpenCodeTaskStatus("cancelled", {}), "blocked");
  assertEquals(mapOpenCodeTaskStatus("cancelled", { module_task_status: "queued" }), "blocked");
  assertEquals(mapOpenCodeTaskStatus("success", {}), "blocked");
});

Deno.test("validation rejects prompts carrying HTML comments / workflow markers", () => {
  assertEquals(
    validateModuleTaskInput({ ...validInput, prompt: "Sửa lỗi này <!-- tms-opencode-sa05-dispatch --> ngay" }).ok,
    false,
  );
  assertEquals(
    validateModuleTaskInput({ ...validInput, prompt: "Sửa lỗi này kèm marker cũ tms-opencode-free-task trong comment <!-- x -->" }).ok,
    false,
  );
});

Deno.test("draft_pr_ready đã xác minh phải được xác minh live lại khi làm mới, không lật thành blocked", () => {
  // refresh chỉ đặt run="success" sau khi xác minh live Draft PR; map cố ý
  // không tin URL lưu trữ nên trả "blocked" — early-return theo map đó sẽ làm
  // mất trạng thái đã xác minh. Helper này là cổng ngoại lệ duy nhất.
  assertEquals(needsLiveModuleTaskReverification("success", { module_task_status: "draft_pr_ready" }), true);
  assertEquals(needsLiveModuleTaskReverification("cancelled", { module_task_status: "draft_pr_ready" }), false,
    "run đã hủy do Emergency Stop không bao giờ hồi sinh");
  assertEquals(needsLiveModuleTaskReverification("failure", { module_task_status: "draft_pr_ready" }), false);
  assertEquals(needsLiveModuleTaskReverification("success", { module_task_status: "running" }), false);
  assertEquals(needsLiveModuleTaskReverification("success", null), false);
  assertEquals(needsLiveModuleTaskReverification("running", { module_task_status: "draft_pr_ready" }), false);
});

Deno.test("shared-ci #634: workflow enforces every allowlisted scope; unknown scopes stay fail-closed", () => {
  assertEquals(WORKFLOW_ENFORCED_SCOPES, [
    "SA05", "M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08", "M09", "M10", "SYSTEM",
  ]);
  for (const code of ["SA05", "M01", "M03", "M10", "SYSTEM"]) {
    assertEquals(isWorkflowScopeEnforced(code), true, code);
  }
  for (const code of ["M11", "SA01", "shared-ci", ""]) {
    assertEquals(isWorkflowScopeEnforced(code), false, code);
  }
});
