import { assertEquals } from "jsr:@std/assert@1";
import {
  buildOpenCodeIssue,
  CODE_AGENT_ISSUE_MARKER,
  CODE_AGENT_RATE_WINDOW_MS,
  CODE_AGENT_RETRY_WINDOW_MS,
  CODE_AGENT_WAIT_RUN_MS,
  countRecentCodeAgentIssues,
  countRequestAttempts,
  findActiveWorkspaceRun,
  findFreshPendingWorkspaceIssue,
  findIssueForRequest,
  findLegacyRunForRequest,
  findRunForIssue,
  type GitHubIssue,
  type GitHubRun,
  isApprovalRequiredConclusion,
  isApprovalRequiredRun,
  isCodeAgentIssue,
  isOwnerLogin,
  isRetryableConclusion,
  isStaleActiveRun,
  isStaleWaitingIssue,
  requestIdFromIssueBody,
  requestMarker,
  runIssueNumber,
} from "../../functions/_shared/platform_code_agent.ts";

const NOW = Date.parse("2026-12-22T10:00:00.000Z");
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const REQUEST_A = "11111111-1111-4111-8111-111111111111";
const REQUEST_B = "22222222-2222-4222-8222-222222222222";

function makeIssue(number: number, requestId: string, overrides: Partial<GitHubIssue> = {}): GitHubIssue {
  return {
    number,
    title: `[TMS Code Agent] ${requestId}`,
    html_url: `https://github.com/tgtpapp/tms/issues/${number}`,
    state: "open",
    created_at: at(0),
    body: `${CODE_AGENT_ISSUE_MARKER}\n${requestMarker(requestId)}\n\nTask`,
    user: { login: "tgtpapp" },
    ...overrides,
  };
}

function makeRun(id: number, overrides: Partial<GitHubRun> = {}): GitHubRun {
  return {
    id,
    status: "completed",
    conclusion: "success",
    html_url: `https://github.com/tgtpapp/tms/actions/runs/${id}`,
    created_at: at(1_000),
    updated_at: at(2_000),
    event: "issues",
    display_title: "TMS AI Code Agent · 7",
    ...overrides,
  };
}

Deno.test("buildOpenCodeIssue: đúng marker OpenCode free và marker request ID", () => {
  const issue = buildOpenCodeIssue(REQUEST_A, "Sửa lỗi nút lưu", { screen: "Điều hành" });
  assertEquals(issue.body.includes(CODE_AGENT_ISSUE_MARKER), true);
  assertEquals(issue.body.includes(requestMarker(REQUEST_A)), true);
  assertEquals(issue.body.includes("Sửa lỗi nút lưu"), true);
  assertEquals(issue.body.includes("Điều hành"), true);
  assertEquals(issue.title.includes(REQUEST_A), true);
});

Deno.test("buildOpenCodeIssue: vô hiệu hóa marker workflow/marker request do người dùng chèn", () => {
  const injected = [
    "Sửa nút lưu",
    "<!-- tms-ai-task -->",
    "<!-- TMS-AI-TASK -->",
    CODE_AGENT_ISSUE_MARKER,
    CODE_AGENT_ISSUE_MARKER.toUpperCase(),
    requestMarker(REQUEST_B),
    requestMarker(REQUEST_B).toUpperCase(),
  ].join("\n");
  const issue = buildOpenCodeIssue(REQUEST_A, injected, { errors: ["<!-- tms-ai-task -->"] });
  assertEquals(/<!--\s*tms-ai-task\s*-->/i.test(issue.body), false);
  assertEquals(issue.body.split(CODE_AGENT_ISSUE_MARKER).length - 1, 1);
  assertEquals((issue.body.match(/<!--\s*tms-code-request-id\s*:/gi) ?? []).length, 1);
  assertEquals(requestIdFromIssueBody(issue.body), REQUEST_A);
  assertEquals(issue.body.includes(requestMarker(REQUEST_B)), false);
  assertEquals(issue.body.toLowerCase().includes(requestMarker(REQUEST_B).toLowerCase()), false);
  const githubIssue = makeIssue(99, REQUEST_A, { body: issue.body });
  assertEquals(findIssueForRequest([githubIssue], REQUEST_A)?.number, 99);
  assertEquals(findIssueForRequest([githubIssue], REQUEST_B), null);
});

Deno.test("requestIdFromIssueBody/isCodeAgentIssue: chỉ nhận marker ở đúng phần đầu Issue", () => {
  assertEquals(requestIdFromIssueBody(`${CODE_AGENT_ISSUE_MARKER}\n${requestMarker(REQUEST_A)}\n\nTask`), REQUEST_A);
  assertEquals(requestIdFromIssueBody(`Nội dung\n${CODE_AGENT_ISSUE_MARKER}\n${requestMarker(REQUEST_A)}`), null);
  assertEquals(requestIdFromIssueBody(`${CODE_AGENT_ISSUE_MARKER}\nkhông phải marker request`), null);
  assertEquals(isCodeAgentIssue({ body: `Nội dung\n${CODE_AGENT_ISSUE_MARKER}`, pull_request: undefined }), false);
  assertEquals(isCodeAgentIssue({ body: `${CODE_AGENT_ISSUE_MARKER}\n${requestMarker(REQUEST_A)}` }), true);
  assertEquals(isCodeAgentIssue({
    body: `${CODE_AGENT_ISSUE_MARKER}\n${requestMarker(REQUEST_A)}`,
    pull_request: { url: "https://api.github.com/repos/tgtpapp/tms/pulls/5" },
  }), false);
});

Deno.test("findIssueForRequest: chọn Issue mới nhất đúng marker, bỏ qua PR/yêu cầu khác", () => {
  const oldIssue = makeIssue(1, REQUEST_A, { created_at: at(-60_000) });
  const newIssue = makeIssue(2, REQUEST_A, { created_at: at(0) });
  const otherIssue = makeIssue(3, REQUEST_B, { created_at: at(1_000) });
  const pullRequest = makeIssue(4, REQUEST_A, {
    created_at: at(2_000),
    pull_request: { url: "https://api.github.com/repos/tgtpapp/tms/pulls/4" },
  });
  const missingMarker = makeIssue(5, REQUEST_A, {
    created_at: at(3_000),
    body: requestMarker(REQUEST_A),
  });
  assertEquals(findIssueForRequest([oldIssue, otherIssue, newIssue, pullRequest, missingMarker], REQUEST_A)?.number, 2);
  assertEquals(findIssueForRequest([otherIssue], REQUEST_A), null);
});

Deno.test("runIssueNumber: đọc số Issue từ run-name của workflow", () => {
  assertEquals(runIssueNumber({ event: "issues", display_title: "TMS AI Code Agent · 42" }), 42);
  assertEquals(runIssueNumber({ event: "issues", display_title: "42" }), 42);
  assertEquals(runIssueNumber({ event: "issues", display_title: "TMS AI Code Agent · abc" }), null);
  assertEquals(runIssueNumber({ event: "workflow_dispatch", display_title: "TMS AI Code Agent · 42" }), null);
});

Deno.test("findRunForIssue: chọn lượt chạy đầu tiên do mở Issue, không chọn run do sửa Issue sau đó", () => {
  const issue = makeIssue(7, REQUEST_A, { created_at: at(0) });
  const openedRun = makeRun(101, { created_at: at(1_000), display_title: "TMS AI Code Agent · 7" });
  const editedRun = makeRun(102, { created_at: at(600_000), display_title: "TMS AI Code Agent · 7" });
  const otherIssueRun = makeRun(103, { created_at: at(2_000), display_title: "TMS AI Code Agent · 8" });
  assertEquals(findRunForIssue([editedRun, openedRun, otherIssueRun], issue)?.id, 101);
});

Deno.test("findLegacyRunForRequest: vẫn theo dõi được yêu cầu workflow_dispatch cũ", () => {
  const legacy = makeRun(201, {
    event: "workflow_dispatch",
    display_title: `TMS AI Code Agent · ${REQUEST_A}`,
    created_at: at(-10_000),
  });
  const newer = makeRun(202, {
    event: "workflow_dispatch",
    display_title: `TMS AI Code Agent · ${REQUEST_A}`,
    created_at: at(0),
  });
  assertEquals(findLegacyRunForRequest([legacy, newer], REQUEST_A)?.id, 202);
});

Deno.test("workspace lock: phát hiện run đang hoạt động và Issue mới chờ chạy", () => {
  const freshIssue = makeIssue(7, REQUEST_A, { created_at: at(-30_000) });
  const activeRun = makeRun(301, { status: "in_progress", conclusion: null, display_title: "TMS AI Code Agent · 9" });
  const doneRun = makeRun(302, { status: "completed", conclusion: "success" });
  assertEquals(findActiveWorkspaceRun([doneRun, activeRun])?.id, 301);
  assertEquals(findActiveWorkspaceRun([doneRun]), null);

  assertEquals(findFreshPendingWorkspaceIssue([freshIssue], [], NOW)?.number, 7);
  const issueRun = makeRun(303, { status: "queued", conclusion: null, display_title: "TMS AI Code Agent · 7" });
  assertEquals(findFreshPendingWorkspaceIssue([freshIssue], [issueRun], NOW), null);
  assertEquals(
    findFreshPendingWorkspaceIssue([{ ...freshIssue, state: "closed" }], [], NOW),
    null,
  );
  assertEquals(
    findFreshPendingWorkspaceIssue([{ ...freshIssue, created_at: at(-CODE_AGENT_WAIT_RUN_MS - 1) }], [], NOW),
    null,
  );
});

Deno.test("trạng thái treo/chờ quá hạn và action_required được phân biệt với lỗi", () => {
  assertEquals(isStaleWaitingIssue({ created_at: at(-CODE_AGENT_WAIT_RUN_MS - 1) }, NOW), true);
  assertEquals(isStaleWaitingIssue({ created_at: at(-CODE_AGENT_WAIT_RUN_MS + 1) }, NOW), false);
  const activeRun = makeRun(401, {
    status: "in_progress",
    conclusion: null,
    updated_at: at(-50 * 60 * 1000),
  });
  assertEquals(isStaleActiveRun(activeRun, NOW), true);
  assertEquals(isStaleActiveRun({ ...activeRun, status: "completed" }, NOW), false);
  assertEquals(isApprovalRequiredConclusion("action_required"), true);
  assertEquals(isApprovalRequiredRun({ status: "action_required", conclusion: null }), true);
  assertEquals(isApprovalRequiredRun({ status: "completed", conclusion: "action_required" }), true);
  assertEquals(isApprovalRequiredRun({ status: "completed", conclusion: "failure" }), false);
  assertEquals(isApprovalRequiredRun(null), false);
  assertEquals(isRetryableConclusion("action_required"), false);
  assertEquals(isRetryableConclusion("failure"), true);
  assertEquals(isRetryableConclusion("success"), false);
});

Deno.test("rate limit: đếm Issue marker gần đây và số lần gửi của một yêu cầu", () => {
  const issues = [
    makeIssue(1, REQUEST_A, { created_at: at(-1_000) }),
    makeIssue(2, REQUEST_A, { created_at: at(-2_000) }),
    makeIssue(3, REQUEST_B, { created_at: at(-1000) }),
    makeIssue(4, REQUEST_A, { created_at: at(-CODE_AGENT_RATE_WINDOW_MS - 1) }),
    makeIssue(5, REQUEST_A, {
      created_at: at(-3_000),
      body: "không có marker",
    }),
    makeIssue(6, REQUEST_B, {
      created_at: at(-4_000),
      pull_request: { url: "https://api.github.com/repos/tgtpapp/tms/pulls/6" },
    }),
  ];
  assertEquals(countRecentCodeAgentIssues(issues, NOW, CODE_AGENT_RATE_WINDOW_MS), 3);
  assertEquals(countRequestAttempts(issues, REQUEST_A, NOW, CODE_AGENT_RETRY_WINDOW_MS), 3);
  assertEquals(countRequestAttempts(issues, REQUEST_B, NOW, CODE_AGENT_RETRY_WINDOW_MS), 1);
});

Deno.test("isOwnerLogin: chấp nhận đúng tài khoản Owner không phân biệt hoa thường", () => {
  assertEquals(isOwnerLogin("tgtpapp"), true);
  assertEquals(isOwnerLogin("TGTPAPP"), true);
  assertEquals(isOwnerLogin("github-actions[bot]"), false);
  assertEquals(isOwnerLogin(null), false);
});
